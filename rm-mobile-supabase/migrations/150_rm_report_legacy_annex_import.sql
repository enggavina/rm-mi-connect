begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_catalog_legacy_imports (
  template_id uuid primary key,
  workshop_id uuid not null references rm_private.workshop_references(id),
  equipment_type_id uuid not null,
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
  technical_actor name not null,
  recorded_at timestamptz not null default clock_timestamp(),
  unique(workshop_id,template_id),
  unique(workshop_id,template_id,equipment_type_id)
);
alter table rm_private.report_catalog_legacy_imports enable row level security;
revoke all on rm_private.report_catalog_legacy_imports from public,anon,authenticated,service_role;
create trigger report_catalog_legacy_import_immutable before update or delete on rm_private.report_catalog_legacy_imports
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_catalog_legacy_import_no_truncate before truncate on rm_private.report_catalog_legacy_imports
  for each statement execute function rm_private.workshop_origin_immutable_v1();

alter table rm_private.report_templates
  add column legacy_import_id uuid,
  alter column created_by drop not null,
  alter column updated_by drop not null,
  add foreign key(workshop_id,legacy_import_id) references rm_private.report_catalog_legacy_imports(workshop_id,template_id),
  add check(legacy_import_id is null or legacy_import_id=id),
  add check((created_by is null)=(legacy_import_id is not null)),
  add check(updated_by is not null or (legacy_import_id is not null and revision=1));
alter table rm_private.report_template_versions
  add column legacy_import_id uuid,
  alter column published_by drop not null,
  add foreign key(workshop_id,legacy_import_id) references rm_private.report_catalog_legacy_imports(workshop_id,template_id),
  add check(legacy_import_id is null or (legacy_import_id=template_id and version=1 and draft_revision=1)),
  add check((published_by is null)=(legacy_import_id is not null));
alter table rm_private.report_template_assignments
  add column legacy_import_id uuid,
  alter column assigned_by drop not null,
  add foreign key(workshop_id,legacy_import_id,equipment_type_id)
    references rm_private.report_catalog_legacy_imports(workshop_id,template_id,equipment_type_id),
  add check(legacy_import_id is null or legacy_import_id=template_id),
  add check(assigned_by is not null or (legacy_import_id is not null and version=1));

-- This owner operation is pinned to one reviewed payload and the actual type of the BMA pilot OS.
create function rm_private.report_import_bma_photo_annex_v1(p_source text)
returns jsonb language plpgsql set search_path='' set lock_timeout='5s' as $$
declare
  target_id constant uuid:='4804ee68-8d61-5f2e-8fd9-9c6c926fafd7';
  expected_hash constant text:='da5a9babf0a0f4ab1166a7955ea4545829e82231d3df756efa25fa0e21a15d8c';
  target_title constant text:='Anexo fotográfico AC-BT Ex-D WEG';
  office_id uuid;
  type_id uuid;
  source jsonb;
  receipt rm_private.report_catalog_legacy_imports;
begin
  if p_source is null or octet_length(p_source)>20000
    or encode(sha256(convert_to(p_source,'UTF8')),'hex')<>expected_hash then
    raise exception 'Arquivo de importação diferente da versão conferida.' using errcode='22023';
  end if;
  source:=p_source::jsonb;
  if source->>'id' is distinct from target_id::text or source->>'title' is distinct from target_title
    or source->>'workshop' is distinct from 'BMA' or source->>'category' is distinct from 'fotos'
    or source->'formatVersion' is distinct from '1'::jsonb then
    raise exception 'Destino de importação inválido.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_id::text,0));
  select i.* into receipt from rm_private.report_catalog_legacy_imports i where i.template_id=target_id;
  if found then
    if receipt.source_sha256<>expected_hash then raise exception 'Já existe outro protocolo de importação.' using errcode='23505'; end if;
    return to_jsonb(receipt)||jsonb_build_object('replayed',true);
  end if;

  select w.id,t.id into strict office_id,type_id
  from rm_private.workshop_references w join rm_private.workshop_project_ownership own on own.workshop_id=w.id
  join public.rm_projetos p on p.id=own.id
  join public.rm_tipos_equipamento t on t.id=p.tipo_equipamento_id
  where w.code='BMA' and w.authority='https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1'
    and p.numero='2026-06-17019' and t.nome='MOTOR -  AC-BT - EX-D WEG'
  for share of w,own,p,t;
  if rm_private.workshop_catalog_scope_v1('equipment_type',type_id) is distinct from office_id then
    raise exception 'Tipo de equipamento indisponível na oficina da OS piloto.' using errcode='42501';
  end if;
  lock table rm_private.report_templates in share row exclusive mode;
  if exists(select 1 from rm_private.report_templates t where t.id=target_id
      or (t.workshop_id=office_id and lower(btrim(t.title))=lower(target_title))) then
    raise exception 'Já existe um modelo equivalente. Confira o catálogo da BMA.' using errcode='23505';
  end if;
  perform rm_private.report_template_sources_check_v1(office_id,source->'draft');
  insert into rm_private.report_catalog_legacy_imports(template_id,workshop_id,equipment_type_id,source_sha256,technical_actor)
    values(target_id,office_id,type_id,expected_hash,session_user) returning * into receipt;
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,legacy_import_id,creation_fingerprint)
    values(target_id,office_id,target_title,'fotos',source->'draft',target_id,decode(expected_hash,'hex'));
  insert into rm_private.report_template_versions(workshop_id,template_id,version,draft_revision,title,category,definition,legacy_import_id)
    values(office_id,target_id,1,1,target_title,'fotos',source->'draft',target_id);
  insert into rm_private.report_template_assignments(workshop_id,template_id,equipment_type_id,version,legacy_import_id)
    values(office_id,target_id,type_id,1,target_id);
  return to_jsonb(receipt)||jsonb_build_object('replayed',false);
exception when no_data_found or too_many_rows then
  raise exception 'OS piloto ou tipo de equipamento ambíguos ou indisponíveis na BMA.' using errcode='PT404';
end;
$$;

revoke all on function rm_private.report_import_bma_photo_annex_v1(text) from public,anon,authenticated,service_role;
commit;
