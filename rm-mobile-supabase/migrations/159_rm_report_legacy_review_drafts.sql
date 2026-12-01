begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_catalog_legacy_draft_reviews (
  template_id uuid primary key,
  workshop_id uuid not null,
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
  preview_sha256 text not null check(preview_sha256 ~ '^[a-f0-9]{64}$'),
  previous_draft jsonb not null check(jsonb_typeof(previous_draft)='object'),
  reviewed_draft jsonb not null check(jsonb_typeof(reviewed_draft)='object' and reviewed_draft<>previous_draft),
  checked_project_id uuid not null,
  checked_record_id uuid not null,
  technical_actor name not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  unique(workshop_id,template_id),
  foreign key(workshop_id,template_id) references rm_private.report_catalog_legacy_imports(workshop_id,template_id)
);
alter table rm_private.report_catalog_legacy_draft_reviews enable row level security;
revoke all on rm_private.report_catalog_legacy_draft_reviews from public,anon,authenticated,service_role;
create trigger report_catalog_legacy_draft_review_immutable before update or delete on rm_private.report_catalog_legacy_draft_reviews
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_catalog_legacy_draft_review_no_truncate before truncate on rm_private.report_catalog_legacy_draft_reviews
  for each statement execute function rm_private.workshop_origin_immutable_v1();

alter table rm_private.report_templates
  add column legacy_draft_review_id uuid,
  add foreign key(workshop_id,legacy_draft_review_id) references rm_private.report_catalog_legacy_draft_reviews(workshop_id,template_id),
  add check(legacy_draft_review_id is null or (legacy_draft_review_id=id and legacy_import_id is not null and revision>=2)),
  drop constraint report_templates_revision_actor_check,
  add constraint report_templates_revision_actor_check check(updated_by is not null or (
    legacy_import_id is not null and (revision=1 or (revision=2 and coalesce(legacy_draft_review_id,legacy_publication_id) is not null))
  ));

-- Persist the technical revision in the existing editor. Publication and assignment remain separate catalog operations.
create function rm_private.report_stage_reviewed_legacy_draft_v1(
  p_office uuid,p_equipment uuid,p_project uuid,p_record uuid,p_import_hash text,
  p_review_hash text,p_preview_hash text,p_source text
) returns jsonb language plpgsql set search_path='' set lock_timeout='5s' as $$
declare
  source jsonb;
  content jsonb;
  target uuid;
  draft rm_private.report_templates;
  receipt rm_private.report_catalog_legacy_draft_reviews;
begin
  if p_office is null or p_equipment is null or p_project is null or p_record is null
    or p_import_hash is null or p_import_hash !~ '^[a-f0-9]{64}$'
    or p_preview_hash is null or p_preview_hash !~ '^[a-f0-9]{64}$'
    or p_source is null or octet_length(p_source)>3355444
    or encode(sha256(convert_to(p_source,'UTF8')),'hex') is distinct from p_review_hash then
    raise exception 'Confira a origem e os arquivos da revisão legada.' using errcode='22023';
  end if;
  source:=p_source::jsonb;
  target:=(source->>'id')::uuid;
  content:=source->'draft';
  if target is null or jsonb_typeof(source) is distinct from 'object'
    or source->'formatVersion' is distinct from '1'::jsonb or jsonb_typeof(content) is distinct from 'object' then
    raise exception 'Estrutura de revisão legada inválida.' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target::text,0));
  select t.* into draft from rm_private.report_templates t
  join rm_private.report_catalog_legacy_imports i on i.workshop_id=t.workshop_id and i.template_id=t.legacy_import_id
  join rm_private.workshop_references w on w.id=i.workshop_id and w.code=source->>'workshop'
  where t.id=target and t.workshop_id=p_office and i.equipment_type_id=p_equipment and i.source_sha256=p_import_hash
  for update of t;
  if not found then raise exception 'Importação legada indisponível neste escopo.' using errcode='PT404'; end if;
  if draft.updated_by is not null or draft.legacy_publication_id is not null
    or source->>'title' is distinct from draft.title or source->>'category' is distinct from draft.category
    or exists(select 1 from rm_private.report_template_versions v where v.workshop_id=p_office and v.template_id=target)
    or exists(select 1 from rm_private.report_template_assignments a where a.workshop_id=p_office and a.template_id=target) then
    raise exception 'O rascunho legado mudou ou já foi publicado.' using errcode='PT409';
  end if;
  select r.* into receipt from rm_private.report_catalog_legacy_draft_reviews r
  where r.workshop_id=p_office and r.template_id=target;
  if found then
    if draft.revision<>2 or draft.legacy_draft_review_id is distinct from target or draft.draft is distinct from content
      or receipt.reviewed_draft is distinct from content or receipt.source_sha256<>p_review_hash
      or receipt.preview_sha256<>p_preview_hash or receipt.checked_project_id<>p_project or receipt.checked_record_id<>p_record then
      raise exception 'Já existe outra revisão técnica deste rascunho.' using errcode='PT409';
    end if;
    return (to_jsonb(receipt)-array['previous_draft','reviewed_draft'])||jsonb_build_object('draft_revision',2,'replayed',true);
  end if;
  if draft.revision<>1 or content=draft.draft then
    raise exception 'A revisão deve partir do rascunho importado.' using errcode='PT409';
  end if;
  if rm_private.workshop_catalog_scope_v1('equipment_type',p_equipment) is distinct from p_office
    or not rm_private.workshop_read_visible_v1('equipment_type',p_equipment,p_office) then
    raise exception 'Tipo de equipamento indisponível nesta oficina.' using errcode='42501';
  end if;

  perform 1 from public.rm_registros_formulario r
  join public.rm_projetos p on p.id=r.projeto_id and p.id=p_project
  join rm_private.workshop_project_ownership own on own.id=p.id and own.workshop_id=p_office
  left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id
  where r.id=p_record and r.status='aprovado' and r.preenchido
    and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,p_office)
    and rm_private.report_effective_equipment_type_v1(p.tipo_equipamento_id,e.tipo_equipamento_id,p_office)=p_equipment
    and exists(select 1 from jsonb_array_elements(content->'bindings') b(value)
      where value->>'kind' in('answer','measurements') and value->>'cellId'=r.celula_id::text and value->>'formId'=r.form_id::text)
    and jsonb_array_length(rm_private.report_form_answers_v1(r.id,r.celula_id,r.form_id,content))>0
  for share of r,p;
  if not found then raise exception 'Envio aprovado indisponível para a revisão legada.' using errcode='PT404'; end if;
  perform rm_private.report_template_sources_check_v1(p_office,content);
  if not exists(select 1 from jsonb_array_elements(content->'definition'->'layout'->'schemas') page(value)
    where jsonb_array_length(page.value)>0) then
    raise exception 'Inclua pelo menos um bloco no modelo.' using errcode='22023';
  end if;

  insert into rm_private.report_catalog_legacy_draft_reviews(workshop_id,template_id,source_sha256,preview_sha256,
    previous_draft,reviewed_draft,checked_project_id,checked_record_id)
    values(p_office,target,p_review_hash,p_preview_hash,draft.draft,content,p_project,p_record) returning * into receipt;
  update rm_private.report_templates set draft=content,revision=2,legacy_draft_review_id=target,updated_at=clock_timestamp()
    where id=target and workshop_id=p_office;
  return (to_jsonb(receipt)-array['previous_draft','reviewed_draft'])||jsonb_build_object('draft_revision',2,'replayed',false);
end;
$$;
revoke all on function rm_private.report_stage_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)
  from public,anon,authenticated,service_role;

do $reuse_publication$
declare
  publication text:=pg_get_functiondef('rm_private.report_publish_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)'::regprocedure);
  declaration text:='  receipt rm_private.report_catalog_legacy_publications;';
  draft_guard text:='  if draft.revision<>1 or draft.updated_by is not null or content=draft.draft';
  receipt_input text:='p_preview_hash,draft.draft,p_project,p_record)';
begin
  if strpos(publication,declaration)=0 or strpos(publication,draft_guard)=0 or strpos(publication,receipt_input)=0 then
    raise exception 'Definição inesperada da publicação legada';
  end if;
  publication:=replace(publication,declaration,declaration||E'\n  staged rm_private.report_catalog_legacy_draft_reviews;');
  publication:=replace(publication,draft_guard,$check$
  if draft.legacy_draft_review_id is not null then
    select r.* into strict staged from rm_private.report_catalog_legacy_draft_reviews r
    where r.workshop_id=p_office and r.template_id=draft.legacy_draft_review_id;
  end if;
  if draft.updated_by is not null
    or (staged.template_id is null and (draft.revision<>1 or content=draft.draft))
    or (staged.template_id is not null and (draft.revision<>2 or staged.source_sha256<>p_review_hash
      or content is distinct from staged.reviewed_draft or draft.draft is distinct from staged.reviewed_draft))$check$);
  execute replace(publication,receipt_input,'p_preview_hash,coalesce(staged.previous_draft,draft.draft),p_project,p_record)');
end;
$reuse_publication$;

notify pgrst,'reload schema';
commit;
