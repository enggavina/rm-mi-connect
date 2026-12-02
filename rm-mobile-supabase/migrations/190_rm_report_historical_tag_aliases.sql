begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $report_aliases$
declare
  validator text:=pg_get_functiondef('rm_private.report_form_table_cell_sources_v1(uuid,uuid,uuid,jsonb)'::regprocedure);
  answers text:=pg_get_functiondef('rm_private.report_form_answers_v1(uuid,uuid,uuid,jsonb)'::regprocedure);
  allowed constant text:='p_item-array[''legacyTag'',''required'',''optionalWhenAllNotApplicable'']';
  cell_source constant text:='  if not exists (';
  tag_query constant text:='select distinct item.value->>''legacyTag'' as tag';
  tag_filter constant text:='    where b.value->>''kind''=''measurements''';
begin
  if array_length(string_to_array(validator,allowed),1) is distinct from 2
    or array_length(string_to_array(validator,cell_source),1) is distinct from 2
    or array_length(string_to_array(answers,tag_query),1) is distinct from 2
    or array_length(string_to_array(answers,tag_filter),1) is distinct from 2 then
    raise exception 'Definição inesperada das fontes históricas dos relatórios';
  end if;

  validator:=replace(validator,allowed,'p_item-array[''legacyTag'',''legacyAliases'',''required'',''optionalWhenAllNotApplicable'']');
  execute replace(validator,cell_source,$aliases$
  if p_item ? 'legacyAliases' then
    if jsonb_typeof(p_item->'legacyAliases') is distinct from 'array' then
      raise exception 'Informe uma lista de tags alternativas.' using errcode='22023';
    end if;
    if jsonb_array_length(p_item->'legacyAliases') not between 1 and 4
      or (select count(distinct a.value) from jsonb_array_elements(p_item->'legacyAliases') a(value))
        <>jsonb_array_length(p_item->'legacyAliases')
      or exists(select 1 from jsonb_array_elements(p_item->'legacyAliases') a(value)
        where a.value=p_item->'legacyTag' or (p_item->'optionalWhenAllNotApplicable') @> jsonb_build_array(a.value)) then
      raise exception 'Selecione tags alternativas distintas na mesma célula.' using errcode='22023';
    end if;
    perform rm_private.report_form_table_cell_sources_v1(p_office,p_cell,p_form,jsonb_build_object('legacyTag',a.value))
      from jsonb_array_elements(p_item->'legacyAliases') a(value);
  end if;
$aliases$||cell_source);

  answers:=replace(answers,tag_query,'select distinct variant.tag');
  execute replace(answers,tag_filter,$tags$
    cross join lateral jsonb_array_elements_text(jsonb_build_array(item.value->>'legacyTag')
      ||coalesce(item.value->'legacyAliases','[]'::jsonb)) variant(tag)
$tags$||tag_filter);
end
$report_aliases$;

notify pgrst,'reload schema';
commit;
