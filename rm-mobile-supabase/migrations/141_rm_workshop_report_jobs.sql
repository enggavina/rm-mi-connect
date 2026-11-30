begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.project_report_jobs (
  id uuid primary key default gen_random_uuid(),
  workshop_id uuid not null references rm_private.workshop_references(id),
  project_id uuid not null references public.rm_projetos(id) on delete cascade,
  template_id uuid not null,
  template_version integer not null,
  title text not null check(length(title) between 1 and 160),
  category text not null check(category in('peritagem','fotos','comparativo','ensaios','outro')),
  revision integer not null check(revision>0),
  request_id uuid not null,
  source_digest text not null check(source_digest ~ '^[0-9a-f]{64}$'),
  sources jsonb not null check(jsonb_typeof(sources)='object'),
  input_values jsonb check(input_values is null or jsonb_typeof(input_values)='object'),
  needs_forms boolean not null,
  needs_photos boolean not null,
  created_by uuid not null references public.rm_users(id),
  created_at timestamptz not null default clock_timestamp(),
  authorized_by uuid not null references public.rm_users(id),
  session_hash text check(session_hash is null or session_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'queued' check(status in('queued','running','succeeded','failed')),
  attempts integer not null default 0 check(attempts between 0 and 5),
  next_attempt_at timestamptz not null default clock_timestamp(),
  lease_token uuid,
  lease_until timestamptz,
  error_code text check(error_code is null or error_code in('access','render','storage','interrupted')),
  output_sha256 text check(output_sha256 is null or output_sha256 ~ '^[0-9a-f]{64}$'),
  output_bytes integer check(output_bytes between 1 and 20971520),
  completed_at timestamptz,
  unique(workshop_id,project_id,request_id),
  unique(workshop_id,project_id,template_id,revision),
  foreign key(workshop_id,template_id,template_version)
    references rm_private.report_template_versions(workshop_id,template_id,version),
  check((status='running')=(lease_token is not null and lease_until is not null)),
  check((status='succeeded')=(completed_at is not null and output_sha256 is not null and output_bytes is not null)),
  check((status='succeeded')=(input_values is null)),
  check((status in('queued','running'))=(session_hash is not null))
);
create index project_report_jobs_pending on rm_private.project_report_jobs(next_attempt_at,created_at)
  where status in('queued','running');
create index project_report_jobs_timeline on rm_private.project_report_jobs(workshop_id,project_id,created_at desc,id desc);
alter table rm_private.project_report_jobs enable row level security;
revoke all on table rm_private.project_report_jobs from public,anon,authenticated,service_role;

do $storage$
begin
  if not exists(select 1 from storage.buckets where id='rm-documentos' and public is false) then
    raise exception 'The private EM documents bucket is unavailable';
  end if;
end;
$storage$;
create policy rm_project_report_private on storage.objects as restrictive for select to anon,authenticated
  using(bucket_id is distinct from 'rm-documentos' or coalesce(name not like 'web-reports/%',true));
create policy rm_project_report_objects_insert on storage.objects as restrictive for insert to anon,authenticated
  with check(bucket_id is distinct from 'rm-documentos' or coalesce(name not like 'web-reports/%',true));
create policy rm_project_report_objects_immutable on storage.objects as restrictive for update to anon,authenticated
  using(bucket_id is distinct from 'rm-documentos' or coalesce(name not like 'web-reports/%',true))
  with check(bucket_id is distinct from 'rm-documentos' or coalesce(name not like 'web-reports/%',true));
create policy rm_project_report_objects_delete on storage.objects as restrictive for delete to anon,authenticated
  using(bucket_id is distinct from 'rm-documentos' or coalesce(name not like 'web-reports/%',true));

create function rm_private.project_report_job_path_v1(p_project uuid,p_job uuid)
returns text language sql immutable set search_path='' as $$
  select 'web-reports/'||p_project::text||'/'||p_job::text||'.pdf'
$$;

create function rm_private.project_report_job_dto_v1(p_job rm_private.project_report_jobs)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',p_job.id,'model_id',p_job.template_id,'model_version',p_job.template_version,
    'title',p_job.title,'category',p_job.category,'revision',p_job.revision,'status',p_job.status,
    'created_at',p_job.created_at,'completed_at',p_job.completed_at,'error',p_job.error_code,'sha256',p_job.output_sha256,
    'document_id',case when p_job.status='succeeded' then p_job.id end)
$$;

alter table rm_private.project_delete_files drop constraint project_delete_files_object_path_check;
alter table rm_private.project_delete_files add constraint project_delete_files_object_path_check check(
  object_path ~ '^web-dossier/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pdf|jpg|png)$'
  or object_path ~ '^web-reports/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$'
);

create function rm_private.guard_generated_project_report_v1()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from rm_private.project_report_jobs j where j.id=old.id and j.status='succeeded')
    and (tg_op<>'DELETE' or not rm_private.project_deletion_in_progress_v1(old.projeto_id)) then
    raise exception 'Este relatório publicado é imutável.' using errcode='22023';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
create trigger rm_guard_generated_project_report before update or delete on public.rm_documentos
  for each row execute function rm_private.guard_generated_project_report_v1();

create function rm_private.queue_deleted_project_report_files_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare submission uuid;
begin
  perform j.id from rm_private.project_report_jobs j where j.project_id=old.id order by j.id for update of j;
  if not found then return old; end if;
  if exists(select 1 from rm_private.project_report_jobs j where j.project_id=old.id and j.status='running') then
    raise exception 'Há relatórios em processamento nesta OS. Aguarde e recarregue antes de excluir.' using errcode='PT409';
  end if;
  select r.client_submission_id into submission from rm_private.web_mutation_receipts r
    where r.operation='delete_project' and r.payload->>'id'=old.id::text and r.auth_user_id=auth.uid()
      and r.before_record->>'transaction_id'=txid_current()::text and r.result->'record'->'deleted'='true'::jsonb;
  if submission is null then raise exception 'Use a exclusão autorizada de projeto para remover esta OS.' using errcode='42501'; end if;
  insert into rm_private.project_delete_files(delete_submission_id,bucket_id,object_path)
    select submission,'rm-documentos',rm_private.project_report_job_path_v1(old.id,j.id)
    from rm_private.project_report_jobs j where j.project_id=old.id on conflict(object_path) do nothing;
  return old;
end;
$$;
create trigger rm_queue_deleted_project_report_files before delete on public.rm_projetos
  for each row execute function rm_private.queue_deleted_project_report_files_v1();

do $extend_delete$
declare
  original text:=pg_get_functiondef('rm_private.project_delete_context_v1(uuid)'::regprocedure);
  marker constant text:=' return jsonb_build_object(''project'',jsonb_build_object(''id'',p.id,';
begin
  if array_length(string_to_array(original,marker),1) is distinct from 2 then raise exception 'Unexpected project delete snapshot'; end if;
  execute replace(original,marker,
    ' files:=files+(select count(*) from rm_private.project_report_jobs j where j.project_id=p.id);'||chr(10)||marker);
end;
$extend_delete$;
revoke all on function rm_private.guard_generated_project_report_v1(),rm_private.queue_deleted_project_report_files_v1()
  from public,anon,authenticated,service_role;

create function public.rm_sso_project_report_jobs_v1(p_session_hash text,p_context jsonb,p_project uuid,p_operation text,
  p_forms boolean,p_photos boolean,p_manage boolean,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;actor uuid;deadline timestamptz;job rm_private.project_report_jobs;ident uuid;job_key uuid;
  definition rm_private.report_template_versions;form_sources boolean;photo_sources boolean;result jsonb;next_revision integer;
begin
  select w.workshop_id,w.actor_id,w.valid_until into office,actor,deadline from rm_private.report_web_actor_v1(p_session_hash,p_context) w;
  if p_project is null or p_forms is null or p_photos is null or p_manage is null or jsonb_typeof(p_data) is distinct from 'object'
    or p_operation is null or p_operation not in('list','find','download','enqueue','retry','verify','finish') then
    raise exception 'Pedido de relatório inválido.' using errcode='22023';
  end if;
  if not rm_private.workshop_project_owned_v1(p_project,office) then raise exception 'OS indisponível nesta oficina.' using errcode='PT404'; end if;
  if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  if p_operation in('enqueue','retry','verify','finish') and (not p_manage or not exists(
    select 1 from public.rm_users u where u.id=actor and u.perfil in('padr_o','administrador'))) then
    raise exception 'Sem autorização de emissão de relatórios na oficina.' using errcode='42501';
  end if;
  if p_operation='list' then
    select coalesce(jsonb_agg(r.dto order by r.created_at desc,r.id desc),'[]') into result from (
      select j.id,j.created_at,rm_private.project_report_job_dto_v1(j) dto
      from rm_private.project_report_jobs j where j.workshop_id=office and j.project_id=p_project
       and (p_forms or not j.needs_forms) and (p_photos or not j.needs_photos)
       and (not (p_data?'before') or (j.created_at,j.id)<((p_data->>'before')::timestamptz,(p_data->>'beforeId')::uuid))
      order by j.created_at desc,j.id desc limit 51) r;
    return result;
  end if;

  if p_operation in('find','enqueue') then
    ident:=(p_data->>'modelId')::uuid;
    job_key:=(p_data->>'requestId')::uuid;
    if ident is null or job_key is null or coalesce(p_data->>'digest','') !~ '^[0-9a-f]{64}$' then
      raise exception 'Identificação do pedido de relatório inválida.' using errcode='22023';
    end if;
    if p_operation='enqueue' then
      perform pg_advisory_xact_lock(hashtextextended(p_project::text,141));
    end if;
    select j.* into job from rm_private.project_report_jobs j
     where j.workshop_id=office and j.project_id=p_project and j.request_id=job_key;
    if found then
      if (job.needs_forms and not p_forms) or (job.needs_photos and not p_photos) then
        raise exception 'Origens do relatório indisponíveis.' using errcode='42501';
      end if;
      if job.template_id<>ident or job.source_digest<>p_data->>'digest' then raise exception 'Este pedido já usou outras fontes.' using errcode='PT409'; end if;
      return rm_private.project_report_job_dto_v1(job);
    end if;
    if p_operation='find' then return null; end if;
    if jsonb_typeof(p_data->'values') is distinct from 'object' or jsonb_typeof(p_data->'sources') is distinct from 'object'
      or octet_length((p_data->'values')::text)>18874368 or octet_length((p_data->'sources')::text)>2097152 then
      raise exception 'Conteúdo de emissão inválido.' using errcode='22023';
    end if;
    select v.* into definition from public.rm_projetos p
      join rm_private.workshop_project_ownership own on own.id=p.id and own.workshop_id=office
      join rm_private.report_template_assignments a on a.workshop_id=office and a.equipment_type_id=p.tipo_equipamento_id and a.template_id=ident
      join rm_private.report_template_versions v on v.workshop_id=a.workshop_id and v.template_id=a.template_id and v.version=a.version
      where p.id=p_project and a.version=(p_data->>'version')::int for share of p,own,a,v;
    if definition.template_id is null then raise exception 'O modelo atribuído mudou. Confira as fontes novamente.' using errcode='PT409'; end if;
    select coalesce(bool_or(b->>'kind' in('answer','measurements')),false),
      coalesce(bool_or(b->>'kind' in('photo','gallery','comparison')),false) into form_sources,photo_sources
      from jsonb_array_elements(definition.definition->'bindings') bindings(b);
    if (form_sources and not p_forms) or (photo_sources and not p_photos) or deadline<=clock_timestamp() then
      raise exception 'Origens do relatório indisponíveis.' using errcode='42501';
    end if;
    select coalesce(max(j.revision),0)+1 into next_revision from rm_private.project_report_jobs j
      where j.workshop_id=office and j.project_id=p_project and j.template_id=ident;
    insert into rm_private.project_report_jobs(workshop_id,project_id,template_id,template_version,title,category,
      revision,request_id,source_digest,sources,input_values,needs_forms,needs_photos,created_by,authorized_by,session_hash)
    values(office,p_project,ident,definition.version,definition.title,definition.category,next_revision,job_key,
      p_data->>'digest',p_data->'sources',p_data->'values',form_sources,photo_sources,actor,actor,p_session_hash) returning * into job;
    return rm_private.project_report_job_dto_v1(job);
  end if;

  ident:=(p_data->>'jobId')::uuid;
  select j.* into job from rm_private.project_report_jobs j
    where j.id=ident and j.workshop_id=office and j.project_id=p_project for update;
  if job.id is null or (job.needs_forms and not p_forms) or (job.needs_photos and not p_photos) then
    raise exception 'Emissão indisponível nesta OS.' using errcode='PT404';
  end if;
  if p_operation='download' then
    if job.status<>'succeeded' or not exists(select 1 from public.rm_documentos d where d.id=job.id and d.projeto_id=p_project) then
      raise exception 'PDF indisponível.' using errcode='PT404';
    end if;
    return rm_private.project_report_job_dto_v1(job)||jsonb_build_object('object_path',rm_private.project_report_job_path_v1(p_project,job.id));
  end if;
  if p_operation='retry' then
    if job.status='failed' then
      update rm_private.project_report_jobs set status='queued',attempts=0,next_attempt_at=clock_timestamp(),error_code=null,
        authorized_by=actor,session_hash=p_session_hash where id=job.id returning * into job;
    end if;
    return rm_private.project_report_job_dto_v1(job);
  end if;
  if p_operation='finish' and job.status='succeeded' and job.output_sha256=p_data->>'sha256'
    and job.output_bytes=(p_data->>'bytes')::integer then return rm_private.project_report_job_dto_v1(job); end if;
  if job.status<>'running' or job.session_hash is distinct from p_session_hash or job.authorized_by<>actor
    or job.lease_token is distinct from (p_data->>'lease')::uuid or job.lease_until<=clock_timestamp() or deadline<=clock_timestamp() then
    raise exception 'A reserva da emissão expirou.' using errcode='PT409';
  end if;
  if p_operation='verify' then return rm_private.project_report_job_dto_v1(job); end if;
  if not exists(select 1 from storage.objects o where o.bucket_id='rm-documentos'
    and o.name=rm_private.project_report_job_path_v1(p_project,job.id) and o.archived_at is null and not o.is_delete_marker
    and o.metadata->>'mimetype'='application/pdf' and o.metadata->>'size'=p_data->>'bytes'
    and o.user_metadata->>'sha256'=p_data->>'sha256') then
    raise exception 'O armazenamento ainda não confirmou este PDF.' using errcode='PT409';
  end if;
  insert into public.rm_documentos(id,projeto_id,nome,tipo_documento,arquivo_url,created_by)
  values(job.id,p_project,job.title||' · revisão '||job.revision,'Relatório técnico',
    'https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||
    rm_private.project_report_job_path_v1(p_project,job.id),job.created_by);
  update rm_private.project_report_jobs set status='succeeded',completed_at=clock_timestamp(),input_values=null,
    output_sha256=p_data->>'sha256',output_bytes=(p_data->>'bytes')::int,lease_token=null,lease_until=null,session_hash=null,error_code=null
    where id=job.id returning * into job;
  return rm_private.project_report_job_dto_v1(job);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'Pedido de relatório inválido.' using errcode='22023';
end;
$$;

create function public.rm_report_job_claim_v1()
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare job rm_private.project_report_jobs;layout jsonb;
begin
  if not pg_try_advisory_xact_lock(141,1) then return null; end if;
  update rm_private.project_report_jobs set status='failed',lease_token=null,lease_until=null,session_hash=null,error_code='interrupted'
    where status='running' and lease_until<=clock_timestamp() and attempts>=5;
  if (select count(*) from rm_private.project_report_jobs where status='running' and lease_until>clock_timestamp())>=3 then return null; end if;
  select j.* into job from rm_private.project_report_jobs j
    where (j.status='queued' and j.next_attempt_at<=clock_timestamp() or j.status='running' and j.lease_until<=clock_timestamp())
      and j.attempts<5 order by j.next_attempt_at,j.created_at,j.id for update skip locked limit 1;
  if job.id is null then return null; end if;
  update rm_private.project_report_jobs set status='running',attempts=attempts+1,
    lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '150 seconds'
    where id=job.id returning * into job;
  select v.definition->'definition' into layout from rm_private.report_template_versions v
    where v.workshop_id=job.workshop_id and v.template_id=job.template_id and v.version=job.template_version;
  return rm_private.project_report_job_dto_v1(job)||jsonb_build_object('project',job.project_id,'workshop',job.workshop_id,
    'session_hash',job.session_hash,'lease',job.lease_token,'lease_until',job.lease_until,'definition',layout,'values',job.input_values,
    'needs_forms',job.needs_forms,'needs_photos',job.needs_photos,'object_path',rm_private.project_report_job_path_v1(job.project_id,job.id));
end;
$$;

create function public.rm_report_job_fail_v1(p_job uuid,p_lease uuid,p_error text,p_permanent boolean)
returns boolean language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
begin
  if p_job is null or p_lease is null or p_error is null or p_error not in('access','render','storage','interrupted') or p_permanent is null then
    raise exception 'Falha de relatório inválida.' using errcode='22023';
  end if;
  update rm_private.project_report_jobs set status=case when p_permanent or attempts>=5 then 'failed' else 'queued' end,
    lease_token=null,lease_until=null,error_code=p_error,next_attempt_at=clock_timestamp()+make_interval(secs=>power(2,attempts)::int),
    session_hash=case when p_permanent or attempts>=5 then null else session_hash end
    where id=p_job and status='running' and lease_token=p_lease and lease_until>clock_timestamp();
  return found;
end;
$$;

revoke all on function rm_private.project_report_job_path_v1(uuid,uuid),rm_private.project_report_job_dto_v1(rm_private.project_report_jobs)
  from public,anon,authenticated,service_role;
revoke all on function public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb),
  public.rm_report_job_claim_v1(),public.rm_report_job_fail_v1(uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb),
  public.rm_report_job_claim_v1(),public.rm_report_job_fail_v1(uuid,uuid,text,boolean) to service_role;
notify pgrst,'reload schema';
commit;
