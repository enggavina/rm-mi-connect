begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_templates (
  id uuid primary key,
  workshop_id uuid not null references rm_private.workshop_references(id),
  title text not null check(length(title) between 1 and 160),
  category text not null check(category in('peritagem','fotos','comparativo','ensaios','outro')),
  draft jsonb not null check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=3145728),
  revision bigint not null default 1 check(revision between 1 and 9007199254740991),
  creation_fingerprint bytea not null,
  created_by uuid not null,
  updated_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique(workshop_id,id)
);

create table rm_private.report_template_versions (
  workshop_id uuid not null,
  template_id uuid not null,
  version integer not null check(version>0),
  draft_revision bigint not null,
  title text not null,
  category text not null,
  definition jsonb not null check(jsonb_typeof(definition)='object' and octet_length(definition::text)<=3145728),
  published_by uuid not null,
  published_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id,version),
  unique(workshop_id,template_id,draft_revision),
  foreign key(workshop_id,template_id) references rm_private.report_templates(workshop_id,id)
);

create table rm_private.report_template_assignments (
  workshop_id uuid not null,
  template_id uuid not null,
  equipment_type_id uuid not null references public.rm_tipos_equipamento(id) on delete cascade,
  version integer not null,
  assigned_by uuid not null,
  assigned_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id,equipment_type_id),
  foreign key(workshop_id,template_id,version) references rm_private.report_template_versions(workshop_id,template_id,version)
);
create index report_template_assignments_by_equipment on rm_private.report_template_assignments(workshop_id,equipment_type_id);
create index report_templates_by_workshop on rm_private.report_templates(workshop_id,updated_at desc,id);

alter table rm_private.report_templates enable row level security;
alter table rm_private.report_template_versions enable row level security;
alter table rm_private.report_template_assignments enable row level security;
revoke all on rm_private.report_templates,rm_private.report_template_versions,rm_private.report_template_assignments from public,anon,authenticated,service_role;
create trigger report_version_immutable before update or delete on rm_private.report_template_versions
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_version_no_truncate before truncate on rm_private.report_template_versions
  for each statement execute function rm_private.workshop_origin_immutable_v1();

create function rm_private.report_form_sources_v1(p_office uuid)
returns table(cell_id uuid,cell_name text,form_id uuid,form_title text,version integer,created_at timestamptz)
language sql stable set search_path='' as $$
  select c.id,c.nome,f.id,f.titulo,coalesce(v.version,1),f.created_at
  from public.rm_celulas c join rm_private.workshop_cell_ownership own_cell on own_cell.cell_id=c.id and own_cell.workshop_id=p_office
  join rm_private.workshop_catalog_ownership own_form on own_form.workshop_id=p_office and own_form.object_kind='form_model'
  join public.rm_forms f on f.id=own_form.object_id and f.ativo
  left join public.rm_form_template_versions v on v.form_id=f.id
  where c.id=any(f.celulas_ids) or exists (
    select 1 from public.rm_celula_form_tipos_equipamento m
    join public.rm_celula_tipos_equipamento a on a.id=m.celula_tipo_equipamento_id
    where m.form_id=f.id and a.celula_id=c.id
  );
$$;

create function rm_private.report_template_sources_check_v1(p_office uuid,p_draft jsonb)
returns void language plpgsql stable set search_path='' as $$
declare binding jsonb; kind text; cell uuid; form uuid;
begin
  if p_draft->'definition'->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p_draft->'bindings') is distinct from 'array' or jsonb_array_length(p_draft->'bindings')>120 then
    raise exception 'Estrutura de modelo inválida.' using errcode='22023';
  end if;
  for binding in select value from jsonb_array_elements(p_draft->'bindings') loop
    kind:=binding->>'kind';cell:=(binding->>'cellId')::uuid;form:=(binding->>'formId')::uuid;
    if jsonb_typeof(binding) is distinct from 'object' or kind is null
      or kind not in('project','answer','measurements','photo','gallery','comparison') then
      raise exception 'Origem de relatório inválida.' using errcode='22023';
    end if;
    if cell is not null and not rm_private.workshop_cell_owned_v1(cell,p_office) then
      raise exception 'Origem indisponível nesta oficina.' using errcode='42501';
    end if;
    if kind in('answer','measurements') and not exists (
      select 1 from rm_private.report_form_sources_v1(p_office) s where s.cell_id=cell and s.form_id=form
    ) then raise exception 'Formulário indisponível nesta célula.' using errcode='42501'; end if;
    if kind='answer' and not exists (
      select 1 from public.rm_questoes q where q.form_id=form and q.id=(binding->>'questionId')::uuid and q.tipo::text<>'subt_tulo'
    ) then raise exception 'Questão indisponível na versão selecionada.' using errcode='42501'; end if;
  end loop;
end;
$$;
revoke all on function rm_private.report_form_sources_v1(uuid),rm_private.report_template_sources_check_v1(uuid,jsonb)
  from public,anon,authenticated,service_role;

create function public.rm_sso_report_templates_v1(p_session_hash text,p_context jsonb,p_operation text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  authority_issuer constant text:='https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1';
  subject uuid;actor uuid;local_expiry timestamptz;issued timestamptz;expires timestamptz;office uuid;principal jsonb;
  report_id uuid;source_id uuid;requested_revision bigint;equipment uuid;published integer;report_title text;
  template rm_private.report_templates;versioned rm_private.report_template_versions;res jsonb;fingerprint bytea;
begin
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>3150000 or p_operation is null
    or p_operation not in('list','detail','version','sources','questions','create','duplicate','save','publish','assign','unassign') then
    raise exception 'Operação de modelo inválida.' using errcode='22023';
  end if;
  select b.subject,u.id,s.expires_at into subject,actor,local_expiry
    from rm_private.sso_sessions s join rm_private.sso_identity_bindings b on b.id=s.binding_id
    join public.rm_users u on u.id=b.rm_user_id and u.auth_user_id=b.auth_user_id
    join auth.sessions a on a.id=s.local_session_id and a.user_id=b.auth_user_id
    where s.hash=p_session_hash and b.enabled and b.issuer=authority_issuer and u.status='ativo' and u.perfil='administrador'
    for share of s,b,u,a;
  if not found or local_expiry<=clock_timestamp() then raise exception 'Acesso ao catálogo indisponível.' using errcode='42501'; end if;
  principal:=p_context->'principals'->0;
  if p_context->'version' is distinct from '2'::jsonb or p_context->>'application' is distinct from 'em'
    or p_context->>'channel' is distinct from 'web' or p_context->>'authority' is distinct from authority_issuer
    or p_context->'workshop'->'active' is distinct from 'true'::jsonb
    or jsonb_typeof(p_context->'principals') is distinct from 'array' or jsonb_array_length(p_context->'principals')<>1
    or principal->>'kind' is distinct from 'corporate' or principal->>'issuer' is distinct from authority_issuer
    or principal->>'subject' is distinct from subject::text then
    raise exception 'Contexto de oficina inválido.' using errcode='42501';
  end if;
  issued:=(p_context->>'issued_at')::timestamptz;expires:=(p_context->>'expires_at')::timestamptz;
  select w.id into office from rm_private.workshop_references w
    where w.id=(p_context->'workshop'->>'id')::uuid and w.code=p_context->'workshop'->>'code' and w.authority=authority_issuer for share;
  if office is null or issued is null or expires is null or not isfinite(issued) or not isfinite(expires)
    or abs(extract(epoch from clock_timestamp()-issued))>15 or expires<=clock_timestamp()
    or expires<=issued or expires-issued>interval '5 minutes' then
    raise exception 'Oficina indisponível ou contexto expirado.' using errcode='42501';
  end if;

  if p_operation='list' then
    return (select coalesce(jsonb_agg(to_jsonb(items) order by updated_at desc,id),'[]'::jsonb) from (
      select t.id,t.title,t.category,t.revision,t.updated_at,
        (select max(v.version) from rm_private.report_template_versions v where v.workshop_id=office and v.template_id=t.id) as latest_version
      from rm_private.report_templates t where t.workshop_id=office order by t.updated_at desc,t.id
      limit 50 offset greatest(0,least(20000,coalesce((p_data->>'offset')::integer,0)))
    ) items);
  elsif p_operation='sources' then
    return jsonb_build_object('types',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.nome) order by t.nome,t.id),'[]')
      from public.rm_tipos_equipamento t join rm_private.workshop_catalog_ownership o
      on o.object_kind='equipment_type' and o.object_id=t.id and o.workshop_id=office),
      'cells',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.nome) order by c.nome,c.id),'[]')
      from public.rm_celulas c join rm_private.workshop_cell_ownership co on co.cell_id=c.id and co.workshop_id=office),
      'forms',(select coalesce(jsonb_agg(to_jsonb(s) order by s.cell_name,s.form_title,s.form_id),'[]') from rm_private.report_form_sources_v1(office) s));
  elsif p_operation='questions' then
    if not exists (select 1 from rm_private.report_form_sources_v1(office) s
      where s.cell_id=(p_data->>'cellId')::uuid and s.form_id=(p_data->>'formId')::uuid) then
      raise exception 'Formulário indisponível nesta célula.' using errcode='42501';
    end if;
    return (select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'name',coalesce(nullif(q.title,''),q.enunciado),'type',q.tipo)
      order by q.indice,q.id),'[]') from public.rm_questoes q where q.form_id=(p_data->>'formId')::uuid and q.tipo::text<>'subt_tulo');
  end if;

  report_id:=(p_data->>'id')::uuid;
  if report_id is null then raise exception 'Modelo inválido.' using errcode='22023'; end if;
  if p_operation='create' or p_operation='duplicate' then
    fingerprint:=extensions.digest(p_operation||':'||p_data::text,'sha256');
    report_title:=btrim(p_data->>'title');
    select * into template from rm_private.report_templates t where t.id=report_id;
    if found then
      if template.workshop_id=office and template.created_by=actor and template.creation_fingerprint=fingerprint then
        return jsonb_build_object('id',report_id);
      end if;
      raise exception 'Protocolo já utilizado.' using errcode='23505';
    end if;
    if p_operation='duplicate' then
      source_id:=(p_data->>'sourceId')::uuid;
      select * into template from rm_private.report_templates t where t.id=source_id and t.workshop_id=office;
      if not found then raise exception 'Modelo indisponível nesta oficina.' using errcode='PT404'; end if;
      p_data:=p_data || jsonb_build_object('category',template.category,'draft',template.draft);
    end if;
    perform rm_private.report_template_sources_check_v1(office,p_data->'draft');
    insert into rm_private.report_templates(id,workshop_id,title,category,draft,created_by,updated_by,creation_fingerprint)
      values(report_id,office,report_title,p_data->>'category',p_data->'draft',actor,actor,fingerprint) on conflict(id) do nothing;
    if not exists(select 1 from rm_private.report_templates t where t.id=report_id and t.workshop_id=office
        and t.created_by=actor and t.creation_fingerprint=fingerprint) then
      raise exception 'Protocolo já utilizado.' using errcode='23505';
    end if;
    return jsonb_build_object('id',report_id);
  end if;

  select * into template from rm_private.report_templates t where t.id=report_id and t.workshop_id=office for update;
  if not found then raise exception 'Modelo indisponível nesta oficina.' using errcode='PT404'; end if;
  if expires<=clock_timestamp() or local_expiry<=clock_timestamp() then raise exception 'Contexto de oficina expirado.' using errcode='42501'; end if;
  if p_operation='version' then
    select * into versioned from rm_private.report_template_versions v
      where v.workshop_id=office and v.template_id=report_id and v.version=(p_data->>'version')::integer;
    if not found then raise exception 'Versão publicada indisponível.' using errcode='PT404'; end if;
    return versioned.definition;
  elsif p_operation='detail' then
    res:=to_jsonb(template)-'workshop_id'-'created_by'-'updated_by'-'creation_fingerprint';
    return res || jsonb_build_object('versions',(select coalesce(jsonb_agg(jsonb_build_object('version',v.version,'title',v.title,
      'published_at',v.published_at,'draft_revision',v.draft_revision) order by v.version desc),'[]')
      from rm_private.report_template_versions v where v.template_id=report_id and v.workshop_id=office),
      'assignments',(select coalesce(jsonb_agg(jsonb_build_object('type_id',a.equipment_type_id,'name',t.nome,'version',a.version) order by t.nome,t.id),'[]')
      from rm_private.report_template_assignments a join public.rm_tipos_equipamento t on t.id=a.equipment_type_id
      where a.template_id=report_id and a.workshop_id=office));
  elsif p_operation in('save','publish') then
    requested_revision:=(p_data->>'revision')::bigint;
    if requested_revision is distinct from template.revision then raise exception 'Rascunho alterado. Reabra o modelo.' using errcode='PT409'; end if;
    if p_operation='save' then
      perform rm_private.report_template_sources_check_v1(office,p_data->'draft');
      update rm_private.report_templates set draft=p_data->'draft',title=btrim(p_data->>'title'),revision=revision+1,
        updated_at=clock_timestamp(),updated_by=actor where id=report_id returning revision into requested_revision;
      return jsonb_build_object('id',report_id,'revision',requested_revision);
    end if;
    select * into versioned from rm_private.report_template_versions v
      where v.workshop_id=office and v.template_id=report_id and v.draft_revision=requested_revision;
    if found then return jsonb_build_object('id',report_id,'version',versioned.version); end if;
    perform rm_private.report_template_sources_check_v1(office,template.draft);
    if not exists(select 1 from jsonb_array_elements(template.draft->'definition'->'layout'->'schemas') as page(value)
      where jsonb_array_length(page.value)>0) then
      raise exception 'Inclua pelo menos um bloco no modelo.' using errcode='22023';
    end if;
    select coalesce(max(v.version),0)+1 into published from rm_private.report_template_versions v
      where v.workshop_id=office and v.template_id=report_id;
    insert into rm_private.report_template_versions(workshop_id,template_id,version,draft_revision,title,category,definition,published_by)
      values(office,report_id,published,requested_revision,template.title,template.category,template.draft,actor);
    return jsonb_build_object('id',report_id,'version',published);
  end if;

  equipment:=(p_data->>'typeId')::uuid;published:=(p_data->>'version')::integer;
  if rm_private.workshop_catalog_scope_v1('equipment_type',equipment) is distinct from office then
    raise exception 'Tipo de equipamento indisponível nesta oficina.' using errcode='42501';
  end if;
  if p_operation='unassign' then
    delete from rm_private.report_template_assignments a where a.workshop_id=office and a.template_id=report_id
      and a.equipment_type_id=equipment and a.version=published;
  else
    if not exists(select 1 from rm_private.report_template_versions v where v.workshop_id=office and v.template_id=report_id and v.version=published) then
      raise exception 'Versão publicada indisponível.' using errcode='PT404';
    end if;
    insert into rm_private.report_template_assignments(workshop_id,template_id,equipment_type_id,version,assigned_by)
      values(office,report_id,equipment,published,actor)
      on conflict(workshop_id,template_id,equipment_type_id) do update set version=excluded.version,assigned_by=excluded.assigned_by,assigned_at=clock_timestamp()
      where report_template_assignments.version is distinct from excluded.version;
  end if;
  return jsonb_build_object('id',report_id);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range or not_null_violation or check_violation then
  raise exception 'Confira os dados do modelo de relatório.' using errcode='22023';
end;
$$;
revoke all on function public.rm_sso_report_templates_v1(text,jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_report_templates_v1(text,jsonb,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
