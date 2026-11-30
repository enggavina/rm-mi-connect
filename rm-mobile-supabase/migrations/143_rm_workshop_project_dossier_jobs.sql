begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table rm_private.project_report_jobs alter column template_id drop not null;
alter table rm_private.project_report_jobs alter column template_version drop not null;
alter table rm_private.project_report_jobs drop constraint project_report_jobs_category_check;
alter table rm_private.project_report_jobs add constraint project_report_jobs_category_check check(
  (category='dossie' and template_id is null and template_version is null)
  or (category in('peritagem','fotos','comparativo','ensaios','outro') and template_id is not null and template_version is not null)
);
create unique index project_dossier_jobs_revision on rm_private.project_report_jobs(workshop_id,project_id,revision) where category='dossie';

do $retarget$
declare
  finalize text:=pg_get_functiondef('public.rm_sso_project_report_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)'::regprocedure);
  inventory text:=pg_get_functiondef('public.rm_sso_project_dossier_sources_v1(text,jsonb,uuid,boolean,boolean,jsonb)'::regprocedure);
  title_marker constant text:='values(job.id,p_project,job.title||'' · revisão ''||job.revision,''Relatório técnico'',';
  origins_marker constant text:='insert into public.rm_documentos(id,projeto_id,nome,tipo_documento,arquivo_url,created_by)';
  actor_marker constant text:='rm_private.project_report_job_path_v1(p_project,job.id),job.created_by);';
  inventory_marker constant text:='j.workshop_id=office and j.status=''succeeded''';
begin
  if array_length(string_to_array(finalize,title_marker),1) is distinct from 2
    or array_length(string_to_array(finalize,origins_marker),1) is distinct from 2
    or array_length(string_to_array(finalize,actor_marker),1) is distinct from 2
    or array_length(string_to_array(inventory,inventory_marker),1) is distinct from 3 then
    raise exception 'Unexpected report/dossier publication boundary';
  end if;
  finalize:=replace(finalize,origins_marker,
    'insert into public.rm_documentos(id,projeto_id,nome,tipo_documento,arquivo_url,created_by,documentos_origem_ids)');
  finalize:=replace(finalize,title_marker,
    'values(job.id,p_project,job.title||'' · revisão ''||job.revision,case when job.category=''dossie'' then ''Dossiê técnico'' else ''Relatório técnico'' end,');
  execute replace(finalize,actor_marker,
    'rm_private.project_report_job_path_v1(p_project,job.id),job.created_by,case when job.category=''dossie'' then array('||
    'select (m->>''id'')::uuid from jsonb_array_elements(job.sources->''items'') as entries(m) where m->>''source'' in(''report'',''document'')) else ''{}''::uuid[] end);');
  execute replace(inventory,inventory_marker,inventory_marker||' and j.category<>''dossie''');
end;
$retarget$;

create function public.rm_sso_project_dossier_jobs_v1(p_session_hash text,p_context jsonb,p_project uuid,p_operation text,
  p_forms boolean,p_photos boolean,p_manage boolean,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;actor uuid;deadline timestamptz;request_key uuid;job rm_private.project_report_jobs;
  confirmed jsonb;cover jsonb;manifest jsonb;next_revision int;forms_required boolean;photos_required boolean;
begin
  select w.workshop_id,w.actor_id,w.valid_until into office,actor,deadline from rm_private.report_web_actor_v1(p_session_hash,p_context) w;
  if p_project is null or p_forms is null or p_photos is null or p_manage is null or jsonb_typeof(p_data) is distinct from 'object'
    or p_operation is null or p_operation not in('find','enqueue') then
    raise exception 'Pedido de dossiê inválido.' using errcode='22023';
  end if;
  if not rm_private.workshop_project_owned_v1(p_project,office) then raise exception 'OS indisponível nesta oficina.' using errcode='PT404'; end if;
  if deadline<=clock_timestamp() or not p_manage or not exists(
    select 1 from public.rm_users u where u.id=actor and u.perfil in('padr_o','administrador')) then
    raise exception 'Sem autorização de emissão de dossiê na oficina.' using errcode='42501';
  end if;
  request_key:=(p_data->>'requestId')::uuid;
  if request_key is null or coalesce(p_data->>'digest','') !~ '^[0-9a-f]{64}$' then
    raise exception 'Identificação do pedido de dossiê inválida.' using errcode='22023';
  end if;
  if p_operation='enqueue' then
    perform pg_advisory_xact_lock(hashtextextended(p_project::text,141));
  end if;
  select j.* into job from rm_private.project_report_jobs j
    where j.workshop_id=office and j.project_id=p_project and j.request_id=request_key;
  if job.id is not null then
    if (job.needs_forms and not p_forms) or (job.needs_photos and not p_photos) then
      raise exception 'Origens do dossiê indisponíveis.' using errcode='42501';
    end if;
    if job.category<>'dossie' or job.source_digest<>p_data->>'digest' then
      raise exception 'Este pedido já usou outra composição.' using errcode='PT409';
    end if;
    return rm_private.project_report_job_dto_v1(job);
  end if;
  if p_operation='find' then return null; end if;

  if jsonb_typeof(p_data->'selection') is distinct from 'array' or jsonb_typeof(p_data->'manifest') is distinct from 'array'
    or octet_length(p_data::text)>1048576 then raise exception 'Composição do dossiê inválida.' using errcode='22023'; end if;
  confirmed:=public.rm_sso_project_dossier_sources_v1(p_session_hash,p_context,p_project,p_forms,p_photos,p_data->'selection');
  cover:=confirmed->'project';
  if jsonb_array_length(confirmed->'sources')<>jsonb_array_length(p_data->'manifest') or
    (cover->>'updated_at')::timestamptz is distinct from (p_data->>'projectVersion')::timestamptz then
    raise exception 'As fontes do dossiê mudaram. Confira a composição.' using errcode='PT409';
  end if;
  if exists(select 1 from jsonb_array_elements(confirmed->'sources') with ordinality s(origin,seq)
    join jsonb_array_elements(p_data->'manifest') with ordinality m(media,seq) using(seq)
    where s.origin->'id' is distinct from m.media->'id' or s.origin->'source' is distinct from m.media->'source'
      or (s.origin->>'updated_at')::timestamptz is distinct from (m.media->>'updated_at')::timestamptz
      or s.origin->'reference' is null or s.origin->'reference'='null'::jsonb
      or coalesce(m.media->>'sha256','') !~ '^[0-9a-f]{64}$'
      or coalesce(m.media->>'mime','') not in('application/pdf','image/jpeg','image/png')
      or (s.origin->>'source'='report' and s.origin->'reference'->>'sha256' is distinct from m.media->>'sha256')) then
    raise exception 'Uma fonte da composição não pôde ser confirmada.' using errcode='PT409';
  end if;
  select jsonb_agg((s.origin-'reference')||jsonb_build_object('sha256',m.media->'sha256','mime',m.media->'mime') order by seq),
    bool_or(s.origin->'needs_forms'='true'::jsonb),bool_or(s.origin->'needs_photos'='true'::jsonb)
    into manifest,forms_required,photos_required
    from jsonb_array_elements(confirmed->'sources') with ordinality s(origin,seq)
    join jsonb_array_elements(p_data->'manifest') with ordinality m(media,seq) using(seq);
  if deadline<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  select coalesce(max(revision),0)+1 into next_revision from rm_private.project_report_jobs j
    where j.workshop_id=office and j.project_id=p_project and j.category='dossie';
  insert into rm_private.project_report_jobs(workshop_id,project_id,title,category,revision,request_id,source_digest,sources,
    input_values,needs_forms,needs_photos,created_by,authorized_by,session_hash)
  values(office,p_project,left('Dossiê técnico · OS '||coalesce(nullif(cover->>'os',''),p_project::text),160),'dossie',next_revision,request_key,
    p_data->>'digest',jsonb_build_object('cover',cover,'items',manifest),
    jsonb_build_object('cover',cover,'selection',p_data->'selection','manifest',manifest),forms_required,photos_required,actor,actor,p_session_hash)
    returning * into job;
  return rm_private.project_report_job_dto_v1(job);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise exception 'Identificação da composição inválida.' using errcode='22023';
end;
$$;
revoke all on function public.rm_sso_project_dossier_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_dossier_jobs_v1(text,jsonb,uuid,text,boolean,boolean,boolean,jsonb)
  to service_role;
notify pgrst,'reload schema';
commit;
