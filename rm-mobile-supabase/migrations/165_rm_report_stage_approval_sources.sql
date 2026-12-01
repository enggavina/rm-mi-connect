begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table rm_private.project_report_jobs add column needs_approvals boolean not null default false;

create function rm_private.report_stage_snapshot_v1(p_office uuid,p_project uuid,p_origin uuid,p_destination uuid)
returns jsonb language sql stable set search_path='' as $$
  with candidates as materialized (
    select s.*,count(*) over () as decision_count
    from public.rm_aprovacoes_etapas s
    where s.projeto_id=p_project and s.celula_origem_id=p_origin and s.celula_destino_id=p_destination
      and s.ativo and rm_private.workshop_stage_owned_v1(s.id,p_office)
  )
  select jsonb_build_object(
    'origin',origin.nome,'destination',destination.nome,
    'reference',jsonb_build_object('kind','stageApproval','id',s.id,'cellId',p_origin,'destinationCellId',p_destination,
      'allocationId',a.id,'approverId',s.aprovado_por_id,'approvedAt',s.data_aprovacao,'updatedAt',s.updated_at))
  from candidates s
  join public.rm_celulas origin on origin.id=s.celula_origem_id
  join public.rm_celulas destination on destination.id=s.celula_destino_id
  join lateral (
    select (array_agg(cp.id))[1] as id
    from public.rm_celulas_projeto cp
    where cp.projeto_id=p_project and cp.celula_id=p_origin and cp.retirada is distinct from true
      and (s.celula_projeto_id is null or cp.id=s.celula_projeto_id)
    having count(*)=1
  ) a on true
  where s.decision_count=1 and s.status='aprovado' and s.aprovado_por_id is not null and isfinite(s.data_aprovacao);
$$;
revoke all on function rm_private.report_stage_snapshot_v1(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $report_sources$
declare
  validator text:=pg_get_functiondef('rm_private.report_template_sources_check_v1(uuid,jsonb)'::regprocedure);
  sources text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  kinds constant text:='kind not in(''project'',''answer'',''measurements'',''photo'',''gallery'',''comparison'')';
  validate_cell constant text:='    if kind in(''answer'',''measurements'') and not exists (';
  result_start constant text:='  return jsonb_build_object(''project'',project_data,''model'',chosen,''blueprint'',blueprint,';
  result_end constant text:='''records'',coalesce(records,''[]''),''photos'',coalesce(photos,''[]''));';
begin
  if array_length(string_to_array(validator,kinds),1) is distinct from 2
    or array_length(string_to_array(validator,validate_cell),1) is distinct from 2
    or array_length(string_to_array(sources,result_start),1) is distinct from 2
    or array_length(string_to_array(sources,result_end),1) is distinct from 2 then
    raise exception 'Unexpected report source definition';
  end if;

  validator:=replace(validator,kinds,'kind not in(''project'',''answer'',''measurements'',''photo'',''gallery'',''comparison'',''stageApproval'')');
  execute replace(validator,validate_cell,$stage_validation$
    if kind='stageApproval' then
      if cell is null or jsonb_typeof(binding->'destinationCellId') is distinct from 'string'
        or (binding->>'destinationCellId')::uuid=cell
        or jsonb_typeof(binding->'required') is distinct from 'boolean' then
        raise exception 'Selecione duas células diferentes para a aprovação de etapa.' using errcode='22023';
      end if;
      if not rm_private.workshop_cell_owned_v1((binding->>'destinationCellId')::uuid,p_office) then
        raise exception 'Célula de destino indisponível nesta oficina.' using errcode='42501';
      end if;
    end if;
$stage_validation$||validate_cell);

  sources:=replace(sources,result_start,$stage_access$
  if exists(select 1 from jsonb_array_elements(blueprint->'bindings') b(value) where b.value->>'kind'='stageApproval')
    and p_context->'reportApprovalsRead' is distinct from 'true'::jsonb then
    raise exception 'Sem permissão para consultar aprovações de etapa.' using errcode='42501';
  end if;
$stage_access$||result_start);
  execute replace(sources,result_end,$stage_result$
    'records',coalesce(records,'[]'),'photos',coalesce(photos,'[]'),
    'stageApprovals',(select coalesce(jsonb_agg(s.snapshot order by p.origin,p.destination),'[]'::jsonb)
      from (select distinct (b->>'cellId')::uuid origin,(b->>'destinationCellId')::uuid destination
        from jsonb_array_elements(blueprint->'bindings') bindings(b) where b->>'kind'='stageApproval') p
      cross join lateral (select rm_private.report_stage_snapshot_v1(office,p_project,p.origin,p.destination)) s(snapshot)
      where s.snapshot is not null));
$stage_result$);
end
$report_sources$;

do $report_jobs$
declare
  jobs text:=pg_get_functiondef('public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)'::regprocedure);
  declaration constant text:='form_sources boolean;photo_sources boolean;';
  row_access constant text:='(job.needs_photos and not p_photos)';
  list_access constant text:='(p_photos or not j.needs_photos)';
  source_flags constant text:='into form_sources,photo_sources';
  guard_begin constant text:='    if (form_sources and not p_forms)';
  revision_start constant text:='    select coalesce(max(j.revision),0)+1 into next_revision';
  insert_cols constant text:='input_values,needs_forms,needs_photos,created_by';
  insert_flags constant text:='form_sources,photo_sources,actor,';
begin
  if array_length(string_to_array(jobs,declaration),1) is distinct from 2
    or array_length(string_to_array(jobs,row_access),1) is distinct from 3
    or array_length(string_to_array(jobs,list_access),1) is distinct from 2
    or array_length(string_to_array(jobs,source_flags),1) is distinct from 2
    or array_length(string_to_array(jobs,guard_begin),1) is distinct from 2
    or array_length(string_to_array(jobs,revision_start),1) is distinct from 2
    or array_length(string_to_array(jobs,insert_cols),1) is distinct from 2
    or array_length(string_to_array(jobs,insert_flags),1) is distinct from 2 then
    raise exception 'Unexpected report job definition';
  end if;
  jobs:=replace(jobs,declaration,declaration||'approval_sources boolean;');
  jobs:=replace(jobs,row_access,row_access||' or (job.needs_approvals and p_context->''reportApprovalsRead'' is distinct from ''true''::jsonb)');
  jobs:=replace(jobs,list_access,list_access||' and (not j.needs_approvals or p_context->''reportApprovalsRead''=''true''::jsonb)');
  jobs:=replace(jobs,source_flags,',coalesce(bool_or(b->>''kind''=''stageApproval''),false) into form_sources,photo_sources,approval_sources');
  jobs:=replace(jobs,guard_begin,guard_begin||' or (approval_sources and p_context->''reportApprovalsRead'' is distinct from ''true''::jsonb)');
  jobs:=replace(jobs,revision_start,$recheck$
    if approval_sources and exists (
      select 1 from jsonb_array_elements(definition.definition->'bindings') bindings(b)
      cross join lateral (select (rm_private.report_stage_snapshot_v1(office,p_project,(b->>'cellId')::uuid,
        (b->>'destinationCellId')::uuid))->'reference') s(reference)
      where b->>'kind'='stageApproval' and (
        (b->'required'='true'::jsonb and s.reference is null)
        or (p_data->'sources'->(b->>'field')) is distinct from
          case when s.reference is null then '[]'::jsonb else jsonb_build_array(s.reference) end)
    ) then raise exception 'A decisão de etapa mudou. Confira as fontes novamente.' using errcode='PT409'; end if;
$recheck$||revision_start);
  jobs:=replace(jobs,insert_cols,'input_values,needs_forms,needs_photos,needs_approvals,created_by');
  execute replace(jobs,insert_flags,'form_sources,photo_sources,approval_sources,actor,');
end
$report_jobs$;

do $dossier_jobs$
declare
  sources text:=pg_get_functiondef('public.rm_sso_project_dossier_sources_v1(text,jsonb,uuid,boolean,boolean,jsonb)'::regprocedure);
  jobs text:=pg_get_functiondef('public.rm_sso_project_dossier_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)'::regprocedure);
  source_access constant text:='(p_photos or not j.needs_photos)';
  stored_access constant text:='(job.needs_photos and not p_photos)';
  declaration constant text:='needs_forms boolean;needs_photos boolean;';
  reset_flag constant text:='needs_photos:=false;';
  selected_cols constant text:='),j.needs_forms,j.needs_photos';
  selected_vars constant text:='into label,modified,kind_label,reference,needs_forms,needs_photos';
  manifest constant text:='''needs_photos'',needs_photos,''reference'',reference));';
  job_declaration constant text:='forms_required boolean;photos_required boolean;';
  job_flags constant text:='into manifest,forms_required,photos_required';
  insert_cols constant text:='input_values,needs_forms,needs_photos,created_by';
  insert_flags constant text:='forms_required,photos_required,actor,';
begin
  if array_length(string_to_array(sources,source_access),1) is distinct from 3
    or array_length(string_to_array(sources,declaration),1) is distinct from 2
    or array_length(string_to_array(sources,reset_flag),1) is distinct from 2
    or array_length(string_to_array(sources,selected_cols),1) is distinct from 2
    or array_length(string_to_array(sources,selected_vars),1) is distinct from 2
    or array_length(string_to_array(sources,manifest),1) is distinct from 2
    or array_length(string_to_array(jobs,stored_access),1) is distinct from 2
    or array_length(string_to_array(jobs,job_declaration),1) is distinct from 2
    or array_length(string_to_array(jobs,job_flags),1) is distinct from 2
    or array_length(string_to_array(jobs,insert_cols),1) is distinct from 2
    or array_length(string_to_array(jobs,insert_flags),1) is distinct from 2 then
    raise exception 'Unexpected report/dossier authorization definition';
  end if;

  sources:=replace(sources,source_access,source_access||' and (not j.needs_approvals or p_context->''reportApprovalsRead''=''true''::jsonb)');
  sources:=replace(sources,declaration,declaration||'needs_approvals boolean;');
  sources:=replace(sources,reset_flag,reset_flag||'needs_approvals:=false;');
  sources:=replace(sources,selected_cols,selected_cols||',j.needs_approvals');
  sources:=replace(sources,selected_vars,selected_vars||',needs_approvals');
  execute replace(sources,manifest,$manifest$
    'needs_photos',needs_photos,'reference',reference)||case when needs_approvals
      then '{"needs_approvals":true}'::jsonb else '{}'::jsonb end);
$manifest$);
  jobs:=replace(jobs,stored_access,stored_access||' or (job.needs_approvals and p_context->''reportApprovalsRead'' is distinct from ''true''::jsonb)');
  jobs:=replace(jobs,job_declaration,job_declaration||'approvals_required boolean;');
  jobs:=replace(jobs,job_flags,',coalesce(bool_or(s.origin->''needs_approvals''=''true''::jsonb),false) '||job_flags||',approvals_required');
  jobs:=replace(jobs,insert_cols,'input_values,needs_forms,needs_photos,needs_approvals,created_by');
  execute replace(jobs,insert_flags,'forms_required,photos_required,approvals_required,actor,');
end
$dossier_jobs$;

notify pgrst,'reload schema';
commit;
