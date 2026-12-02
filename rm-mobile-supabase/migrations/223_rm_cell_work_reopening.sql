begin;
set local lock_timeout='5s';

-- Preserve ownership and permission checks. Project delivery and billing
-- are business history; the allocation controls operational work.
create function pg_temp.em_replace(signature regprocedure, old text, new text, expected integer default 1)
returns void language plpgsql as $$
declare definition text:=replace(pg_get_functiondef(signature),chr(13),'');
begin
 if cardinality(string_to_array(definition,old)) is distinct from expected+1 then
  raise exception 'Unexpected contract for % near %',signature,left(old,70);
 end if;
 execute replace(definition,old,new);
end
$$;

select pg_temp.em_replace('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $$and p.data_real_de_entrega is null and p.status_pcp is distinct from 'cancelado' and p.status_pcp is distinct from 'finalizando_para_faturar'$$,'');
select pg_temp.em_replace('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $$and rm_private.workshop_project_owned_v1(p.id,office_id) and p.data_real_de_entrega is null
  and p.status_pcp is distinct from 'cancelado' and p.status_pcp is distinct from 'finalizando_para_faturar'$$,
 $$and rm_private.workshop_project_owned_v1(p.id,office_id)$$);
select pg_temp.em_replace('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $$and a.visibilidade and not a.retirada$$,$$and (a.visibilidade or a.status='finalizado') and not a.retirada$$,2);
select pg_temp.em_replace('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $$order by (status='retornado') desc,position$$,$$order by (status='retornado') desc,(status='finalizado') asc,position$$);
select pg_temp.em_replace('public.rm_mobile_workshop_project_cache_v1(uuid,uuid,text,jsonb,text,uuid,uuid,integer,text,text,text)',
 $$order by (card.status='retornado') desc,card.position$$,$$order by (card.status='retornado') desc,(card.status='finalizado') asc,card.position$$);

select pg_temp.em_replace('rm_private.online_operation_projection_v1(uuid,uuid,uuid,uuid,integer,uuid[])',
 $$and a.visibilidade and not a.retirada
      and p.data_real_de_entrega is null
      and p.status_pcp is distinct from 'cancelado' and p.status_pcp is distinct from 'finalizando_para_faturar'$$,
 $$and (a.visibilidade or a.status='finalizado') and not a.retirada$$);
select pg_temp.em_replace('public.rm_mobile_workshop_catalog_v1(uuid,uuid,text,jsonb,text,timestamptz,uuid,boolean)',
 $$and r.data_real_de_entrega is null
   and (r.status_pcp is null or r.status_pcp not in(''cancelado'',''finalizando_para_faturar''))$$,
 $$and ((r.data_real_de_entrega is null
    and (r.status_pcp is null or r.status_pcp not in(''cancelado'',''finalizando_para_faturar'')))
   or exists(select 1 from public.rm_celulas_projeto a where a.projeto_id=r.id and not a.retirada
    and (a.visibilidade or a.status=''finalizado'') and rm_private.workshop_cell_owned_v1(a.celula_id,$1)
    and rm_private.operator_can_access_cell($2,a.celula_id)))$$);

create function rm_private.assert_cell_work_writable_v1(p_project uuid,p_cell uuid,p_allocation uuid)
returns void language plpgsql set search_path='' as $$
declare allocation public.rm_celulas_projeto;
begin
 perform rm_private.assert_allocation_available_v1(p_project,p_cell,p_allocation);
 select * into allocation from public.rm_celulas_projeto
 where projeto_id=p_project and celula_id=p_cell and (p_allocation is null or id=p_allocation)
 for key share;
 if allocation.status='finalizado' then
  raise exception 'Esta célula está finalizada. Reabra a célula para voltar a editar.'
   using errcode='PT409',detail='cell_work_locked';
 elsif allocation.status='n_a' or allocation.bloqueada='sim' then
  raise exception 'Esta célula está em consulta. Confira o status e o bloqueio do planejamento.'
   using errcode='PT409',detail='cell_work_locked';
 end if;
end
$$;
revoke all on function rm_private.assert_cell_work_writable_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
select pg_temp.em_replace('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)',
 'rm_private.assert_allocation_available_v1','rm_private.assert_cell_work_writable_v1');
select pg_temp.em_replace('public.rm_submit_form_revision_v1(uuid,uuid,jsonb)',
 'rm_private.assert_allocation_available_v1','rm_private.assert_cell_work_writable_v1');
select pg_temp.em_replace('public.rm_record_cell_photo_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,public.rm_categoria_foto_enum)',
 'rm_private.assert_allocation_available_v1','rm_private.assert_cell_work_writable_v1',2);

-- Use the existing receipt, access checks, history and project transaction
-- lock. A reopen only changes the allocation that was selected.
select pg_temp.em_replace('rm_private.apply_cell_status_v1(uuid,uuid,text)',
 $$  if next_status='finalizado' then$$,
 $$  if cp.status='finalizado' and next_status not in('finalizado','para_execu__o') then
    raise exception 'Use Reabrir célula para retomar a execução.' using errcode='22023';
  end if;
  if next_status='finalizado' then$$);
select pg_temp.em_replace('rm_private.apply_cell_status_v1(uuid,uuid,text)',
 $$data_fim_real=case when next_status='finalizado' then coalesce(data_fim_real,clock_timestamp()) else data_fim_real end,
    visibilidade=case when next_status='finalizado'$$,
 $$data_fim_real=case when next_status='finalizado' then coalesce(data_fim_real,clock_timestamp())
      when cp.status='finalizado' and next_status='para_execu__o' then null else data_fim_real end,
    visibilidade=case when cp.status='finalizado' and next_status='para_execu__o' then true
      when next_status='finalizado'$$);

select pg_temp.em_replace('rm_private.web_mutate_project_core_v1(uuid,text,jsonb)',
 $$    if project.data_real_de_entrega is not null or project.status_pcp in ('cancelado','finalizando_para_faturar') then
      raise exception 'Projeto encerrado não aceita planejamento.' using errcode='22023'; end if;$$,'');
select pg_temp.em_replace('rm_private.web_mutate_project_core_v1(uuid,text,jsonb)',
 $$    if not is_new and cell.status in ('finalizado','n_a') then
      raise exception 'Célula concluída não aceita replanejamento.' using errcode='22023'; end if;$$,
 $$    if not is_new and (cell.status='n_a'
      or (cell.status='finalizado' and changes is distinct from '{"status":"para_execu__o"}'::jsonb)) then
      raise exception 'Célula concluída não aceita replanejamento.' using errcode='22023'; end if;$$);

-- Operational DTOs keep the existing fields used by older portal clients.
do $snapshots$
declare signature regprocedure; definition text; modified text;
 pattern text:='p[.]data_real_de_entrega is not null or coalesce[(]p[.]status_pcp in ?[(]''cancelado'',''finalizando_para_faturar''[)],false[)]';
begin
 foreach signature in array array[
  'public.rm_web_project_route_snapshot_v1(uuid)'::regprocedure,
  'public.rm_web_cell_availability_snapshot_v1(uuid,uuid)'::regprocedure,
  'public.rm_web_operational_photos_snapshot_v1(uuid,uuid,boolean)'::regprocedure,
  'rm_private.workshop_operational_photo_snapshot_v1(uuid,uuid,boolean,uuid)'::regprocedure,
  'public.rm_web_form_reviewer_assignments_snapshot_v1(uuid,uuid,boolean)'::regprocedure,
  'rm_private.project_route_cell_snapshot_v2(uuid,uuid,boolean,uuid)'::regprocedure
 ] loop
  definition:=replace(pg_get_functiondef(signature),chr(13),'');
  modified:=regexp_replace(definition,pattern,'false');
  if modified=definition then raise exception 'Unexpected operational snapshot: %',signature;end if;
  execute modified;
 end loop;
end
$snapshots$;

notify pgrst,'reload schema';
commit;
