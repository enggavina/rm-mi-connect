begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function rm_private.report_form_table_cell_sources_v1(p_office uuid,p_cell uuid,p_form uuid,p_item jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
begin
  if jsonb_typeof(p_item) is distinct from 'object' or not p_item ? 'legacyTag' then
    return rm_private.report_form_table_cell_questions_v1(p_form,p_item);
  end if;
  if jsonb_typeof(p_item->'legacyTag') is distinct from 'string'
    or p_item->>'legacyTag' !~ '^[a-z0-9_][a-z0-9_-]{0,99}$'
    or (p_item ? 'required' and jsonb_typeof(p_item->'required') is distinct from 'boolean')
    or (p_item-array['legacyTag','required'])<>'{}'::jsonb then
    raise exception 'Informe uma tag válida para a resposta histórica.' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.rm_registros_formulario r
    join public.rm_respostas a on a.registro_formulario_id=r.id
    where r.celula_id=p_cell and r.form_id=p_form and r.preenchido and r.status='aprovado'
      and rm_private.workshop_form_record_owned_v1(r.projeto_id,p_cell,p_form,p_office)
      and a.questao_id is null and a.bubble_id is not null and a.sync_source in('bubble','etl')
      and a.tipo::text not in('subt_tulo','assinatura','foto','foto_antes_depois')
      and lower(btrim(a.tag,'{} '))=p_item->>'legacyTag'
  ) then
    raise exception 'Resposta histórica indisponível na célula e na versão selecionadas.' using errcode='42501';
  end if;
  return '[]'::jsonb;
end;
$$;

create function rm_private.report_form_answers_v1(p_record uuid,p_cell uuid,p_form uuid,p_blueprint jsonb)
returns jsonb language sql stable set search_path='' as $$
  with historical_tags as materialized (
    select distinct item.value->>'legacyTag' as tag
    from jsonb_array_elements(p_blueprint->'bindings') b(value)
    cross join lateral jsonb_array_elements(b.value->'formRows') item_row(value)
    cross join lateral jsonb_array_elements(item_row.value) item(value)
    where b.value->>'kind'='measurements' and b.value->>'cellId'=p_cell::text
      and b.value->>'formId'=p_form::text and jsonb_typeof(item.value)='object' and item.value ? 'legacyTag'
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'question_id',a.questao_id,'label',coalesce(a.enunciado,q.enunciado),
    'type',coalesce(a.tipo,q.tipo),'answer',a.resposta,'items',case when cardinality(a.itens)>0 then a.itens else array(
      select coalesce(i.descricao,'Item histórico sem descrição') from unnest(a.itens_questoes_ids) with ordinality ids(id,position)
      left join public.rm_itens_questoes i on i.id=ids.id and i.questao_id=q.id order by ids.position) end,
    'date',a.date_inicio,'end_date',a.data_fim,'time',a.hora,
    'unit',coalesce(a.dimensoes,q.dimensoes),'updated_at',a.updated_at)||case when a.questao_id is null
      then jsonb_build_object('legacy_tag',lower(btrim(a.tag,'{} '))) else '{}'::jsonb end
    order by a.indice,a.id),'[]'::jsonb)
  from public.rm_respostas a
  left join public.rm_questoes q on q.id=a.questao_id and q.form_id=p_form
  where a.registro_formulario_id=p_record and (q.id is not null or (
    a.questao_id is null and a.bubble_id is not null and a.sync_source in('bubble','etl')
    and a.tipo::text not in('subt_tulo','assinatura','foto','foto_antes_depois')
    and exists(select 1 from historical_tags where tag=lower(btrim(a.tag,'{} ')))
  ));
$$;

revoke all on function rm_private.report_form_table_cell_sources_v1(uuid,uuid,uuid,jsonb),
  rm_private.report_form_answers_v1(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $report_history$
declare
  validator text:=pg_get_functiondef('rm_private.report_template_sources_check_v1(uuid,jsonb)'::regprocedure);
  normal_source text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  selected_source text:=pg_get_functiondef('public.rm_sso_project_report_occurrence_v1(text,jsonb,uuid,uuid,uuid,boolean,boolean)'::regprocedure);
  old_cell text:='rm_private.report_form_table_cell_questions_v1(form,item.value)';
  old_question_check text:='if questions is null then raise exception ''Vincule uma pergunta à tabela de itens.'' using errcode=''22023''; end if;';
  normal_start integer:=strpos(normal_source,'select jsonb_agg(jsonb_build_object(''id'',a.id,''question_id'',a.questao_id');
  normal_end text:='where a.registro_formulario_id=(s.approved->>''id'')::uuid and q.id is not null';
  selected_start integer:=strpos(selected_source,'select coalesce(jsonb_agg(jsonb_build_object(''id'',a.id,''question_id'',a.questao_id');
  selected_end text:='where a.registro_formulario_id=selected.id;';
begin
  if strpos(validator,old_cell)=0 or strpos(validator,old_question_check)=0
    or normal_start=0 or strpos(normal_source,normal_end)<=normal_start
    or selected_start=0 or strpos(selected_source,selected_end)<=selected_start then
    raise exception 'Definição inesperada das fontes do relatório';
  end if;
  validator:=replace(validator,old_cell,'rm_private.report_form_table_cell_sources_v1(p_office,cell,form,item.value)');
  execute replace(validator,old_question_check,$check$
    if questions is null and not exists (
      select 1 from jsonb_array_elements(form_rows) item_row(value)
      cross join lateral jsonb_array_elements(item_row.value) item(value)
      where item.value ? 'legacyTag' and jsonb_typeof(item.value)='object'
    ) then raise exception 'Vincule uma resposta à tabela de itens.' using errcode='22023'; end if;$check$);
  execute overlay(normal_source placing
    'select rm_private.report_form_answers_v1((s.approved->>''id'')::uuid,s.cell_id,s.form_id,blueprint)'
    from normal_start for strpos(normal_source,normal_end)+length(normal_end)-normal_start);
  execute overlay(selected_source placing
    'answers:=rm_private.report_form_answers_v1(selected.id,selected.celula_id,selected.form_id,payload->''blueprint'');'
    from selected_start for strpos(selected_source,selected_end)+length(selected_end)-selected_start);
end;
$report_history$;

notify pgrst,'reload schema';
commit;
