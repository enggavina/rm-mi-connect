begin;
set local lock_timeout='5s';

create function public.rm_mobile_form_history_v1(p_auth_user_id uuid,p_session_id uuid,p_operator_token text,
 p_workshop_context jsonb,p_cell_id uuid,p_project_id uuid,p_query jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 operator_id uuid;
 office_id uuid;
 target uuid := nullif(p_query->>'recordId','')::uuid;
 cell_filter uuid := nullif(p_query->>'cellFilter','')::uuid;
 search_title text := lower(btrim(coalesce(p_query->>'search','')));
 search_actor text := lower(btrim(coalesce(p_query->>'responsible','')));
 date_start date := nullif(p_query->>'from','')::date;
 date_end date := nullif(p_query->>'until','')::date;
 status_filter text := nullif(p_query->>'status','');
 sort_title boolean := p_query->>'sort'='title';
 page integer := coalesce((p_query->>'page')::integer,1);
 payload jsonb;
begin
 if page not between 1 and 10000 or length(search_title)>120 or length(search_actor)>120
  or (date_start is not null and date_end<date_start) then
  raise exception 'Filtros de histórico inválidos.' using errcode='22023';
 end if;
 select active.operator_subject into operator_id
   from rm_private.online_operator_identity_v1(p_auth_user_id,p_session_id,p_operator_token) active;
 if operator_id is null then raise exception 'Identificação inválida.' using errcode='28000'; end if;
 office_id:=rm_private.online_workshop_context_v1(p_workshop_context,p_auth_user_id,operator_id);
 if office_id is null then raise exception 'Oficina indisponível.' using errcode='42501'; end if;
 if not rm_private.workshop_project_owned_v1(p_project_id,office_id) or
    not rm_private.workshop_cell_owned_v1(p_cell_id,office_id) or
    not rm_private.operator_can_access_cell(operator_id,p_cell_id) or not exists (
      select 1 from public.rm_celulas_projeto a where a.projeto_id=p_project_id and a.celula_id=p_cell_id
    ) then return null; end if;

 with allowed_cells as materialized (
  select distinct c.id,c.nome from public.rm_celulas c join public.rm_celulas_projeto a on a.celula_id=c.id
  where a.projeto_id=p_project_id and rm_private.workshop_cell_owned_v1(c.id,office_id)
    and rm_private.operator_can_access_cell(operator_id,c.id)
 ), entries as materialized (
  select r.id,r.form_id,r.celula_id,c.nome as cell_name,r.status,r.codigo_text,r.codigo,
    coalesce(nullif(btrim(r.descricao),''),f.titulo) as title, f.usa_aprovacao,
    r.data_conclusao,r.created_at,coalesce(r.data_conclusao,r.created_at) as completed_at,
    case when r.tempo_de_vida>0 then r.data_conclusao-make_interval(secs=>r.tempo_de_vida) end as started_at,
    r.data_revisao,r.parecer,r.observacao_list,u.nome as responsible,v.version,
    (v.draft_id is not null) as immutable_template
  from public.rm_registros_formulario r join allowed_cells c on c.id=r.celula_id
  join public.rm_forms f on f.id=r.form_id
  left join public.rm_form_template_versions v on v.form_id=f.id
  left join public.rm_users u on u.id=coalesce(r.identidade_user_id,r.responsavel_user_id,r.created_by_user_id)
    and rm_private.workshop_mobile_actor_visible_v1(u.id,operator_id,office_id)
  where r.projeto_id=p_project_id and r.preenchido
    and (r.data_conclusao is not null or exists (
      select 1 from public.rm_respostas a where a.registro_formulario_id=r.id))
    and (target is null or r.id=target)
    and rm_private.workshop_read_visible_v1('form_model',f.id,office_id)
 ), filtered as materialized (
  select entry.* from entries entry where (cell_filter is null or entry.celula_id=cell_filter)
    and (search_title='' or strpos(lower(entry.title),search_title)>0)
    and (search_actor='' or strpos(lower(coalesce(entry.responsible,'')),search_actor)>0)
    and (status_filter is null or entry.status::text=status_filter)
    and (date_start is null or (entry.completed_at at time zone 'America/Sao_Paulo')::date>=date_start)
    and (date_end is null or (entry.completed_at at time zone 'America/Sao_Paulo')::date<=date_end)
 ), ordered as materialized (
  select filtered.*,row_number() over(order by case when sort_title then lower(title) end,completed_at desc,id) as position
  from filtered
 )
 select case when target is null then jsonb_build_object(
  'total',(select count(*) from filtered),'page',page,
  'cells',coalesce((select jsonb_agg(to_jsonb(c) order by c.nome,c.id) from allowed_cells c),'[]'::jsonb),
  'items',coalesce((select jsonb_agg(to_jsonb(o)-array['position','parecer','observacao_list','immutable_template'] order by o.position)
    from ordered o where o.position between (page-1)*25+1 and page*25),'[]'::jsonb))
 else (select jsonb_build_object(
  'entry',to_jsonb(e)-'immutable_template',
  'answers',coalesce((select jsonb_agg(to_jsonb(a) order by a.indice,a.id) from public.rm_respostas a
    where a.registro_formulario_id=e.id),'[]'::jsonb),
  'headings',coalesce((select jsonb_agg(to_jsonb(q) order by q.indice,q.id) from public.rm_questoes q
    where e.immutable_template and q.form_id=e.form_id and q.tipo='subt_tulo'),'[]'::jsonb))
  from entries e) end into payload;
 if payload is null then return null; end if;
 if octet_length(payload::text)>8388608 then raise exception 'Registro acima do limite da consulta.' using errcode='PT413'; end if;
 return payload||jsonb_build_object('workshop_id',office_id,'operator_id',operator_id,'project_id',p_project_id,'cell_id',p_cell_id);
end
$$;
revoke all on function public.rm_mobile_form_history_v1(uuid,uuid,text,jsonb,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_mobile_form_history_v1(uuid,uuid,text,jsonb,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
