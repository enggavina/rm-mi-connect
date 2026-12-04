begin;
set local lock_timeout='5s';

create function rm_private.pcp_decisions_v1(p_office uuid,p_args jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 today date:=(statement_timestamp() at time zone 'America/Sao_Paulo')::date;
 until_day date:=today+14;
 page_no integer;
 selected_reason text;
 cell_id uuid;
 project_ids uuid[];
 cell_ids uuid[];
 show_approvals boolean;
begin
 if jsonb_typeof(p_args) is distinct from 'object' or p_args-array['page','cell','approvals','reason']<>'{}'
  or jsonb_typeof(p_args->'page') is distinct from 'number' or p_args->>'page' !~ '^[1-9][0-9]{0,4}$'
  or not p_args ? 'cell' or jsonb_typeof(p_args->'cell') not in ('string','null')
  or not p_args ? 'reason' or jsonb_typeof(p_args->'reason') not in ('string','null')
  or (p_args->>'reason') not in ('overdue','delivery_risk','blocked','resource_conflict','approval','missing_dates','missing_owner','missing_estimate','missing_booking')
  or jsonb_typeof(p_args->'approvals') is distinct from 'boolean' then
  raise exception 'Filtros da triagem inválidos.' using errcode='22023';
 end if;
 page_no:=(p_args->>'page')::integer;
 if page_no>10000 then raise exception 'Página inválida.' using errcode='22023';end if;
 cell_id:=(p_args->>'cell')::uuid;
 show_approvals:=(p_args->>'approvals')::boolean;
 selected_reason:=p_args->>'reason';
 if p_office is not null then
  project_ids:=array(select id from rm_private.workshop_project_ownership where workshop_id=p_office);
  cell_ids:=array(select o.cell_id from rm_private.workshop_cell_ownership o where o.workshop_id=p_office);
 end if;

 return (
 with eligible as materialized (
   select a.id,a.projeto_id,a.celula_id,a.status,a.bloqueada,a.motivo_bloqueio,a.responsavel_id,a.horas_previstas,
    (a.data_inicio at time zone 'America/Sao_Paulo')::date starts,
    (a.data_limite at time zone 'America/Sao_Paulo')::date due,
    (coalesce(p.data_renegociada,p.data_contratual) at time zone 'America/Sao_Paulo')::date committed,
    (p.data_prevista_final at time zone 'America/Sao_Paulo')::date forecast,
    coalesce(nullif(p.numero,''),a.numero_projeto) number,p.nome project_name
   from rm_private.web_open_cell_allocations_v1 a join public.rm_projetos p on p.id=a.projeto_id
   where (cell_id is null or a.celula_id=cell_id)
     and (project_ids is null or a.projeto_id=any(project_ids))
     and (cell_ids is null or a.celula_id=any(cell_ids))
 ), book_window as materialized (
   select b.allocation_id,b.resource_id,b.day,b.minutes,r.name,
     case when r.active then rm_private.capacity_available_minutes_v1(r.weekly_minutes,r.exceptions,b.day) else 0 end available
   from rm_private.capacity_bookings b join rm_private.capacity_resources r on r.id=b.resource_id
   join public.rm_celulas_projeto a on a.id=b.allocation_id
   where b.day>=today and b.day<until_day and r.workshop_id is not distinct from p_office
    and (project_ids is null or a.projeto_id=any(project_ids))
    and (cell_ids is null or a.celula_id=any(cell_ids))
 ), resource_load as (
   select resource_id,day,sum(minutes) booked,max(available) available from book_window group by resource_id,day
 ), reservation_state as (
   select b.allocation_id,max(b.name) filter(where l.booked>l.available) conflict
   from book_window b join resource_load l using(resource_id,day) group by b.allocation_id
 ), indicators as materialized (
   select e.*,
    (e.starts is not null and e.due is not null and e.starts<=e.due and e.starts<until_day and e.due>=today) in_window,
    e.starts is null or e.due is null or e.starts>e.due as missing_dates,
    e.responsavel_id is null as missing_owner, e.horas_previstas is null as missing_estimate,
    b.allocation_id is not null as reserved,b.conflict,
    case when show_approvals then (select s.id from public.rm_aprovacoes_etapas s
      where s.projeto_id=e.projeto_id and s.celula_origem_id=e.celula_id and s.ativo
        and (s.celula_projeto_id is null or s.celula_projeto_id=e.id)
        and s.status_cel_proj=e.status and coalesce(s.status,'nulo')='nulo'
        and (cell_ids is null or s.celula_destino_id is null or s.celula_destino_id=any(cell_ids))
      order by s.bloquear_avanco_sem_aprov desc,s.id limit 1) end approval_id
   from eligible e left join reservation_state b on b.allocation_id=e.id
 ), marked as materialized (
   select i.*,array_remove(array[
    case when due<today or committed<today then 'overdue' end,
    case when coalesce(committed>=today and forecast>committed,false) then 'delivery_risk' end,
    case when bloqueada='sim' then 'blocked' end,
    case when conflict is not null then 'resource_conflict' end,
    case when approval_id is not null then 'approval' end,
    case when missing_dates then 'missing_dates' end,
    case when missing_owner then 'missing_owner' end,
    case when missing_estimate then 'missing_estimate' end,
    case when in_window and not reserved then 'missing_booking' end
   ],null) reasons from indicators i
 ), candidates as (
   select m.*, case m.reasons[1] when 'overdue' then 0 when 'delivery_risk' then 1 when 'blocked' then 2
    when 'resource_conflict' then 3 when 'approval' then 4 else 5 end rank
   from marked m where cardinality(m.reasons)>0 and (selected_reason is null or selected_reason=any(m.reasons))
 ), paged as (
   select * from candidates order by rank,least(committed,due) nulls last,id offset (page_no-1)*25 limit 25
 )
 select jsonb_build_object('today',today,'through',until_day-1,'page',page_no,'total',(select count(*) from candidates),
  'coverage',(select jsonb_build_object('open',count(*),'window',count(*) filter(where in_window),
   'missing_dates',count(*) filter(where missing_dates),'missing_owner',count(*) filter(where missing_owner),
   'missing_estimate',count(*) filter(where missing_estimate),'reserved',count(*) filter(where in_window and reserved)) from indicators),
  'cells',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.nome) order by c.nome,c.id)
   from public.rm_celulas c where cell_ids is null or c.id=any(cell_ids)),'[]'),
  'rows',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'project',p.projeto_id,'cell',p.celula_id,
   'cell_name',c.nome,'number',p.number,'project_name',p.project_name,'owner',u.nome,'committed',p.committed,'forecast',p.forecast,
   'due',p.due,'reasons',p.reasons,'block_reason',p.motivo_bloqueio,'resource',p.conflict,'approval',p.approval_id) order by p.rank,least(p.committed,p.due) nulls last,p.id)
   from paged p join public.rm_celulas c on c.id=p.celula_id left join public.rm_users u on u.id=p.responsavel_id),'[]')
 ));
exception when invalid_text_representation then
 raise exception 'Filtros da triagem inválidos.' using errcode='22023';
end
$$;
revoke all on function rm_private.pcp_decisions_v1(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function rm_private.pcp_decisions_v1(uuid,jsonb) to authenticated;

create function public.rm_legacy_pcp_decisions_v1(p_filters jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
begin
 if rm_private.workshop_portal_gateway_required_v1() then
  raise exception 'Use a leitura autorizada da oficina.' using errcode='42501';
 end if;
 return rm_private.pcp_decisions_v1(null,p_filters);
end
$$;
revoke all on function public.rm_legacy_pcp_decisions_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_legacy_pcp_decisions_v1(jsonb) to authenticated;

do $install$
declare
 writer text:=pg_get_functiondef('public.rm_sso_workshop_read_permit_v1(text,uuid,text,jsonb,jsonb)'::regprocedure);
 reader text:=pg_get_functiondef('public.rm_web_workshop_read_v1(uuid,text,jsonb)'::regprocedure);
 guard text:=$s$'android_protocol','project_live')$s$;
 dispatch text:=$s$  else rm_private.workshop_read_data_v1(p_resource,p_args,permit.workshop_id)$s$;
 detail text:=pg_get_functiondef('rm_private.workshop_project_detail_v1(jsonb,uuid)'::regprocedure);
 stage_projection text:='s.aprovador_id,s.aprovado_por_id,s.data_aprovacao,s.updated_at';
 rule text;
begin
 if strpos(writer,guard)=0 or strpos(reader,dispatch)=0 or strpos(detail,stage_projection)=0 then raise exception 'Unexpected PCP read contract'; end if;
 select pg_get_constraintdef(oid) into strict rule from pg_constraint
  where conrelid='rm_private.workshop_read_permits'::regclass and conname='workshop_read_permits_resource_check';
 alter table rm_private.workshop_read_permits drop constraint workshop_read_permits_resource_check;
 execute 'alter table rm_private.workshop_read_permits add constraint workshop_read_permits_resource_check check (('||
  substring(rule from 8 for char_length(rule)-8)||') or resource=''pcp_decisions'')';
 execute replace(detail,stage_projection,stage_projection||',s.ativo');
 execute replace(writer,guard,$s$'android_protocol','project_live','pcp_decisions')$s$);
 execute replace(reader,dispatch,$s$  when 'pcp_decisions' then rm_private.pcp_decisions_v1(permit.workshop_id,p_args)
$s$||dispatch);
end
$install$;
notify pgrst,'reload schema';
commit;
