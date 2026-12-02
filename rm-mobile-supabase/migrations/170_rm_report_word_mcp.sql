begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_word_drafts (
  workshop_id uuid not null,
  template_id uuid not null,
  source_version int not null,
  revision int not null default 1,
  spec jsonb not null check(jsonb_typeof(spec)='object' and octet_length(spec::text)<=65536),
  updated_by uuid not null references public.rm_users(id),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id),
  foreign key(workshop_id,template_id,source_version)
    references rm_private.report_template_versions(workshop_id,template_id,version)
);

create table rm_private.report_word_versions (
  workshop_id uuid not null,
  template_id uuid not null,
  source_version int not null,
  version int not null check(version>0),
  draft_revision int not null,
  spec jsonb not null,
  equipment_types uuid[] not null check(cardinality(equipment_types) between 1 and 100),
  published_by uuid not null references public.rm_users(id),
  published_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id,version),
  unique(workshop_id,template_id,draft_revision),
  foreign key(workshop_id,template_id,source_version)
    references rm_private.report_template_versions(workshop_id,template_id,version)
);

alter table rm_private.report_word_drafts enable row level security;
alter table rm_private.report_word_versions enable row level security;
revoke all on rm_private.report_word_drafts,rm_private.report_word_versions from public,anon,authenticated,service_role;

alter table rm_private.project_report_jobs add column word_version int;
alter table rm_private.project_report_jobs add constraint project_report_word_version_fk
  foreign key(workshop_id,template_id,word_version)
  references rm_private.report_word_versions(workshop_id,template_id,version);

create or replace function rm_private.project_report_job_dto_v1(p_job rm_private.project_report_jobs)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',p_job.id,'model_id',p_job.template_id,'model_version',p_job.template_version,
    'title',p_job.title,'category',p_job.category,'revision',p_job.revision,'status',p_job.status,
    'created_at',p_job.created_at,'completed_at',p_job.completed_at,'error',p_job.error_code,'sha256',p_job.output_sha256,
    'document_id',case when p_job.status='succeeded' then p_job.id end)
    || case when p_job.word_version is null then '{}'::jsonb else
      jsonb_build_object('origin','word-local','word_version',p_job.word_version,'created_by',p_job.created_by) end
    || coalesce((select jsonb_build_object('technical_acceptance',to_jsonb(a)-'report_id')
      from rm_private.project_report_acceptances a where a.report_id=p_job.id and a.pdf_sha256=p_job.output_sha256
        and a.source_digest=p_job.source_digest),'{}'::jsonb)
$$;

create function public.rm_sso_report_word_catalog_v1(p_session_hash text,p_context jsonb,p_action text,p_data jsonb,
  p_manage boolean,p_forms boolean)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid; actor uuid; deadline timestamptz; ident uuid; project uuid; equipment uuid;
  source_version int; expected int; types uuid[]; next_version int;
  draft rm_private.report_word_drafts; published rm_private.report_word_versions;
begin
  select a.workshop_id,a.actor_id,a.valid_until into office,actor,deadline
    from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>75000 then
    raise exception 'Dados de catálogo inválidos.' using errcode='22023';
  end if;
  if p_action='project' then
    begin
      select p.id into strict project from public.rm_projetos p
        join rm_private.workshop_project_ownership own on own.id=p.id and own.workshop_id=office
        where btrim(p.numero::text)=p_data->>'os';
    exception when no_data_found then
      raise exception 'OS indisponível nesta oficina.' using errcode='PT404';
    when too_many_rows then
      raise exception 'Há mais de uma OS com esse número nesta oficina.' using errcode='PT409';
    end;
    return to_jsonb(project);
  end if;
  ident:=(p_data->>'model')::uuid;
  if p_action in('list','version','occurrences') then
    project:=(p_data->>'project')::uuid;
    select rm_private.report_effective_equipment_type_v1(p.tipo_equipamento_id,e.tipo_equipamento_id,office)
      into equipment from public.rm_projetos p
      join rm_private.workshop_project_ownership o on o.id=p.id and o.workshop_id=office
      left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id
      where p.id=project;
    if not found then raise exception 'OS indisponível.' using errcode='PT404'; end if;
    if p_action='list' then
      return coalesce((select jsonb_agg(items.result order by items.title,items.template_id,items.version desc) from (
        select v.template_id,v.version,c.title,
          to_jsonb(v)-'spec'||jsonb_build_object('title',c.title,'file',v.spec->>'file','sha256',v.spec->>'sha256',
            'current_source',a.version=v.source_version) as result
        from rm_private.report_word_versions v
        join rm_private.report_template_assignments a on a.workshop_id=v.workshop_id and a.template_id=v.template_id
          and a.equipment_type_id=equipment
        join rm_private.report_template_versions c on c.workshop_id=v.workshop_id and c.template_id=v.template_id
          and c.version=v.source_version
        where v.workshop_id=office and equipment=any(v.equipment_types)
      ) items),'[]');
    end if;
    if p_action='occurrences' then
      if p_forms is distinct from true then raise exception 'Sem acesso aos formulários.' using errcode='42501'; end if;
      return coalesce((select jsonb_agg(to_jsonb(r) order by r.reviewed_at desc nulls last,r.id) from (
        select s.id,s.form_id,s.celula_id as cell_id,f.titulo as form_title,c.nome as cell_name,s.data_revisao as reviewed_at
          from public.rm_registros_formulario s join public.rm_forms f on f.id=s.form_id
          join public.rm_celulas c on c.id=s.celula_id
          where s.projeto_id=project and s.preenchido and s.status='aprovado'
            and rm_private.workshop_form_record_owned_v1(s.projeto_id,s.celula_id,s.form_id,office)
          order by s.data_revisao desc nulls last,s.id limit 150
      ) r),'[]');
    end if;
    select v.* into published from rm_private.report_word_versions v
      join rm_private.report_template_assignments a on a.workshop_id=v.workshop_id and a.template_id=v.template_id
        and a.equipment_type_id=equipment
      where v.workshop_id=office and v.template_id=ident and v.version=(p_data->>'version')::int
        and equipment=any(v.equipment_types);
    if not found then raise exception 'Versão Word indisponível.' using errcode='PT404'; end if;
    return to_jsonb(published);
  end if;

  if p_action not in('draft','save','publish') or p_manage is distinct from true or
    not exists(select 1 from public.rm_users u where u.id=actor and u.perfil='administrador') then
    raise exception 'Sem permissão para gerenciar modelos Word.' using errcode='42501';
  end if;
  perform 1 from rm_private.report_templates t where t.workshop_id=office and t.id=ident for update;
  if not found then raise exception 'Modelo EM indisponível nesta oficina.' using errcode='PT404'; end if;
  select d.* into draft from rm_private.report_word_drafts d where d.workshop_id=office and d.template_id=ident;
  if p_action='draft' then
    return case when draft.template_id is null then null else to_jsonb(draft) end;
  end if;
  expected:=(p_data->>'revision')::int;
  if p_action='save' then
    source_version:=(p_data->>'source_version')::int;
    if not exists(select 1 from rm_private.report_template_versions v where v.workshop_id=office
        and v.template_id=ident and v.version=source_version) then
      raise exception 'Versão das fontes indisponível.' using errcode='PT404';
    end if;
    if draft.source_version=source_version and draft.spec=p_data->'spec' then return to_jsonb(draft); end if;
    if expected is distinct from coalesce(draft.revision,0) then
      raise exception 'O rascunho mudou. Consulte a revisão atual.' using errcode='PT409';
    end if;
    insert into rm_private.report_word_drafts as d(workshop_id,template_id,source_version,spec,updated_by)
    values(office,ident,source_version,p_data->'spec',actor)
    on conflict(workshop_id,template_id) do update set source_version=excluded.source_version,
      revision=d.revision+1,spec=excluded.spec,updated_by=actor,updated_at=clock_timestamp()
    returning * into draft;
    return to_jsonb(draft);
  end if;

  select array_agg(x.value::uuid order by x.value::uuid) into types
    from jsonb_array_elements_text(p_data->'types') x(value);
  if draft.template_id is null or expected is distinct from draft.revision or types is null
    or cardinality(types) not between 1 and 100 or p_data->'spec' is distinct from draft.spec
    or cardinality(types)<>(select count(distinct type_id) from unnest(types) t(type_id)) then
    raise exception 'Revise o mapeamento ou os tipos de equipamento.' using errcode='PT409';
  end if;
  if (select count(*) from (
    select a.equipment_type_id from rm_private.report_template_assignments a
     where a.workshop_id=office and a.template_id=ident and a.version=draft.source_version
       and a.equipment_type_id=any(types) for share
  ) allowed)<>cardinality(types) then
    raise exception 'A versão das fontes precisa estar atribuída aos tipos selecionados.' using errcode='PT409';
  end if;
  select v.* into published from rm_private.report_word_versions v where v.workshop_id=office and v.template_id=ident
    and v.draft_revision=draft.revision;
  if found then
    if published.equipment_types=types then return to_jsonb(published); end if;
    raise exception 'Esta revisão já foi publicada para outros tipos.' using errcode='PT409';
  end if;
  select coalesce(max(v.version),0)+1 into next_version from rm_private.report_word_versions v
    where v.workshop_id=office and v.template_id=ident;
  insert into rm_private.report_word_versions(workshop_id,template_id,source_version,version,draft_revision,spec,equipment_types,published_by)
    values(office,ident,draft.source_version,next_version,draft.revision,draft.spec,types,actor) returning * into published;
  return to_jsonb(published);
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Dados de catálogo inválidos.' using errcode='22023';
end;
$$;

create function public.rm_sso_report_word_issue_v1(p_session_hash text,p_context jsonb,p_project uuid,p_data jsonb,
  p_forms boolean,p_photos boolean,p_manage boolean,p_finish boolean)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid; actor uuid; deadline timestamptz; word rm_private.report_word_versions;
  model rm_private.report_template_versions; job rm_private.project_report_jobs;
  equipment uuid; ident uuid; job_id uuid; next_revision int; form_sources boolean; photo_sources boolean;
  bytes int; sha text; digest text; path text;
begin
  select a.workshop_id,a.actor_id,a.valid_until into office,actor,deadline
    from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  if p_manage is distinct from true or not exists(select 1 from public.rm_users u
      where u.id=actor and u.perfil in('administrador','padr_o')) then
    raise exception 'Sem permissão para emitir relatórios.' using errcode='42501';
  end if;
  select rm_private.report_effective_equipment_type_v1(p.tipo_equipamento_id,e.tipo_equipamento_id,office)
    into equipment from public.rm_projetos p
    join rm_private.workshop_project_ownership o on o.id=p.id and o.workshop_id=office
    left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id
    where p.id=p_project for share of p,o;
  if not found then raise exception 'OS indisponível nesta oficina.' using errcode='PT404'; end if;
  ident:=(p_data->>'model')::uuid; job_id:=(p_data->>'id')::uuid;
  sha:=p_data->>'sha256'; digest:=p_data->>'digest'; bytes:=(p_data->>'bytes')::int;
  if ident is null or job_id is null or bytes is null or bytes not between 1 and 20971520
    or coalesce(sha,'') !~ '^[a-f0-9]{64}$' or coalesce(digest,'') !~ '^[a-f0-9]{64}$' then
    raise exception 'Recibo inválido.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project::text,141));
  select j.* into job from rm_private.project_report_jobs j
    where j.workshop_id=office and j.project_id=p_project and j.request_id=job_id;
  if found then
    if job.id=job_id and job.template_id=ident and job.word_version=(p_data->>'word_version')::int
      and job.created_by=actor and job.output_sha256=sha and job.output_bytes=bytes and job.source_digest=digest
      and (not job.needs_forms or p_forms is true) and (not job.needs_photos or p_photos is true) then
      return rm_private.project_report_job_dto_v1(job);
    end if;
    raise exception 'Este pedido de emissão já existe.' using errcode='PT409';
  end if;
  if not p_finish then return null; end if;
  select w.* into word from rm_private.report_word_versions w
    join rm_private.report_template_assignments a on a.workshop_id=w.workshop_id and a.template_id=w.template_id
      and a.version=w.source_version and a.equipment_type_id=equipment
    where w.workshop_id=office and w.template_id=ident and w.version=(p_data->>'word_version')::int
      and equipment=any(w.equipment_types) for share of a,w;
  if not found then raise exception 'A versão das fontes mudou.' using errcode='PT409'; end if;
  select v.* into strict model from rm_private.report_template_versions v
    where v.workshop_id=office and v.template_id=ident and v.version=word.source_version;
  select coalesce(bool_or(b->>'kind' in('answer','measurements')),false),
    coalesce(bool_or(b->>'kind' in('photo','gallery','comparison')),false) into form_sources,photo_sources
    from jsonb_array_elements(model.definition->'bindings') bindings(b);
  if (form_sources and p_forms is distinct from true) or (photo_sources and p_photos is distinct from true)
    or deadline<=clock_timestamp() then
    raise exception 'Origens do relatório indisponíveis.' using errcode='42501';
  end if;
  path:=rm_private.project_report_job_path_v1(p_project,job_id);
  if not exists(select 1 from storage.objects o where o.bucket_id='rm-documentos' and o.name=path
    and o.archived_at is null and not o.is_delete_marker and o.metadata->>'mimetype'='application/pdf'
    and o.metadata->>'size'=bytes::text and o.user_metadata->>'sha256'=sha)
    or jsonb_typeof(p_data->'sources') is distinct from 'object' or octet_length((p_data->'sources')::text)>2097152 then
    raise exception 'O armazenamento ou as fontes não puderam ser confirmados.' using errcode='PT409';
  end if;
  select coalesce(max(j.revision),0)+1 into next_revision from rm_private.project_report_jobs j
    where j.workshop_id=office and j.project_id=p_project and j.template_id=ident;
  insert into rm_private.project_report_jobs(id,workshop_id,project_id,template_id,template_version,word_version,
    title,category,revision,request_id,source_digest,sources,needs_forms,needs_photos,created_by,authorized_by,
    status,output_sha256,output_bytes,completed_at)
    values(job_id,office,p_project,ident,model.version,word.version,model.title,model.category,next_revision,job_id,
      digest,p_data->'sources',form_sources,photo_sources,actor,actor,'succeeded',sha,bytes,clock_timestamp()) returning * into job;
  insert into public.rm_documentos(id,projeto_id,nome,tipo_documento,arquivo_url,created_by)
    values(job.id,p_project,job.title||' · revisão '||job.revision,'Relatório técnico',
      'https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||path,actor);
  return rm_private.project_report_job_dto_v1(job);
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Pedido de emissão inválido.' using errcode='22023';
end;
$$;

revoke all on function public.rm_sso_report_word_catalog_v1(text,jsonb,text,jsonb,boolean,boolean),
  public.rm_sso_report_word_issue_v1(text,jsonb,uuid,jsonb,boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_report_word_catalog_v1(text,jsonb,text,jsonb,boolean,boolean),
  public.rm_sso_report_word_issue_v1(text,jsonb,uuid,jsonb,boolean,boolean,boolean,boolean) to service_role;

notify pgrst,'reload schema';
commit;
