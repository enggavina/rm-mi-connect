begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create table rm_private.report_catalog_legacy_followups (
  template_id uuid primary key,
  workshop_id uuid not null,
  equipment_type_id uuid not null,
  source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
  preview_sha256 text not null check(preview_sha256 ~ '^[a-f0-9]{64}$'),
  checked_project_id uuid not null,
  checked_record_id uuid not null,
  technical_actor name not null default session_user,
  recorded_at timestamptz not null default clock_timestamp(),
  unique(workshop_id,template_id),
  unique(workshop_id,template_id,equipment_type_id),
  foreign key(workshop_id,template_id) references rm_private.report_catalog_legacy_publications(workshop_id,template_id),
  foreign key(workshop_id,template_id,equipment_type_id)
    references rm_private.report_catalog_legacy_imports(workshop_id,template_id,equipment_type_id)
);
alter table rm_private.report_catalog_legacy_followups enable row level security;
revoke all on rm_private.report_catalog_legacy_followups from public,anon,authenticated,service_role;
create trigger report_catalog_legacy_followup_immutable before update or delete on rm_private.report_catalog_legacy_followups
  for each row execute function rm_private.workshop_origin_immutable_v1();
create trigger report_catalog_legacy_followup_no_truncate before truncate on rm_private.report_catalog_legacy_followups
  for each statement execute function rm_private.workshop_origin_immutable_v1();

alter table rm_private.report_templates
  add column legacy_followup_id uuid,
  add foreign key(workshop_id,legacy_followup_id) references rm_private.report_catalog_legacy_followups(workshop_id,template_id),
  add check(legacy_followup_id is null or (legacy_followup_id=id and legacy_publication_id=id and revision>=3)),
  drop constraint report_templates_revision_actor_check,
  add constraint report_templates_revision_actor_check check(updated_by is not null or (
    legacy_import_id is not null and (revision=1
      or (revision=2 and coalesce(legacy_draft_review_id,legacy_publication_id) is not null)
      or (revision=3 and legacy_followup_id is not null))
  ));

alter table rm_private.report_template_versions
  add column legacy_followup_id uuid,
  add foreign key(workshop_id,legacy_followup_id) references rm_private.report_catalog_legacy_followups(workshop_id,template_id),
  add check(legacy_followup_id is null or (legacy_followup_id=template_id and legacy_import_id is null
    and legacy_publication_id is null and version=2 and draft_revision=3)),
  drop constraint report_template_versions_publication_actor_check,
  add constraint report_template_versions_publication_actor_check check(
    (published_by is null)=(coalesce(legacy_import_id,legacy_publication_id,legacy_followup_id) is not null)
  );

alter table rm_private.report_template_assignments
  add column legacy_followup_id uuid,
  add foreign key(workshop_id,legacy_followup_id,equipment_type_id)
    references rm_private.report_catalog_legacy_followups(workshop_id,template_id,equipment_type_id),
  add check(legacy_followup_id is null or legacy_followup_id=template_id),
  drop constraint report_template_assignments_check1,
  add constraint report_template_assignments_actor_check check(assigned_by is not null or (legacy_import_id is not null and (
    version=1 or (version=2 and legacy_followup_id is not null)
  )));

-- One owner-reviewed follow-up to the imported model's technical publication.
-- Normal authenticated editing and assignment continue from the new revision.
create function rm_private.report_publish_reviewed_legacy_followup_v1(
  p_office uuid,p_equipment uuid,p_project uuid,p_record uuid,p_previous_hash text,
  p_review_hash text,p_preview_hash text,p_source text
) returns jsonb language plpgsql set search_path='' set lock_timeout='5s' as $$
declare
  source jsonb;
  content jsonb;
  target uuid;
  draft rm_private.report_templates;
  receipt rm_private.report_catalog_legacy_followups;
begin
  if p_office is null or p_equipment is null or p_project is null or p_record is null
    or coalesce(p_previous_hash,'') !~ '^[a-f0-9]{64}$' or coalesce(p_preview_hash,'') !~ '^[a-f0-9]{64}$'
    or p_source is null or octet_length(p_source)>3355444
    or encode(sha256(convert_to(p_source,'UTF8')),'hex') is distinct from p_review_hash then
    raise exception 'Confira a origem e os arquivos da revisão legada.' using errcode='22023';
  end if;
  source:=p_source::jsonb;
  target:=(source->>'id')::uuid;
  content:=source->'draft';
  if target is null or source->'formatVersion' is distinct from '1'::jsonb
    or jsonb_typeof(content) is distinct from 'object' then
    raise exception 'Estrutura de revisão legada inválida.' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(target::text,0));
  select t.* into draft from rm_private.report_templates t
  join rm_private.report_catalog_legacy_imports i on i.workshop_id=t.workshop_id and i.template_id=t.legacy_import_id
  join rm_private.report_catalog_legacy_publications prior on prior.workshop_id=t.workshop_id and prior.template_id=t.legacy_publication_id
  join rm_private.workshop_references w on w.id=t.workshop_id and w.code=source->>'workshop'
  where t.id=target and t.workshop_id=p_office and i.equipment_type_id=p_equipment and prior.source_sha256=p_previous_hash
  for update of t;
  if not found then raise exception 'Publicação técnica anterior indisponível neste escopo.' using errcode='PT404'; end if;

  select r.* into receipt from rm_private.report_catalog_legacy_followups r
  where r.workshop_id=p_office and r.template_id=target;
  if found then
    if receipt.source_sha256<>p_review_hash or receipt.preview_sha256<>p_preview_hash
      or receipt.checked_project_id<>p_project or receipt.checked_record_id<>p_record then
      raise exception 'Já existe outra revisão técnica deste modelo.' using errcode='PT409';
    end if;
    return to_jsonb(receipt)||jsonb_build_object('version',2,'draft_revision',3,'replayed',true);
  end if;
  if draft.revision<>2 or draft.updated_by is not null or content=draft.draft
    or source->>'title' is distinct from draft.title or source->>'category' is distinct from draft.category
    or (select count(*) from rm_private.report_template_versions v where v.workshop_id=p_office and v.template_id=target)<>1
    or not exists(select 1 from rm_private.report_template_versions v where v.workshop_id=p_office and v.template_id=target
      and v.version=1 and v.draft_revision=2 and v.legacy_publication_id=target and v.definition=draft.draft) then
    raise exception 'A revisão deve partir da publicação técnica atual.' using errcode='PT409';
  end if;
  if rm_private.workshop_catalog_scope_v1('equipment_type',p_equipment) is distinct from p_office
    or not rm_private.workshop_read_visible_v1('equipment_type',p_equipment,p_office) then
    raise exception 'Tipo de equipamento indisponível nesta oficina.' using errcode='42501';
  end if;
  perform 1 from rm_private.report_template_assignments a where a.workshop_id=p_office and a.template_id=target
    and a.equipment_type_id=p_equipment and a.version=1 and a.legacy_import_id=target and a.assigned_by is null for update;
  if not found then raise exception 'A atribuição anterior foi alterada.' using errcode='PT409'; end if;

  perform 1 from public.rm_registros_formulario r
  join public.rm_projetos p on p.id=r.projeto_id and p.id=p_project
  join rm_private.workshop_project_ownership own on own.id=p.id and own.workshop_id=p_office
  left join public.rm_equipamentos e on e.projeto_id=p.id and e.id=p.equipamento_id
  join public.rm_celula_tipos_equipamento ce on ce.celula_id=r.celula_id and ce.tipo_equipamento_id=p_equipment
  join public.rm_celula_form_tipos_equipamento cf on cf.celula_tipo_equipamento_id=ce.id and cf.form_id=r.form_id
  where r.id=p_record and r.status='aprovado' and r.preenchido
    and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,p_office)
    and rm_private.report_effective_equipment_type_v1(p.tipo_equipamento_id,e.tipo_equipamento_id,p_office)=p_equipment
    and exists(select 1 from jsonb_array_elements(content->'bindings') b(value)
      where value->>'kind' in('answer','measurements') and value->>'cellId'=r.celula_id::text and value->>'formId'=r.form_id::text)
    and jsonb_array_length(rm_private.report_form_answers_v1(r.id,r.celula_id,r.form_id,content))>0
  for share of r,p,ce,cf;
  if not found then raise exception 'Envio aprovado indisponível para esta revisão.' using errcode='PT404'; end if;
  perform rm_private.report_template_sources_check_v1(p_office,content);
  if not exists(select 1 from jsonb_array_elements(content->'definition'->'layout'->'schemas') page(value)
    where jsonb_array_length(page.value)>0) then
    raise exception 'Inclua pelo menos um bloco no modelo.' using errcode='22023';
  end if;

  insert into rm_private.report_catalog_legacy_followups(workshop_id,template_id,equipment_type_id,
    source_sha256,preview_sha256,checked_project_id,checked_record_id)
    values(p_office,target,p_equipment,p_review_hash,p_preview_hash,p_project,p_record) returning * into receipt;
  update rm_private.report_templates set draft=content,revision=3,legacy_followup_id=target,updated_at=clock_timestamp()
    where id=target and workshop_id=p_office;
  insert into rm_private.report_template_versions(workshop_id,template_id,version,draft_revision,title,category,definition,legacy_followup_id)
    values(p_office,target,2,3,draft.title,draft.category,content,target);
  update rm_private.report_template_assignments set version=2,legacy_followup_id=target,assigned_at=clock_timestamp()
    where workshop_id=p_office and template_id=target and equipment_type_id=p_equipment;
  return to_jsonb(receipt)||jsonb_build_object('version',2,'draft_revision',3,'replayed',false);
end;
$$;
revoke all on function rm_private.report_publish_reviewed_legacy_followup_v1(uuid,uuid,uuid,uuid,text,text,text,text)
  from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
