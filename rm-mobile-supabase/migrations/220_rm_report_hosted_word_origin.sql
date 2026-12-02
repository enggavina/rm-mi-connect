begin;
set local lock_timeout='5s';

alter table rm_private.project_report_jobs add column word_origin text
  check(word_origin is null or (word_origin='word-hosted' and word_version is not null));

do $hosted_reports$
declare
  dto text:=pg_get_functiondef('rm_private.project_report_job_dto_v1(rm_private.project_report_jobs)'::regprocedure);
  issue text:=pg_get_functiondef('public.rm_sso_report_word_issue_v1(text,jsonb,uuid,jsonb,boolean,boolean,boolean,boolean)'::regprocedure);
  origin_text constant text:='''origin'',''word-local''';
  validation constant text:='  if ident is null or job_id is null or bytes is null';
  acl constant text:='and (not job.needs_forms or p_forms is true) and (not job.needs_photos or p_photos is true)';
  source_check constant text:='if (form_sources and p_forms is distinct from true) or (photo_sources and p_photos is distinct from true)';
  origin_insert constant text:='template_id,template_version,word_version,';
  origin_values constant text:='ident,model.version,word.version,';
  form_columns constant text:='sources,needs_forms,needs_photos,created_by,authorized_by,';
  form_values constant text:='p_data->''sources'',form_sources,photo_sources,actor,actor,';
  approval_required constant text:='exists(select 1 from jsonb_array_elements(model.definition->''bindings'') approval(b) where b->>''kind''=''stageApproval'')';
begin
  if array_length(string_to_array(dto,origin_text),1) is distinct from 2
    or array_length(string_to_array(issue,validation),1) is distinct from 2
    or array_length(string_to_array(issue,acl),1) is distinct from 2
    or array_length(string_to_array(issue,source_check),1) is distinct from 2
    or array_length(string_to_array(issue,origin_insert),1) is distinct from 2
    or array_length(string_to_array(issue,origin_values),1) is distinct from 2
    or array_length(string_to_array(issue,form_columns),1) is distinct from 2
    or array_length(string_to_array(issue,form_values),1) is distinct from 2 then
    raise exception 'Definição inesperada da emissão Word';
  end if;
  execute replace(dto,origin_text,'''origin'',coalesce(p_job.word_origin,''word-local'')');
  issue:=replace(issue,validation,validation||' or (p_data ? ''origin'' and p_data->>''origin'' is distinct from ''word-hosted'')');
  issue:=replace(issue,acl,acl||' and (not job.needs_approvals or p_context->''reportApprovalsRead''=''true''::jsonb)');
  issue:=replace(issue,source_check,source_check||' or ('||approval_required||' and p_context->''reportApprovalsRead'' is distinct from ''true''::jsonb)');
  issue:=replace(issue,origin_insert,origin_insert||'word_origin,');
  issue:=replace(issue,origin_values,origin_values||'p_data->>''origin'',');
  issue:=replace(issue,form_columns,'sources,needs_forms,needs_photos,needs_approvals,created_by,authorized_by,');
  execute replace(issue,form_values,'p_data->''sources'',form_sources,photo_sources,'||approval_required||',actor,actor,');
end
$hosted_reports$;

notify pgrst,'reload schema';
commit;
