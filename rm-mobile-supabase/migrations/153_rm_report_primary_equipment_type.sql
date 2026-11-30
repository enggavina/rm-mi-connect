begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function rm_private.report_effective_equipment_type_v1(
  p_order_type uuid, p_primary_equipment_type uuid, p_workshop uuid
) returns uuid language sql stable set search_path='' as $$
  select coalesce(p_order_type, case when rm_private.workshop_read_visible_v1(
    'equipment_type',p_primary_equipment_type,p_workshop
  ) then p_primary_equipment_type end);
$$;

revoke all on function rm_private.report_effective_equipment_type_v1(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;

-- Keep model discovery and first enqueue on the same equipment rule. The OS
-- type has precedence and the fallback is the equipment referenced by that OS.
do $report_type$
declare
  sources_definition text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  jobs_definition text:=pg_get_functiondef('public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)'::regprocedure);
  source_select text:='select p.tipo_equipamento_id, jsonb_build_object';
  type_join text:='t.id=p.tipo_equipamento_id and rm_private.workshop_read_visible_v1';
  job_join text:='join rm_private.report_template_assignments a on a.workshop_id=office and a.equipment_type_id=p.tipo_equipamento_id and a.template_id=ident';
  effective_type text:='rm_private.report_effective_equipment_type_v1(p.tipo_equipamento_id,e.tipo_equipamento_id,office)';
begin
  if strpos(sources_definition,source_select)=0 or strpos(sources_definition,type_join)=0
    or strpos(jobs_definition,job_join)=0
    or strpos(sources_definition,'left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id')=0 then
    raise exception 'Definição inesperada das fontes ou da emissão de relatório';
  end if;
  execute replace(replace(sources_definition,source_select,'select '||effective_type||', jsonb_build_object'),
    type_join,'t.id='||effective_type||' and rm_private.workshop_read_visible_v1');
  execute replace(jobs_definition,job_join,
    E'left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id\n      '
    ||'join rm_private.report_template_assignments a on a.workshop_id=office and a.equipment_type_id='
    ||effective_type||' and a.template_id=ident');
end;
$report_type$;

notify pgrst,'reload schema';
commit;
