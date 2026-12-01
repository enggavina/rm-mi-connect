begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create or replace function rm_private.report_form_table_cell_questions_v1(p_form uuid,p_item jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare calculation text; question_ids jsonb; slots integer;
begin
  if jsonb_typeof(p_item)='string' and length(p_item #>> '{}')<=8000 then
    return '[]'::jsonb;
  end if;
  if jsonb_typeof(p_item) is distinct from 'object'
    or (p_item ? 'required' and jsonb_typeof(p_item->'required') is distinct from 'boolean') then
    raise exception 'Confira as células e colunas da tabela de itens.' using errcode='22023';
  end if;
  if not p_item ? 'calculation' then
    if jsonb_typeof(p_item->'questionId') is distinct from 'string'
      or (p_item-array['questionId','required'])<>'{}'::jsonb then
      raise exception 'Confira as células e colunas da tabela de itens.' using errcode='22023';
    end if;
    return jsonb_build_array(p_item->'questionId');
  end if;

  calculation:=p_item->>'calculation';
  question_ids:=p_item->'questionIds';
  slots:=case calculation when 'insulationAt40C' then 2 when 'insulationTimeRatio' then 3
    when 'copperAt25C' then 2 when 'copperImbalanceAt25C' then 4 end;
  if slots is null or (p_item-array['calculation','questionIds','required'])<>'{}'::jsonb
    or jsonb_typeof(question_ids) is distinct from 'array' then
    raise exception 'Cálculo de relatório inválido.' using errcode='22023';
  end if;
  if jsonb_array_length(question_ids)<>slots or exists(select 1 from jsonb_array_elements(question_ids) x(value)
    where jsonb_typeof(x.value)<>'string') or (select count(distinct x.value::uuid) from jsonb_array_elements_text(question_ids) x(value))<>slots then
    raise exception 'Selecione perguntas distintas para os dados do cálculo.' using errcode='22023';
  end if;
  if (select count(*) from jsonb_array_elements_text(question_ids) with ordinality input(id,ord)
    join public.rm_questoes q on q.id=input.id::uuid and q.form_id=p_form
     and q.tipo::text in('numero','texto_curto')
     and q.dimensoes::text=case when input.ord=1 then 'ceusus'
       when calculation in('insulationAt40C','insulationTimeRatio') then 'mega_ohms' else 'mili_ohms' end)<>slots then
    raise exception 'Confira a versão, o tipo e a unidade das perguntas do cálculo.' using errcode='42501';
  end if;
  return question_ids;
exception when invalid_text_representation then
  raise exception 'Selecione perguntas válidas para o cálculo.' using errcode='22023';
end;
$$;

notify pgrst,'reload schema';
commit;
