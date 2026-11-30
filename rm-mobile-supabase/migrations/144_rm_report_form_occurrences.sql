begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_sso_project_report_occurrence_v1(
  p_session_hash text,p_context jsonb,p_project uuid,p_record uuid,
  p_template uuid,p_forms boolean,p_photos boolean
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;
  deadline timestamptz;
  selected public.rm_registros_formulario;
  payload jsonb;
  models jsonb;
  submission jsonb;
  answers jsonb;
  sources jsonb;
  source_index integer;
begin
  select actor.workshop_id,actor.valid_until into office,deadline
  from rm_private.report_web_actor_v1(p_session_hash,p_context) actor;

  if p_project is null or p_record is null or p_forms is null or p_photos is null then
    raise exception 'Consulta de ocorrência inválida.' using errcode='22023';
  end if;
  if not p_forms then
    raise exception 'Sem permissão para consultar as fontes do formulário.' using errcode='42501';
  end if;

  select r.* into selected
  from public.rm_registros_formulario r
  join rm_private.workshop_project_ownership owner on owner.id=r.projeto_id and owner.workshop_id=office
  where r.id=p_record and r.projeto_id=p_project and r.preenchido and r.status='aprovado'
    and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
  for share of r;
  if not found then
    raise exception 'Ocorrência aprovada indisponível para esta OS.' using errcode='PT404';
  end if;

  payload:=public.rm_sso_project_report_sources_v1(p_session_hash,p_context,p_project,p_template,p_forms,p_photos);

  if p_template is null then
    select coalesce(jsonb_agg(candidate.model order by candidate.position),'[]'::jsonb) into models
    from jsonb_array_elements(payload->'models') with ordinality candidate(model,position)
    join rm_private.report_template_versions version on version.workshop_id=office
      and version.template_id=(candidate.model->>'id')::uuid and version.version=(candidate.model->>'version')::int
    where exists (
      select 1 from jsonb_array_elements(version.definition->'bindings') binding(value)
      where binding.value->>'kind' in('answer','measurements')
        and binding.value->>'cellId'=selected.celula_id::text and binding.value->>'formId'=selected.form_id::text
    );
    if deadline<=clock_timestamp() then
      raise exception 'Contexto de oficina expirado.' using errcode='42501';
    end if;
    return jsonb_set(payload,'{models}',models);
  end if;

  select (item.position-1)::int into source_index
  from jsonb_array_elements(payload->'records') with ordinality item(source,position)
  where item.source->>'cell_id'=selected.celula_id::text and item.source->>'form_id'=selected.form_id::text;
  if source_index is null then
    raise exception 'O modelo não usa esta versão do formulário nesta célula.' using errcode='PT404';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'question_id',a.questao_id,'label',coalesce(a.enunciado,q.enunciado),
    'type',coalesce(a.tipo,q.tipo),'answer',a.resposta,'items',case when cardinality(a.itens)>0 then a.itens else array(
      select coalesce(i.descricao,'Item histórico sem descrição') from unnest(a.itens_questoes_ids) with ordinality ids(id,position)
      left join public.rm_itens_questoes i on i.id=ids.id and i.questao_id=q.id order by ids.position) end,
    'date',a.date_inicio,'end_date',a.data_fim,'time',a.hora,
    'unit',coalesce(a.dimensoes,q.dimensoes),'updated_at',a.updated_at) order by a.indice,a.id),'[]'::jsonb) into answers
  from public.rm_respostas a join public.rm_questoes q on q.id=a.questao_id and q.form_id=selected.form_id
  where a.registro_formulario_id=selected.id;

  if deadline<=clock_timestamp() then
    raise exception 'Contexto de oficina expirado.' using errcode='42501';
  end if;

  submission:=jsonb_build_object('id',selected.id,'status',selected.status,
    'updated_at',selected.updated_at,'reviewed_at',selected.data_revisao);
  sources:=(payload->'records'->source_index)||jsonb_build_object('latest',submission,'approved',submission,'answers',answers);
  return jsonb_set(payload,array['records',source_index::text],sources);
end;
$$;

revoke all on function public.rm_sso_project_report_occurrence_v1(text,jsonb,uuid,uuid,uuid,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_occurrence_v1(text,jsonb,uuid,uuid,uuid,boolean,boolean)
  to service_role;

commit;
