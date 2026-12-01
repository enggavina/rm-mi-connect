begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.project_report_acceptances (
  report_id uuid primary key references rm_private.project_report_jobs(id) on delete cascade,
  accepted_by uuid not null,
  accepted_by_name text not null check(length(btrim(accepted_by_name))>0),
  accepted_at timestamptz not null default clock_timestamp(),
  pdf_sha256 text not null check(pdf_sha256 ~ '^[a-f0-9]{64}$'),
  source_digest text not null check(source_digest ~ '^[a-f0-9]{64}$')
);
alter table rm_private.project_report_acceptances enable row level security;
revoke all on rm_private.project_report_acceptances from public,anon,authenticated,service_role;
create trigger project_report_acceptance_immutable before update on rm_private.project_report_acceptances
  for each row execute function rm_private.workshop_origin_immutable_v1();

create or replace function rm_private.project_report_job_dto_v1(p_job rm_private.project_report_jobs)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',p_job.id,'model_id',p_job.template_id,'model_version',p_job.template_version,
    'title',p_job.title,'category',p_job.category,'revision',p_job.revision,'status',p_job.status,
    'created_at',p_job.created_at,'completed_at',p_job.completed_at,'error',p_job.error_code,'sha256',p_job.output_sha256,
    'document_id',case when p_job.status='succeeded' then p_job.id end)
    || coalesce((select jsonb_build_object('technical_acceptance',to_jsonb(a)-'report_id')
      from rm_private.project_report_acceptances a where a.report_id=p_job.id and a.pdf_sha256=p_job.output_sha256
        and a.source_digest=p_job.source_digest),'{}'::jsonb)
$$;

create function public.rm_sso_project_report_accept_v1(p_session_hash text,p_context jsonb,p_project uuid,p_job uuid,
  p_sha256 text,p_forms boolean,p_photos boolean,p_can_decide boolean)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;
  actor uuid;
  actor_name text;
  deadline timestamptz;
  emission jsonb;
  job rm_private.project_report_jobs;
begin
  if p_can_decide is distinct from true then
    raise exception 'Sem autorização de aceite técnico.' using errcode='42501';
  end if;
  if p_project is null or p_job is null or coalesce(p_sha256,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'Confira a identificação da revisão.' using errcode='22023';
  end if;
  select w.workshop_id,w.actor_id,w.valid_until into office,actor,deadline
    from rm_private.report_web_actor_v1(p_session_hash,p_context) w;
  select nullif(btrim(u.nome),'') into actor_name from public.rm_users u where u.id=actor and (
    u.perfil='administrador' or (u.perfil='padr_o' and u.perfil_assinante &&
      array['aprovador','aprovador_supervis_o']::public.rm_perfil_assinante_enum[]));
  if actor_name is null then raise exception 'Sem autorização de aceite técnico.' using errcode='42501'; end if;

  -- The download check locks the published job and reuses the project, workshop and source permissions.
  emission:=public.rm_sso_project_report_jobs_v1(p_session_hash,p_context,p_project,'download',p_forms,p_photos,false,
    jsonb_build_object('jobId',p_job));
  select j.* into strict job from rm_private.project_report_jobs j where j.id=p_job
    and j.workshop_id=office and j.project_id=p_project;
  if job.category='dossie' then raise exception 'Selecione a revisão de um relatório.' using errcode='PT404'; end if;
  if job.output_sha256 is distinct from p_sha256 or not exists(
    select 1 from storage.objects o where o.bucket_id='rm-documentos' and o.name=emission->>'object_path'
      and o.archived_at is null and not o.is_delete_marker and o.metadata->>'mimetype'='application/pdf'
      and o.metadata->>'size'=job.output_bytes::text and o.user_metadata->>'sha256'=job.output_sha256
  ) then raise exception 'O PDF desta revisão não pôde ser confirmado.' using errcode='PT409'; end if;
  if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;

  insert into rm_private.project_report_acceptances(report_id,accepted_by,accepted_by_name,pdf_sha256,source_digest)
    values(job.id,actor,actor_name,job.output_sha256,job.source_digest) on conflict(report_id) do nothing;
  return rm_private.project_report_job_dto_v1(job);
end;
$$;

revoke all on function public.rm_sso_project_report_accept_v1(text,jsonb,uuid,uuid,text,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_accept_v1(text,jsonb,uuid,uuid,text,boolean,boolean,boolean) to service_role;
notify pgrst,'reload schema';
commit;
