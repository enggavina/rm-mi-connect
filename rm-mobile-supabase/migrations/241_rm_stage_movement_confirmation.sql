begin;
set local lock_timeout='5s';

alter table public.rm_logs_aprovacao add column movement jsonb;

-- The route instance is the source of truth. Each decision has at most one
-- destination today. Another approved rule can still gate that destination.
create function public.rm_stage_movement_preview_v1(p_stage uuid,p_action text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with data as (
  select s.id,s.projeto_id,s.status_cel_proj,s.celula_origem_id,s.celula_destino_id,
   s.updated_at stage_version, src.updated_at origin_version, dst.updated_at dest_version,
   origin.nome origin_name, destination.nome destination_name, p.numero,
   coalesce(nullif(btrim(e.descricao),''),p.descricao_equipamento) equipment,
   case
    when p_action='aprovar' then 'decision'
    when p_action='liberar' and s.celula_destino_id is null then 'final'
    when dst.id is null or destination.id is null or dst.retirada or s.celula_destino_id=s.celula_origem_id then 'invalid'
    when p_action='retornar' then 'return'
    when s.bloquear_avanco_sem_aprov and exists(select 1 from public.rm_aprovacoes_etapas gate
      where gate.projeto_id=s.projeto_id and gate.ativo and gate.id<>s.id and gate.celula_destino_id=s.celula_destino_id
        and gate.bloquear_avanco_sem_aprov and coalesce(gate.status,'nulo')<>'aprovado') then 'waiting'
    else 'advance' end as kind
  from public.rm_aprovacoes_etapas s
  join public.rm_projetos p on p.id=s.projeto_id
  join public.rm_celulas_projeto src on src.projeto_id=p.id and src.celula_id=s.celula_origem_id and not src.retirada
  join public.rm_celulas origin on origin.id=s.celula_origem_id
  left join public.rm_celulas_projeto dst on dst.projeto_id=p.id and dst.celula_id=s.celula_destino_id
  left join public.rm_celulas destination on destination.id=s.celula_destino_id
  left join public.rm_equipamentos e on e.id=p.equipamento_id and e.projeto_id=p.id
  where s.id=p_stage and p_action in ('liberar','retornar','aprovar')
 ), projection as (
  select jsonb_build_object('kind',kind,'stageId',id,'stage',status_cel_proj,
   'number',numero,'equipment',equipment,'origin',origin_name,'originId',celula_origem_id,
   'destinations',case when kind in ('advance','return') then jsonb_build_array(jsonb_build_object('id',celula_destino_id,'name',destination_name))
                      else '[]'::jsonb end,
   'pendingDestination',case when kind='waiting' then destination_name end
  ) as body, jsonb_build_array(extract(epoch from stage_version),extract(epoch from origin_version),extract(epoch from dest_version)) as versions
  from data
 )
 select body||jsonb_build_object('version',md5((body||jsonb_build_object('versions',versions,'action',p_action))::text)) from projection
$$;
revoke all on function public.rm_stage_movement_preview_v1(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.rm_stage_movement_preview_v1(uuid,text) to authenticated,service_role;

create function public.rm_stage_movement_options_v1(p_stage uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_object_agg(action,public.rm_stage_movement_preview_v1(p_stage,action))
 from unnest(array['liberar','retornar','aprovar']) action
$$;
revoke all on function public.rm_stage_movement_options_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.rm_stage_movement_options_v1(uuid) to authenticated,service_role;

create function pg_temp.em_movement_patch(signature regprocedure,before text,after text)
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(signature),chr(13),'');
begin
 if strpos(definition,before)=0 then raise exception 'Movement contract changed for % near %',signature,left(before,80); end if;
 execute replace(definition,before,after);
end
$$;

select pg_temp.em_movement_patch('public.rm_transition_stage_approval_v1(uuid,uuid,text,text)',
 $s$  pr public.rm_projetos%rowtype;$s$,
 $s$  movement jsonb; expected_movement text;
  pr public.rm_projetos%rowtype;$s$);
select pg_temp.em_movement_patch('public.rm_transition_stage_approval_v1(uuid,uuid,text,text)',
 $s$  update public.rm_aprovacoes_etapas set status=decision,$s$,
 $s$  movement:=public.rm_stage_movement_preview_v1(a.id,p_acao);
  expected_movement:=nullif(current_setting('rm.stage_movement_expected',true),'');
  perform set_config('rm.stage_movement_expected','',true);
  if movement is null or movement->>'kind'='invalid' then
    raise exception 'A etapa não tem uma célula de destino válida. Confira o roteiro do projeto.' using errcode='PT412';
  end if;
  if expected_movement is not null and expected_movement is distinct from movement->>'version' then
    raise exception 'O destino ou a situação da etapa mudou. Atualize a consulta e confirme novamente.' using errcode='PT412';
  end if;
  update public.rm_aprovacoes_etapas set status=decision,$s$);
select pg_temp.em_movement_patch('public.rm_transition_stage_approval_v1(uuid,uuid,text,text)',
 $s$insert into public.rm_logs_aprovacao(projeto_id,celula_id,aprovador_id,status_aprovacao,data_aprovacao,sync_source)
    values(a.projeto_id,a.celula_origem_id,p_operador_id,decision,clock_timestamp(),'supabase') returning id into log_id;$s$,
 $s$insert into public.rm_logs_aprovacao(projeto_id,celula_id,aprovador_id,status_aprovacao,data_aprovacao,sync_source,movement)
    values(a.projeto_id,a.celula_origem_id,p_operador_id,decision,clock_timestamp(),'supabase',
      (movement-'version')||jsonb_build_object('action',p_acao,'note',nullif(btrim(p_observacao),''))) returning id into log_id;$s$);

select pg_temp.em_movement_patch('rm_private.web_mutate_stage_core_v1(uuid,text,jsonb)',
 $s$('aprovacao_etapa_id','expected_updated_at','expected_cell_updated_at','acao','observacao'))$s$,
 $s$('aprovacao_etapa_id','expected_updated_at','expected_cell_updated_at','acao','observacao','expected_movement'))$s$);
select pg_temp.em_movement_patch('rm_private.web_mutate_stage_core_v1(uuid,text,jsonb)',
 $s$  effect:=public.rm_transition_stage_approval_v1$s$,
 $s$  if p_payload?'expected_movement' and coalesce(p_payload->>'expected_movement','') !~ '^[a-f0-9]{32}$' then
    raise exception 'Confirmação da movimentação inválida.' using errcode='22023';
  end if;
  perform set_config('rm.stage_movement_expected',coalesce(p_payload->>'expected_movement',''),true);
  effect:=public.rm_transition_stage_approval_v1$s$);
select pg_temp.em_movement_patch('rm_private.mobile_mutate_before_execution_v1(uuid,text,jsonb,text)',
 $s$    v_result:=public.rm_transition_stage_approval_v1$s$,
 $s$    if p_params?'p_expected_movement' and coalesce(p_params->>'p_expected_movement','') !~ '^[a-f0-9]{32}$' then
      raise exception 'Confirmação da movimentação inválida.' using errcode='22023';
    end if;
    perform set_config('rm.stage_movement_expected',coalesce(p_params->>'p_expected_movement',''),true);
    v_result:=public.rm_transition_stage_approval_v1$s$);
select pg_temp.em_movement_patch('public.rm_authorize_online_stage_approval_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,uuid,jsonb)',
 $s$(p_params-array['p_aprovacao_etapa_id','p_acao','p_observacao'])$s$,
 $s$(p_params-array['p_aprovacao_etapa_id','p_acao','p_observacao','p_expected_movement'])$s$);

select pg_temp.em_movement_patch('public.rm_web_stage_approval_snapshot_v1(uuid)',
 $s$select v.context||jsonb_build_object($s$,
 $s$select v.context||jsonb_build_object('movementOptions',public.rm_stage_movement_options_v1(v.id),$s$);
select pg_temp.em_movement_patch('rm_private.workshop_stage_approval_detail_v1(uuid,uuid)',
 $s$select v.context||jsonb_build_object($s$,
 $s$select v.context||jsonb_build_object('movementOptions',public.rm_stage_movement_options_v1(v.id),$s$);
select pg_temp.em_movement_patch('public.rm_online_stage_approvals_v1(uuid,uuid,text,jsonb,uuid,uuid,boolean)',
 $s$'destination',destination.nome,'decidedBy'$s$,
 $s$'destination',destination.nome,'movementOptions',public.rm_stage_movement_options_v1(s.id),'decidedBy'$s$);
select pg_temp.em_movement_patch('public.rm_online_stage_approvals_v1(uuid,uuid,text,jsonb,uuid,uuid,boolean)',
 $s$'author',u.nome) order by$s$,
 $s$'author',u.nome,'movement',l.movement) order by$s$);
select pg_temp.em_movement_patch('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $s$jsonb_agg(to_jsonb(s) order by s.id) from public.rm_aprovacoes_etapas s$s$,
 $s$jsonb_agg(to_jsonb(s)||jsonb_build_object('movementOptions',public.rm_stage_movement_options_v1(s.id)) order by s.id) from public.rm_aprovacoes_etapas s$s$);
select pg_temp.em_movement_patch('public.rm_mobile_workshop_catalog_v1(uuid,uuid,text,jsonb,text,timestamptz,uuid,boolean)',
 $s$  else 'to_jsonb(r)' end;$s$,
 $s$  when p_table='rm_aprovacoes_etapas' then 'to_jsonb(r)||jsonb_build_object(''movementOptions'',public.rm_stage_movement_options_v1(r.id))'
  else 'to_jsonb(r)' end;$s$);
notify pgrst,'reload schema';
commit;
