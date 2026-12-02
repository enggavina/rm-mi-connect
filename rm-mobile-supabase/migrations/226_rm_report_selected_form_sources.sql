begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_sso_project_report_selected_sources_v1(
  p_session_hash text, p_context jsonb, p_project uuid, p_template uuid,
  p_forms boolean, p_photos boolean, p_records uuid[]
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;
  deadline timestamptz;
  payload jsonb;
  replacements jsonb;
  records jsonb;
  matched integer;
  groups integer;
begin
  if p_project is null or p_template is null or cardinality(p_records) is null
    or cardinality(p_records) not between 1 and 120 or array_position(p_records,null::uuid) is not null then
    raise exception 'Seleção de formulários inválida.' using errcode='22023';
  end if;
  if p_forms is distinct from true then
    raise exception 'Sem acesso aos formulários desta OS.' using errcode='42501';
  end if;

  select a.workshop_id,a.valid_until into office,deadline
  from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  payload:=public.rm_sso_project_report_submitted_v1(p_session_hash,p_context,p_project,p_template,p_forms,p_photos,null,false);

  with selected as materialized (
    select r.id,r.celula_id,r.form_id,r.status,r.updated_at,r.data_revisao,r.user_revisao_id
    from public.rm_registros_formulario r
    where r.id=any(p_records) and r.projeto_id=p_project and r.preenchido is true
      and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
      and exists(select 1 from jsonb_array_elements(payload->'records') source(row)
        where source.row->>'cell_id'=r.celula_id::text and source.row->>'form_id'=r.form_id::text)
    for share of r
  )
  select count(*),count(distinct (s.celula_id,s.form_id)),
    jsonb_object_agg(s.celula_id::text||'/'||s.form_id::text,
      jsonb_build_object(
        'submitted',jsonb_build_object('id',s.id,'status',s.status,'updated_at',s.updated_at,'reviewed_at',s.data_revisao)
          ||rm_private.report_form_reviewer_source_v1(s.user_revisao_id,payload->'blueprint',s.celula_id,s.form_id),
        'answers',rm_private.report_form_answers_v1(s.id,s.celula_id,s.form_id,payload->'blueprint'),
        'legacy',null
      ))
  into matched,groups,replacements from selected s;
  if matched<>cardinality(p_records) then
    raise exception 'Um envio preenchido está indisponível para este modelo e OS.' using errcode='PT404';
  end if;
  if groups<>matched then
    raise exception 'Escolha um envio por célula e versão de formulário.' using errcode='22023';
  end if;

  select coalesce(jsonb_agg(source.row||coalesce(replacements->((source.row->>'cell_id')||'/'||(source.row->>'form_id')),
    '{}'::jsonb) order by source.position),'[]'::jsonb)
  into records from jsonb_array_elements(payload->'records') with ordinality source(row,position);
  if deadline<=clock_timestamp() then
    raise exception 'Contexto de oficina expirado.' using errcode='42501';
  end if;
  return jsonb_set(payload,'{records}',records);
end;
$$;

revoke all on function public.rm_sso_project_report_selected_sources_v1(text,jsonb,uuid,uuid,boolean,boolean,uuid[])
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_selected_sources_v1(text,jsonb,uuid,uuid,boolean,boolean,uuid[])
  to service_role;

notify pgrst,'reload schema';
commit;
