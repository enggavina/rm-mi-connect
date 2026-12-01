begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_catalog_legacy_draft_amendments (
  workshop_id uuid not null,
  template_id uuid not null,
  revision bigint not null check(revision>2),
  previous_source_sha256 text not null check(previous_source_sha256 ~ '^[a-f0-9]{64}$'),
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$' and source_sha256<>previous_source_sha256),
  preview_sha256 text not null check(preview_sha256 ~ '^[a-f0-9]{64}$'),
  previous_draft jsonb not null check(jsonb_typeof(previous_draft)='object'),
  reviewed_draft jsonb not null check(jsonb_typeof(reviewed_draft)='object' and reviewed_draft<>previous_draft),
  checked_project_id uuid not null,
  checked_record_id uuid not null,
  technical_actor name not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(workshop_id,template_id,revision),
  foreign key(workshop_id,template_id) references rm_private.report_catalog_legacy_draft_reviews(workshop_id,template_id)
);
alter table rm_private.report_catalog_legacy_draft_amendments enable row level security;
revoke all on rm_private.report_catalog_legacy_draft_amendments from public,anon,authenticated,service_role;
create trigger report_catalog_legacy_draft_amendment_immutable before update or delete on rm_private.report_catalog_legacy_draft_amendments
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_catalog_legacy_draft_amendment_no_truncate before truncate on rm_private.report_catalog_legacy_draft_amendments
  for each statement execute function rm_private.workshop_origin_immutable_v1();

alter table rm_private.report_templates
  add column legacy_draft_amendment_revision bigint,
  add foreign key(workshop_id,id,legacy_draft_amendment_revision)
    references rm_private.report_catalog_legacy_draft_amendments(workshop_id,template_id,revision),
  add check(legacy_draft_amendment_revision is null or (legacy_draft_review_id=id and legacy_draft_amendment_revision<=revision)),
  drop constraint report_templates_revision_actor_check,
  add constraint report_templates_revision_actor_check check(updated_by is not null or (
    legacy_import_id is not null and (revision=1
      or (revision=2 and coalesce(legacy_draft_review_id,legacy_publication_id) is not null)
      or (revision=3 and legacy_followup_id is not null)
      or (legacy_draft_amendment_revision is not null and revision=legacy_draft_amendment_revision))
  ));
alter table rm_private.report_template_versions
  drop constraint report_template_versions_check1,
  add constraint report_template_versions_legacy_publication_revision_check check(
    legacy_publication_id is null or
      (legacy_publication_id=template_id and legacy_import_id is null and version=1 and draft_revision>=2)
  );

create function rm_private.report_amend_reviewed_legacy_draft_v1(
  p_office uuid,p_equipment uuid,p_project uuid,p_record uuid,p_revision bigint,
  p_previous_hash text,p_review_hash text,p_preview_hash text,p_source text
) returns jsonb language plpgsql set search_path='' set lock_timeout='5s' as $$
declare
  source jsonb;
  content jsonb;
  target uuid;
  draft rm_private.report_templates;
  receipt rm_private.report_catalog_legacy_draft_amendments;
  previous_hash text;
  previous_content jsonb;
begin
  if p_office is null or p_equipment is null or p_project is null or p_record is null
    or p_revision is null or p_revision not between 2 and 9007199254740990
    or coalesce(p_previous_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_preview_hash,'') !~ '^[a-f0-9]{64}$'
    or p_source is null or octet_length(p_source)>3355444
    or encode(sha256(convert_to(p_source,'UTF8')),'hex') is distinct from p_review_hash then
    raise exception 'Confira a origem e os arquivos da revisão legada.' using errcode='22023';
  end if;
  source:=p_source::jsonb;
  target:=(source->>'id')::uuid;
  content:=source->'draft';
  if target is null or source->'formatVersion' is distinct from '1'::jsonb or jsonb_typeof(content) is distinct from 'object' then
    raise exception 'Estrutura de revisão legada inválida.' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target::text,0));
  select t.* into draft from rm_private.report_templates t
  join rm_private.report_catalog_legacy_imports i on i.workshop_id=t.workshop_id and i.template_id=t.legacy_import_id
  join rm_private.workshop_references w on w.id=t.workshop_id and w.code=source->>'workshop'
  where t.id=target and t.workshop_id=p_office and i.equipment_type_id=p_equipment and t.legacy_draft_review_id=target
  for update of t;
  if not found then raise exception 'Rascunho legado revisado indisponível nesta oficina.' using errcode='PT404'; end if;
  if draft.updated_by is not null or draft.legacy_publication_id is not null
    or source->>'title' is distinct from draft.title or source->>'category' is distinct from draft.category
    or exists(select 1 from rm_private.report_template_versions v where v.workshop_id=p_office and v.template_id=target) then
    raise exception 'O rascunho legado mudou ou já foi publicado.' using errcode='PT409';
  end if;
  select a.* into receipt from rm_private.report_catalog_legacy_draft_amendments a
  where a.workshop_id=p_office and a.template_id=target and a.revision=p_revision+1;
  if found then
    if draft.revision<>receipt.revision or draft.draft is distinct from content or receipt.reviewed_draft is distinct from content
      or receipt.previous_source_sha256<>p_previous_hash or receipt.source_sha256<>p_review_hash or receipt.preview_sha256<>p_preview_hash
      or receipt.checked_project_id<>p_project or receipt.checked_record_id<>p_record then
      raise exception 'Já existe outra revisão técnica para esta versão do rascunho.' using errcode='PT409';
    end if;
    return (to_jsonb(receipt)-array['previous_draft','reviewed_draft'])||jsonb_build_object('replayed',true);
  end if;
  if draft.revision<>p_revision or draft.draft=content then
    raise exception 'A revisão deve partir do rascunho atual.' using errcode='PT409';
  end if;

  if p_revision=2 then
    select r.source_sha256,r.reviewed_draft into strict previous_hash,previous_content
    from rm_private.report_catalog_legacy_draft_reviews r where r.workshop_id=p_office and r.template_id=target;
  else
    select r.source_sha256,r.reviewed_draft into strict previous_hash,previous_content
    from rm_private.report_catalog_legacy_draft_amendments r
    where r.workshop_id=p_office and r.template_id=target and r.revision=p_revision;
  end if;
  if previous_hash is distinct from p_previous_hash or previous_content is distinct from draft.draft then
    raise exception 'A revisão anterior não corresponde à origem revisada.' using errcode='PT409';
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
  if not found then raise exception 'Envio aprovado indisponível no escopo da revisão.' using errcode='PT404'; end if;
  perform rm_private.report_template_sources_check_v1(p_office,content);
  if not exists(select 1 from jsonb_array_elements(content->'definition'->'layout'->'schemas') page(value)
    where jsonb_array_length(page.value)>0) then
    raise exception 'Inclua pelo menos um bloco no modelo.' using errcode='22023';
  end if;

  insert into rm_private.report_catalog_legacy_draft_amendments(workshop_id,template_id,revision,previous_source_sha256,
    source_sha256,preview_sha256,previous_draft,reviewed_draft,checked_project_id,checked_record_id)
    values(p_office,target,p_revision+1,p_previous_hash,p_review_hash,p_preview_hash,draft.draft,content,p_project,p_record)
    returning * into receipt;
  update rm_private.report_templates set draft=content,revision=receipt.revision,legacy_draft_amendment_revision=receipt.revision,
    updated_at=clock_timestamp() where id=target and workshop_id=p_office;
  return (to_jsonb(receipt)-array['previous_draft','reviewed_draft'])||jsonb_build_object('replayed',false);
end;
$$;
revoke all on function rm_private.report_amend_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,bigint,text,text,text,text)
  from public,anon,authenticated,service_role;

do $publication$
declare
  publication text:=pg_get_functiondef('rm_private.report_publish_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)'::regprocedure);
  declaration constant text:='staged rm_private.report_catalog_legacy_draft_reviews;';
  staged_guard constant text:='(draft.revision<>2 or staged.source_sha256<>p_review_hash';
  stage_end constant text:='where r.workshop_id=p_office and r.template_id=draft.legacy_draft_review_id;';
  update_revision constant text:='set draft=content,revision=2,legacy_publication_id=target';
  insert_revision constant text:='values(p_office,target,1,2,draft.title';
  replay_revision constant text:='''draft_revision'',2,''replayed'',true';
  published_revision constant text:='''draft_revision'',2,''replayed'',false';
begin
  if array_length(string_to_array(publication,declaration),1) is distinct from 2
    or array_length(string_to_array(publication,staged_guard),1) is distinct from 2
    or array_length(string_to_array(publication,stage_end),1) is distinct from 2
    or array_length(string_to_array(publication,update_revision),1) is distinct from 2
    or array_length(string_to_array(publication,insert_revision),1) is distinct from 2
    or array_length(string_to_array(publication,replay_revision),1) is distinct from 2
    or array_length(string_to_array(publication,published_revision),1) is distinct from 2 then
    raise exception 'Unexpected reviewed report publication definition';
  end if;
  publication:=replace(publication,declaration,declaration||' amendment rm_private.report_catalog_legacy_draft_amendments;');
  publication:=replace(publication,stage_end,stage_end||$use_amendment$
    if draft.legacy_draft_amendment_revision is not null then
      select a.* into strict amendment from rm_private.report_catalog_legacy_draft_amendments a
      where a.workshop_id=p_office and a.template_id=target and a.revision=draft.legacy_draft_amendment_revision;
      staged.source_sha256:=amendment.source_sha256;
      staged.preview_sha256:=amendment.preview_sha256;
      staged.reviewed_draft:=amendment.reviewed_draft;
      staged.checked_project_id:=amendment.checked_project_id;
      staged.checked_record_id:=amendment.checked_record_id;
    end if;
$use_amendment$);
  publication:=replace(publication,staged_guard,'(draft.revision<>coalesce(draft.legacy_draft_amendment_revision,2) or staged.source_sha256<>p_review_hash');
  publication:=replace(publication,update_revision,'set draft=content,revision=greatest(draft.revision,2),legacy_publication_id=target');
  publication:=replace(publication,insert_revision,'values(p_office,target,1,greatest(draft.revision,2),draft.title');
  publication:=replace(publication,replay_revision,$replay$
    'draft_revision',(select v.draft_revision from rm_private.report_template_versions v
      where v.workshop_id=p_office and v.template_id=target and v.legacy_publication_id=target),'replayed',true$replay$);
  execute replace(publication,published_revision,'''draft_revision'',greatest(draft.revision,2),''replayed'',false');
end
$publication$;

notify pgrst,'reload schema';
commit;
