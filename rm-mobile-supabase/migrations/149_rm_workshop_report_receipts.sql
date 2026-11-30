begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_sso_project_report_receipt_v1(p_session_hash text,p_context jsonb,p_project uuid,p_job uuid,
  p_forms boolean,p_photos boolean)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  emission jsonb;
  digest text;
  provenance jsonb;
begin
  -- Reuse the published PDF's workshop, project, source and completion checks.
  emission:=public.rm_sso_project_report_jobs_v1(p_session_hash,p_context,p_project,'download',p_forms,p_photos,false,
    jsonb_build_object('jobId',p_job));
  select j.source_digest,case when j.category='dossie' then jsonb_build_object('items',j.sources->'items')
    else j.sources end into strict digest,provenance
  from rm_private.project_report_jobs j where j.id=p_job and j.project_id=p_project;
  return jsonb_build_object('emission',emission-'object_path','source_digest',digest,'references',provenance);
end;
$$;

revoke all on function public.rm_sso_project_report_receipt_v1(text,jsonb,uuid,uuid,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_receipt_v1(text,jsonb,uuid,uuid,boolean,boolean) to service_role;

notify pgrst,'reload schema';
commit;
