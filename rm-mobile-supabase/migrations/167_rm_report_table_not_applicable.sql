begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

do $applicability$
declare
  cell_validator text:=pg_get_functiondef('rm_private.report_form_table_cell_sources_v1(uuid,uuid,uuid,jsonb)'::regprocedure);
  model_validator text:=pg_get_functiondef('rm_private.report_template_sources_check_v1(uuid,jsonb)'::regprocedure);
  allowed constant text:='p_item-array[''legacyTag'',''required'']';
  existing_source constant text:='  if not exists (';
  table_validation constant text:='    if questions is null and not exists (';
begin
  if array_length(string_to_array(cell_validator,allowed),1) is distinct from 2
    or array_length(string_to_array(cell_validator,existing_source),1) is distinct from 2
    or array_length(string_to_array(model_validator,table_validation),1) is distinct from 2 then
    raise exception 'Unexpected report table validation definition';
  end if;

  cell_validator:=replace(cell_validator,allowed,'p_item-array[''legacyTag'',''required'',''optionalWhenAllNotApplicable'']');
  execute replace(cell_validator,existing_source,$cell$
  if p_item ? 'optionalWhenAllNotApplicable' then
    if jsonb_typeof(p_item->'optionalWhenAllNotApplicable') is distinct from 'array'
      or p_item->'required'='false'::jsonb then
      raise exception 'Informe respostas históricas para a condição N/A de uma célula obrigatória.' using errcode='22023';
    end if;
    if jsonb_array_length(p_item->'optionalWhenAllNotApplicable') not between 1 and 20
      or exists(select 1 from jsonb_array_elements(p_item->'optionalWhenAllNotApplicable') control(value)
        where jsonb_typeof(control.value) is distinct from 'string'
          or control.value #>> '{}' !~ '^[a-z0-9_][a-z0-9_-]{0,99}$'
          or control.value=p_item->'legacyTag')
      or (select count(distinct control.value)
          from jsonb_array_elements(p_item->'optionalWhenAllNotApplicable') control(value))
          <>jsonb_array_length(p_item->'optionalWhenAllNotApplicable') then
      raise exception 'Selecione tags históricas distintas para a condição N/A.' using errcode='22023';
    end if;
  end if;
$cell$||existing_source);

  execute replace(model_validator,table_validation,$table$
      if exists (
        with historical_cells as materialized (
          select item.value from jsonb_array_elements(form_rows) item_row(value)
          cross join lateral jsonb_array_elements(item_row.value) item(value)
          where jsonb_typeof(item.value)='object' and item.value ? 'legacyTag'
        )
        select 1 from historical_cells target
        cross join lateral jsonb_array_elements(target.value->'optionalWhenAllNotApplicable') control(value)
        where not exists(select 1 from historical_cells source where source.value->'legacyTag'=control.value)
      ) then
        raise exception 'A condição N/A deve usar respostas históricas vinculadas à mesma tabela.' using errcode='22023';
      end if;
$table$||table_validation);
end
$applicability$;

notify pgrst,'reload schema';
commit;
