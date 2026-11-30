begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_legacy_photo_order (
  workshop_id uuid not null,
  template_id uuid not null,
  template_version integer not null,
  project_id uuid not null,
  photo_ids uuid[] not null check(cardinality(photo_ids) between 1 and 500),
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
  technical_actor name not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id,template_version,project_id),
  foreign key(workshop_id,template_id,template_version)
    references rm_private.report_template_versions(workshop_id,template_id,version)
);
alter table rm_private.report_legacy_photo_order enable row level security;
revoke all on rm_private.report_legacy_photo_order from public,anon,authenticated,service_role;
create trigger report_legacy_photo_order_immutable before update or delete on rm_private.report_legacy_photo_order
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_legacy_photo_order_no_truncate before truncate on rm_private.report_legacy_photo_order
  for each statement execute function rm_private.workshop_origin_immutable_v1();

create function rm_private.report_import_bma_annex_order_v1(p_source text)
returns integer language plpgsql set search_path='' set lock_timeout='5s' as $$
declare
  source_sha constant text:='27310b87e5d2e4eb54e6017c5875907271eac26003a23e8b7d3702eb033204e8';
  target_model constant uuid:='4804ee68-8d61-5f2e-8fd9-9c6c926fafd7';
  data jsonb;
  target_office uuid;
  target_project uuid;
  chosen uuid[];
  found_count integer;
  distinct_count integer;
  saved rm_private.report_legacy_photo_order;
begin
  if p_source is null or octet_length(p_source)>8000
    or encode(sha256(convert_to(p_source,'UTF8')),'hex')<>source_sha then
    raise exception 'Manifesto de sequência diferente da versão conferida.' using errcode='22023';
  end if;
  data:=p_source::jsonb;
  select w.id,p.id into strict target_office,target_project
  from rm_private.workshop_references w join rm_private.workshop_project_ownership own on own.workshop_id=w.id
  join public.rm_projetos p on p.id=own.id
  join rm_private.report_catalog_legacy_imports i on i.workshop_id=w.id and i.template_id=target_model
      and i.equipment_type_id=p.tipo_equipamento_id
  where w.code='BMA' and w.authority='https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1' and p.numero='2026-06-17019'
  for share of w,own,p;
  perform pg_advisory_xact_lock(hashtextextended(target_model::text||':'||target_project::text,0));
  select a.* into saved from rm_private.report_legacy_photo_order a
    where (a.workshop_id,a.template_id,a.template_version,a.project_id)=(target_office,target_model,1,target_project);
  if found then
    if saved.source_sha256<>source_sha then raise exception 'Já existe outro manifesto para esta revisão.' using errcode='23505'; end if;
    return cardinality(saved.photo_ids);
  end if;

  select array_agg(f.id order by desired.position),count(*),count(distinct f.id) into chosen,found_count,distinct_count
  from jsonb_array_elements(data->'photos') with ordinality desired(item,position)
  join public.rm_fotos f on f.projeto_id=target_project and f.bubble_id=desired.item->>'id'
    and f.selecao_relatorio is true and not f.lixeira
  join rm_private.workshop_archive_files archive on archive.workshop_id=target_office
    and archive.reference_sha256=encode(sha256(convert_to(f.foto_url,'UTF8')),'hex')
    and archive.content_sha256=desired.item->>'sha256'
  join storage.objects file on file.id=archive.object_id and file.name=archive.object_path and file.bucket_id='rm-documentos'
    and file.archived_at is null and not file.is_delete_marker and file.user_metadata->>'sha256'=archive.content_sha256;
  if found_count<>19 or distinct_count<>19 or (select count(*) from public.rm_fotos f
      where f.projeto_id=target_project and f.selecao_relatorio is true and not f.lixeira)<>19 then
    raise exception 'A seleção de fotos da OS mudou. Confira o anexo legado.' using errcode='PT409';
  end if;
  insert into rm_private.report_legacy_photo_order(workshop_id,template_id,template_version,project_id,photo_ids,source_sha256)
    values(target_office,target_model,1,target_project,chosen,source_sha);
  return found_count;
exception when no_data_found or too_many_rows then
  raise exception 'OS piloto ou modelo indisponível na BMA.' using errcode='PT404';
end;
$$;
revoke all on function rm_private.report_import_bma_annex_order_v1(text) from public,anon,authenticated,service_role;

do $sources$
declare
  current_definition text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  next_definition text;
  flag text:='  if requested_photos then';
  declaration text:='requested_forms boolean;requested_photos boolean;records jsonb;photos jsonb;';
  aggregation text:='order by rows.numero,rows.id)';
  selection text:='where consistent_cell order by numero,id limit 501';
begin
  if strpos(current_definition,declaration)=0 or strpos(current_definition,flag)=0
    or strpos(current_definition,aggregation)=0 or strpos(current_definition,selection)=0
    or strpos(current_definition,'report_legacy_photo_order')<>0 then
    raise exception 'Definição inesperada das fontes do relatório';
  end if;
  next_definition:=replace(current_definition,declaration,declaration||'legacy_photo_order uuid[];');
  next_definition:=replace(next_definition,flag,flag||
    E'\n    select o.photo_ids into legacy_photo_order from rm_private.report_legacy_photo_order o\n'||
    '    where o.workshop_id=office and o.project_id=p_project and o.template_id=p_template and o.template_version=(chosen->>''version'')::int;');
  next_definition:=replace(next_definition,aggregation,'order by array_position(legacy_photo_order,rows.id) nulls last,rows.numero,rows.id)');
  next_definition:=replace(next_definition,selection,
    'where consistent_cell order by array_position(legacy_photo_order,id) nulls last,numero,id limit 501');
  execute next_definition;
end;
$sources$;

notify pgrst,'reload schema';
commit;
