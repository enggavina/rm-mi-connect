begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_online_stage_approvals_v1(p_auth_user_id uuid,p_session_id uuid,p_operator_token text,
 p_workshop_context jsonb,p_cell_id uuid,p_project_id uuid,p_summary boolean default false) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 actor public.rm_users;
 office uuid;
 cell public.rm_celulas;
 project public.rm_projetos;
 allocation public.rm_celulas_projeto;
 available boolean;
 stages jsonb;
 history jsonb;
 output jsonb;
begin
 select u.* into actor from rm_private.online_operator_identity_v1(p_auth_user_id,p_session_id,p_operator_token) i
 join public.rm_users u on u.id=i.operator_subject;
 if not found then raise exception 'Identifique novamente o operador.' using errcode='28000';end if;
 office:=rm_private.online_workshop_context_v1(p_workshop_context,p_auth_user_id,actor.id);
 if office is null then raise exception 'Oficina indisponível.' using errcode='42501';end if;
 if not rm_private.workshop_project_owned_v1(p_project_id,office) or not rm_private.workshop_cell_owned_v1(p_cell_id,office)
  or not rm_private.operator_can_access_cell(actor.id,p_cell_id) then return null;end if;
 select * into allocation from public.rm_celulas_projeto where projeto_id=p_project_id and celula_id=p_cell_id;
 if not found then return null;end if;
 select * into project from public.rm_projetos where id=p_project_id;
 select * into cell from public.rm_celulas where id=p_cell_id;
 available:=allocation.visibilidade and not allocation.retirada and project.data_real_de_entrega is null
  and project.status_pcp is distinct from 'cancelado' and project.status_pcp is distinct from 'finalizando_para_faturar';

 if p_summary then
  if not available then return null;end if;
  -- The project card needs counts without questions, individual answers or approval history.
  with models as materialized (
   select f.id from public.rm_forms f where f.id=any(allocation.forms_ids)
    and rm_private.workshop_read_visible_v1('form_model',f.id,office)
  )
  select jsonb_build_object('workshopId',office,'operatorId',actor.id,'projectId',project.id,'cellId',cell.id,
   'formCount',(select count(*) from models),'revisions',(select count(*) from public.rm_registros_formulario r join models m on m.id=r.form_id
    where r.projeto_id=project.id and r.celula_id=cell.id and r.status='direcionado')) into output;
  return output;
 end if;

 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'status',l.status_aprovacao,'at',coalesce(l.data_aprovacao,l.created_at),
  'author',u.nome) order by coalesce(l.data_aprovacao,l.created_at) desc,l.id desc),'[]'::jsonb)
 into history from public.rm_logs_aprovacao l left join public.rm_users u on u.id=l.aprovador_id
  and rm_private.workshop_mobile_actor_visible_v1(u.id,actor.id,office)
 where l.projeto_id=project.id and l.celula_id=cell.id;
 -- The last approval can hide the allocation. Its audit trail remains available to this cell.
 if not available and history='[]'::jsonb then return null;end if;

 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'trigger',s.status_cel_proj,'status',s.status,
  'destination',destination.nome,'decidedBy',decider.nome,'decidedAt',s.data_aprovacao,
  'actions',case when not available or coalesce(s.status,'nulo')<>'nulo' then '[]'::jsonb
   when s.status_cel_proj='retornado' then to_jsonb(array_remove(array[
    case when allocation.status='retornado' and (permission.general or actor.id=any(s.aprovadores_retorno_ids)) then 'retornar' end,
    case when permission.general then 'aprovar' end],null))
   when permission.general and allocation.status=s.status_cel_proj then '["liberar"]'::jsonb
   else '[]'::jsonb end) order by s.id),'[]'::jsonb)
 into stages from public.rm_aprovacoes_etapas s
 left join public.rm_celulas destination on destination.id=s.celula_destino_id and rm_private.workshop_cell_owned_v1(destination.id,office)
 left join public.rm_users decider on decider.id=s.aprovado_por_id and rm_private.workshop_mobile_actor_visible_v1(decider.id,actor.id,office)
 cross join lateral (select coalesce(actor.perfil='administrador' or s.aprovador_id=actor.id or actor.id=any(s.aprovadores_ids)
  or (s.aprovador_id is null and coalesce(cardinality(s.aprovadores_ids),0)=0
   and actor.perfil_assinante && array['aprovador','aprovador_supervis_o']::public.rm_perfil_assinante_enum[]),false) general) permission
 where s.projeto_id=project.id and s.celula_origem_id=cell.id and (s.celula_projeto_id is null or s.celula_projeto_id=allocation.id)
  and s.ativo and rm_private.workshop_stage_owned_v1(s.id,office);

 output:=jsonb_build_object('workshopId',office,'operatorId',actor.id,'projectId',project.id,'cellId',cell.id,
  'allocationId',allocation.id,'number',coalesce(nullif(project.numero,''),nullif(allocation.numero_projeto,'')),
  'cell',cell.nome,'cellStatus',allocation.status,'available',available,'stages',stages,'history',history);
 if octet_length(output::text)>2097152 then raise exception 'O histórico excede o limite de consulta.' using errcode='PT413';end if;
 return output;
end
$$;
revoke all on function public.rm_online_stage_approvals_v1(uuid,uuid,text,jsonb,uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rm_online_stage_approvals_v1(uuid,uuid,text,jsonb,uuid,uuid,boolean) to service_role;

-- Use the Android mutation and its receipts. Verify the browser's current path
-- and choices at permit issuance, including when a confirmed decision hid the stage.
create function public.rm_authorize_online_stage_approval_v1(p_auth_user_id uuid,p_session_id uuid,p_operator_token text,
 p_workshop_context jsonb,p_cell_id uuid,p_project_id uuid,p_allocation_id uuid,p_client_submission_id uuid,p_params jsonb)
returns void language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
 snapshot jsonb;
 stage uuid;
 action text;
 operation constant text:='rm_transition_stage_approval_v1';
begin
 if jsonb_typeof(p_params) is distinct from 'object' or not p_params?&array['p_aprovacao_etapa_id','p_acao','p_observacao']
  or (p_params-array['p_aprovacao_etapa_id','p_acao','p_observacao'])<>'{}'::jsonb
  or jsonb_typeof(p_params->'p_observacao') not in('null','string') or length(p_params->>'p_observacao')>10000 then
  raise exception 'Dados da decisão inválidos.' using errcode='22023';end if;
 stage:=(p_params->>'p_aprovacao_etapa_id')::uuid;
 action:=p_params->>'p_acao';
 if stage is null or action is null or action not in('liberar','retornar','aprovar')
  or (action='retornar' and nullif(btrim(p_params->>'p_observacao'),'') is null) then
  raise exception 'Confira a decisão e a observação.' using errcode='22023';end if;
 snapshot:=public.rm_online_stage_approvals_v1(p_auth_user_id,p_session_id,p_operator_token,p_workshop_context,p_cell_id,p_project_id);
 if snapshot is null or snapshot->>'allocationId' is distinct from p_allocation_id::text then
  raise exception 'Etapa indisponível para este operador.' using errcode='P0002';end if;
 if not exists(select 1 from public.rm_aprovacoes_etapas s where s.id=stage and s.projeto_id=p_project_id
   and s.celula_origem_id=p_cell_id and (s.celula_projeto_id is null or s.celula_projeto_id=p_allocation_id)) then
  raise exception 'A aprovação não pertence à etapa consultada.' using errcode='42501';end if;
 if not exists(select 1 from jsonb_array_elements(snapshot->'stages') s where s->>'id'=stage::text and (s->'actions')?action)
  and not exists(select 1 from rm_private.mobile_mutation_receipts r where r.client_submission_id=p_client_submission_id
    and r.auth_user_id=p_auth_user_id and r.operator_id::text=snapshot->>'operatorId' and r.rpc_name=operation
    and r.params=p_params and r.result->>'projeto_id'=p_project_id::text and r.result->>'aprovacao_etapa_id'=stage::text) then
  raise exception 'A decisão deixou de estar disponível. Atualize a consulta.' using errcode='PT412';end if;
 perform public.rm_authorize_mobile_workshop_mutation_v1(p_auth_user_id,p_session_id,p_operator_token,p_workshop_context,
  p_client_submission_id,operation,p_params);
exception when invalid_text_representation then
 raise exception 'Identificação da etapa inválida.' using errcode='22023';
end
$$;
revoke all on function public.rm_authorize_online_stage_approval_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.rm_authorize_online_stage_approval_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
