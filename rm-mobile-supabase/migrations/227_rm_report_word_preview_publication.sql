begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $word_portal$
declare
  sources text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  catalogue text:=pg_get_functiondef('public.rm_sso_report_word_catalog_v1(text,jsonb,text,jsonb,boolean,boolean)'::regprocedure);
  choose_model constant text:=$source$
  select v.definition,jsonb_build_object('id',v.template_id,'title',v.title,'version',v.version,'category',v.category) into blueprint,chosen
    from rm_private.report_template_assignments a join rm_private.report_template_versions v
      on v.workshop_id=a.workshop_id and v.template_id=a.template_id and v.version=a.version
    where a.workshop_id=office and a.equipment_type_id=equipment_type and a.template_id=p_template;
$source$;
  previous_assignment constant text:=$assignment$
  if (select count(*) from (
    select a.equipment_type_id from rm_private.report_template_assignments a
     where a.workshop_id=office and a.template_id=ident and a.version=draft.source_version
       and a.equipment_type_id=any(types) for share
  ) allowed)<>cardinality(types) then
    raise exception 'A versão das fontes precisa estar atribuída aos tipos selecionados.' using errcode='PT409';
  end if;
$assignment$;
  word_insert constant text:='  insert into rm_private.report_word_versions(workshop_id,template_id,source_version,version,draft_revision,spec,equipment_types,published_by)';
begin
  if array_length(string_to_array(sources,choose_model),1) is distinct from 2
    or array_length(string_to_array(catalogue,previous_assignment),1) is distinct from 2
    or array_length(string_to_array(catalogue,word_insert),1) is distinct from 2 then
    raise exception 'Definição inesperada do catálogo ou da conferência de fontes Word.';
  end if;

  execute replace(sources,choose_model,$draft_choice$
  if p_context ? 'reportWordDraft' then
    if not exists(select 1 from rm_private.report_web_actor_v1(p_session_hash,p_context) a
      join public.rm_users u on u.id=a.actor_id and u.perfil='administrador') then
      raise exception 'Sem permissão para conferir este rascunho.' using errcode='42501';
    end if;
    if not exists(select 1 from jsonb_array_elements_text(p_context->'reportWordDraft'->'types') t(id)
      where t.id=equipment_type::text and rm_private.workshop_catalog_scope_v1('equipment_type',equipment_type)=office) then
      raise exception 'Escolha uma OS de um dos tipos de equipamento selecionados.' using errcode='PT404';
    end if;
    select v.definition,jsonb_build_object('id',v.template_id,'title',v.title,'version',v.version,'category',v.category) into blueprint,chosen
    from rm_private.report_word_drafts d join rm_private.report_template_versions v
      on v.workshop_id=d.workshop_id and v.template_id=d.template_id and v.version=d.source_version
    where d.workshop_id=office and d.template_id=p_template and d.revision=(p_context->'reportWordDraft'->>'revision')::int
      and d.source_version=(p_context->'reportWordDraft'->>'version')::int;
  else
$draft_choice$||choose_model||E'  end if;\n');

  catalogue:=replace(catalogue,previous_assignment,$new_assignment$
  if p_data->'assign_after_preview'='true'::jsonb then
    if exists(select 1 from unnest(types) t(id)
      where rm_private.workshop_catalog_scope_v1('equipment_type',t.id) is distinct from office) then
      raise exception 'Tipo de equipamento indisponível nesta oficina.' using errcode='42501';
    end if;
  else
$new_assignment$||previous_assignment||E'  end if;\n');
  execute replace(catalogue,word_insert,$assign_at_publish$
  if p_data->'assign_after_preview'='true'::jsonb then
    insert into rm_private.report_template_assignments(workshop_id,template_id,equipment_type_id,version,assigned_by)
    select office,ident,t.id,draft.source_version,actor from unnest(types) t(id)
    on conflict(workshop_id,template_id,equipment_type_id) do update
      set version=excluded.version,assigned_by=excluded.assigned_by,assigned_at=clock_timestamp()
      where report_template_assignments.version is distinct from excluded.version;
  end if;
$assign_at_publish$||word_insert);
end
$word_portal$;

notify pgrst,'reload schema';
commit;
