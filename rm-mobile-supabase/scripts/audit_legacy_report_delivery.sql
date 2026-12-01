-- Consulta de auditoria do catálogo legado da BMA. Execute em uma transação somente leitura.
-- Os metadados de Storage conferem a revisão e os hashes. O download pelo portal tem evidência própria.
with office as (
  select id from rm_private.workshop_references
  where code='BMA' and authority='https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1'
), catalog as materialized (
  select i.template_id,i.workshop_id,i.equipment_type_id,e.nome equipment_type,
    t.title,t.category,t.revision
  from office w
  join rm_private.report_catalog_legacy_imports i on i.workshop_id=w.id
  join rm_private.report_templates t on t.workshop_id=i.workshop_id and t.id=i.template_id
  join public.rm_tipos_equipamento e on e.id=i.equipment_type_id
), assignments as materialized (
  select a.* from catalog c join rm_private.report_template_assignments a
    on a.template_id=c.template_id and a.workshop_id=c.workshop_id and a.equipment_type_id=c.equipment_type_id
), pdfs as materialized (
  select j.id,j.template_id,j.template_version,j.project_id,j.workshop_id,j.revision,j.category,
    j.output_sha256,j.source_digest,j.sources,j.completed_at,
    (coalesce(substring(doc.arquivo_url from '/storage/v1/object/authenticated/rm-documentos/(.*)$')=path.object_name,false)
    and exists (
      select 1 from storage.objects s join storage.buckets b on b.id=s.bucket_id
      where s.bucket_id='rm-documentos' and b.public is false
        and s.name=path.object_name
        and s.archived_at is null and not s.is_delete_marker
        and s.metadata->>'mimetype'='application/pdf'
        and s.metadata->>'size'=j.output_bytes::text and s.user_metadata->>'sha256'=j.output_sha256
    )) as private_object_matches,
    doc.documentos_origem_ids
  from office w join rm_private.project_report_jobs j on j.workshop_id=w.id and j.status='succeeded'
  join rm_private.workshop_project_ownership o on o.id=j.project_id and o.workshop_id=j.workshop_id
  cross join lateral (select rm_private.project_report_job_path_v1(j.project_id,j.id) object_name) path
  left join public.rm_documentos doc on doc.id=j.id and doc.projeto_id=j.project_id
), report_evidence as materialized (
  select p.id,p.template_id,p.template_version,p.project_id,p.revision,p.output_sha256,p.source_digest,
    p.private_object_matches,coalesce(p.template_version=a.version,false) as current_assignment,
    effective.equipment_type_id=c.equipment_type_id as order_type_matches,
    (acceptance.report_id is not null) as matching_technical_acceptance,
    array(select distinct (item->>'id')::uuid
      from jsonb_each(p.sources) as field(name,refs)
      cross join lateral jsonb_array_elements(case when jsonb_typeof(field.refs)='array' then field.refs else '[]' end) as item
      where item->>'kind'='form' order by 1) form_occurrences,
    array(select d.id
      from pdfs d
      where d.category='dossie' and d.project_id=p.project_id and d.workshop_id=p.workshop_id
        and d.private_object_matches and p.id=any(d.documentos_origem_ids)
        and d.sources->'items' @> jsonb_build_array(jsonb_build_object('id',p.id,'source','report',
          'sha256',p.output_sha256,'mime','application/pdf'))
      order by d.completed_at,d.id) matching_private_dossiers
  from pdfs p join catalog c on c.template_id=p.template_id and c.workshop_id=p.workshop_id
  left join assignments a on a.template_id=c.template_id and a.workshop_id=c.workshop_id
  join public.rm_projetos os on os.id=p.project_id
  left join public.rm_equipamentos e on e.projeto_id=os.id and e.id=os.equipamento_id
  cross join lateral (select rm_private.report_effective_equipment_type_v1(
    os.tipo_equipamento_id,e.tipo_equipamento_id,c.workshop_id) equipment_type_id) effective
  left join rm_private.project_report_acceptances acceptance on acceptance.report_id=p.id
    and acceptance.pdf_sha256=p.output_sha256 and acceptance.source_digest=p.source_digest
    and acceptance.accepted_at>=p.completed_at
), per_model as (
  select c.template_id,c.title,c.category,c.equipment_type,c.revision draft_revision,a.version assigned_version,
    (select coalesce(array_agg(v.version order by v.version),'{}') from rm_private.report_template_versions v
      where v.template_id=c.template_id and v.workshop_id=c.workshop_id) as published_versions,
    (select count(*) from rm_private.report_template_assignments other
      where other.template_id=c.template_id and other.workshop_id=c.workshop_id
        and other.equipment_type_id<>c.equipment_type_id) as additional_equipment_assignments,
    coalesce((select jsonb_agg(to_jsonb(r)-'template_id' order by r.revision,r.id) from report_evidence r
      where r.template_id=c.template_id),'[]') as issues
  from catalog c left join assignments a on a.template_id=c.template_id and a.workshop_id=c.workshop_id
)
select jsonb_build_object(
  'read_only',current_setting('transaction_read_only')='on',
  'workshops_in_scope',(select count(*) from office),
  'models',coalesce((select jsonb_agg(to_jsonb(m) order by m.title) from per_model m),'[]'),
  'totals',jsonb_build_object(
    'layouts',(select count(*) from per_model),
    'published',(select count(*) from per_model where cardinality(published_versions)>0),
    'assigned_to_expected_type',(select count(*) from per_model where assigned_version is not null),
    'models_with_official_issue',(select count(distinct template_id) from report_evidence),
    'models_with_private_pdf',(select count(distinct template_id) from report_evidence where private_object_matches),
    'models_with_actual_acceptance',(select count(distinct template_id) from report_evidence where matching_technical_acceptance),
    'models_in_verified_dossiers',(select count(distinct template_id) from report_evidence
      where private_object_matches and cardinality(matching_private_dossiers)>0),
    'models_with_current_assigned_revision_in_dossier_and_accepted',(select count(distinct template_id) from report_evidence
      where current_assignment and order_type_matches and private_object_matches and matching_technical_acceptance
        and cardinality(matching_private_dossiers)>0),
    'previous_revisions_missing_private_object',(select count(*) from report_evidence previous
      where not previous.private_object_matches and exists(select 1 from report_evidence later
        where later.template_id=previous.template_id and later.project_id=previous.project_id and later.revision>previous.revision))
  )
) as proof;
