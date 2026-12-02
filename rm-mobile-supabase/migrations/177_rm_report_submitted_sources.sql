begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function public.rm_sso_project_report_submitted_v1(
  p_session_hash text, p_context jsonb, p_project uuid, p_template uuid,
  p_forms boolean, p_photos boolean, p_record uuid, p_occurrences boolean
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='5s' as $$
declare
  office uuid;
  deadline timestamptz;
  payload jsonb;
  chosen public.rm_registros_formulario;
  source jsonb;
  records jsonb:='[]';
  models jsonb;
  submission jsonb;
  answers jsonb;
  legacy_binding jsonb;
  source_cell uuid;
  source_form uuid;
  source_record uuid;
begin
  if p_project is null or p_occurrences is null
    or (p_occurrences and (p_template is not null or p_record is not null)) then
    raise exception 'Consulta de fontes inválida.' using errcode='22023';
  end if;
  if (p_record is not null or p_occurrences) and p_forms is distinct from true then
    raise exception 'Sem acesso aos formulários desta OS.' using errcode='42501';
  end if;

  select a.workshop_id,a.valid_until into office,deadline
  from rm_private.report_web_actor_v1(p_session_hash,p_context) a;
  payload:=public.rm_sso_project_report_sources_v1(p_session_hash,p_context,p_project,p_template,p_forms,p_photos);

  if p_occurrences then
    return coalesce((select jsonb_agg(to_jsonb(r) order by r.submitted_at desc nulls last,r.id) from (
      select s.id,s.form_id,s.celula_id as cell_id,f.titulo as form_title,c.nome as cell_name,
        s.status,s.data_conclusao as submitted_at,s.data_revisao as reviewed_at
      from public.rm_registros_formulario s
      join public.rm_forms f on f.id=s.form_id
      join public.rm_celulas c on c.id=s.celula_id
      where s.projeto_id=p_project and s.preenchido is true
        and rm_private.workshop_form_record_owned_v1(s.projeto_id,s.celula_id,s.form_id,office)
      order by s.data_conclusao desc nulls last,s.created_at desc,s.id limit 150
    ) r),'[]'::jsonb);
  end if;

  if p_record is not null then
    select r.* into chosen from public.rm_registros_formulario r
    where r.id=p_record and r.projeto_id=p_project and r.preenchido is true
      and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
    for share of r;
    if not found then raise exception 'Ocorrência preenchida indisponível para esta OS.' using errcode='PT404'; end if;
  end if;

  if p_template is null then
    if p_record is null then return payload; end if;
    select coalesce(jsonb_agg(m.model order by m.position),'[]'::jsonb) into models
    from jsonb_array_elements(payload->'models') with ordinality m(model,position)
    join rm_private.report_template_versions v on v.workshop_id=office
      and v.template_id=(m.model->>'id')::uuid and v.version=(m.model->>'version')::int
    where exists(select 1 from jsonb_array_elements(v.definition->'bindings') b(binding)
      where b.binding->>'kind' in('answer','measurements') and b.binding->>'cellId'=chosen.celula_id::text
        and b.binding->>'formId'=chosen.form_id::text);
    return jsonb_set(payload,'{models}',models);
  end if;

  if p_record is not null and not exists(select 1 from jsonb_array_elements(payload->'records') r(item)
    where r.item->>'cell_id'=chosen.celula_id::text and r.item->>'form_id'=chosen.form_id::text) then
    raise exception 'O modelo não usa esta versão do formulário nesta célula.' using errcode='PT404';
  end if;

  for source in select value from jsonb_array_elements(payload->'records') loop
    source_cell:=(source->>'cell_id')::uuid;
    source_form:=(source->>'form_id')::uuid;
    if p_record is not null and chosen.celula_id=source_cell and chosen.form_id=source_form then
      source_record:=chosen.id;
    else
      source_record:=(source->'latest'->>'id')::uuid;
    end if;

    select jsonb_build_object('id',r.id,'status',r.status,'updated_at',r.updated_at,'reviewed_at',r.data_revisao)
      ||rm_private.report_form_reviewer_source_v1(r.user_revisao_id,payload->'blueprint',source_cell,source_form)
      into submission from public.rm_registros_formulario r
    where r.id=source_record and r.projeto_id=p_project and r.celula_id=source_cell and r.form_id=source_form
      and r.preenchido is true and rm_private.workshop_form_record_owned_v1(r.projeto_id,r.celula_id,r.form_id,office)
    for share of r;
    if submission is null and source_record is not null then
      raise exception 'O envio foi alterado. Confira as fontes novamente.' using errcode='PT409';
    end if;
    answers:=rm_private.report_form_answers_v1(source_record,source_cell,source_form,payload->'blueprint');
    legacy_binding:=null;
    if submission is null and p_context->'workshop'->>'code'='BMA' then
      select jsonb_build_object('form',f.bubble_id,'cell',c.bubble_id,'questions',coalesce((
        select jsonb_agg(jsonb_build_object('id',q.id,'bubbleId',q.bubble_id,'tag',q.tag,'type',q.tipo,'unit',q.dimensoes,
          'label',q.enunciado,'items',coalesce((select jsonb_object_agg(i.bubble_id,i.descricao)
            from public.rm_itens_questoes i where i.questao_id=q.id and i.bubble_id is not null and i.descricao is not null),'{}'::jsonb)))
        from public.rm_questoes q where q.form_id=f.id
      ),'[]'::jsonb)) into legacy_binding
      from public.rm_forms f cross join public.rm_celulas c
      where f.id=source_form and c.id=source_cell and f.bubble_id is not null and c.bubble_id is not null;
    end if;
    records:=records||jsonb_build_array(source||jsonb_build_object('submitted',submission,'answers',answers,'legacy',legacy_binding));
  end loop;

  if deadline<=clock_timestamp() then
    raise exception 'Contexto de oficina expirado.' using errcode='42501';
  end if;
  return jsonb_set(payload,'{records}',records);
end;
$$;

revoke all on function public.rm_sso_project_report_submitted_v1(text,jsonb,uuid,uuid,boolean,boolean,uuid,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_project_report_submitted_v1(text,jsonb,uuid,uuid,boolean,boolean,uuid,boolean)
  to service_role;

notify pgrst,'reload schema';
commit;
