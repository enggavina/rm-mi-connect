begin;

create or replace function rm_private.report_template_sources_check_v1(p_office uuid,p_draft jsonb)
returns void language plpgsql stable set search_path='' as $$
declare binding jsonb; kind text; cell uuid; form uuid; questions jsonb; checklist jsonb; form_rows jsonb; table_row jsonb;
begin
  if p_draft->'definition'->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p_draft->'bindings') is distinct from 'array' or jsonb_array_length(p_draft->'bindings')>120 then
    raise exception 'Estrutura de modelo inválida.' using errcode='22023';
  end if;
  for binding in select value from jsonb_array_elements(p_draft->'bindings') loop
    kind:=binding->>'kind';cell:=(binding->>'cellId')::uuid;form:=(binding->>'formId')::uuid;
    if jsonb_typeof(binding) is distinct from 'object' or kind is null
      or kind not in('project','answer','measurements','photo','gallery','comparison') then
      raise exception 'Origem de relatório inválida.' using errcode='22023';
    end if;
    if cell is not null and not rm_private.workshop_cell_owned_v1(cell,p_office) then
      raise exception 'Origem indisponível nesta oficina.' using errcode='42501';
    end if;
    if kind in('answer','measurements') and not exists (
      select 1 from rm_private.report_form_sources_v1(p_office) s where s.cell_id=cell and s.form_id=form
    ) then raise exception 'Formulário indisponível nesta célula.' using errcode='42501'; end if;
    if kind='answer' and not exists (
      select 1 from public.rm_questoes q where q.form_id=form and q.id=(binding->>'questionId')::uuid and q.tipo::text<>'subt_tulo'
    ) then raise exception 'Questão indisponível na versão selecionada.' using errcode='42501'; end if;
    if kind<>'measurements' then continue; end if;

    questions:=binding->'questionIds';
    if num_nonnulls(questions,binding->'checklistRows',binding->'formRows')>1 then
      raise exception 'Escolha um único formato para a tabela de respostas.' using errcode='22023';
    end if;
    if binding ? 'checklistRows' then
      checklist:=binding->'checklistRows';
      if jsonb_typeof(checklist) is distinct from 'array' then
        raise exception 'Estrutura de checklist inválida.' using errcode='22023';
      end if;
      if jsonb_array_length(checklist) not between 1 and 250 or exists (
        select 1 from jsonb_array_elements(checklist) as item(row)
        where jsonb_typeof(item.row->'label') is distinct from 'string' or length(btrim(item.row->>'label')) not between 1 and 8000
          or jsonb_typeof(item.row->'answerQuestionId') is distinct from 'string'
          or jsonb_typeof(item.row->'noteQuestionId') is distinct from 'string'
          or (item.row->>'answerQuestionId')::uuid=(item.row->>'noteQuestionId')::uuid
      ) then raise exception 'Inclua um título e duas perguntas diferentes por item.' using errcode='22023'; end if;
      select jsonb_agg(question.id) into questions
      from jsonb_array_elements(checklist) item(row)
      cross join lateral (values (item.row->'answerQuestionId'),(item.row->'noteQuestionId')) question(id);
    elsif binding ? 'formRows' then
      form_rows:=binding->'formRows';
      if jsonb_typeof(form_rows) is distinct from 'array' then
        raise exception 'Estrutura de tabela de itens inválida.' using errcode='22023';
      end if;
      if jsonb_array_length(form_rows) not between 1 and 250 then
        raise exception 'Quantidade de linhas da tabela inválida.' using errcode='22023';
      end if;
      for table_row in select value from jsonb_array_elements(form_rows) loop
        if jsonb_typeof(table_row) is distinct from 'array' then
          raise exception 'Linha da tabela de itens inválida.' using errcode='22023';
        end if;
        if jsonb_array_length(table_row) not between 1 and 12
          or jsonb_array_length(table_row)<>jsonb_array_length(form_rows->0)
          or exists (
            select 1 from jsonb_array_elements(table_row) item(value)
            where case jsonb_typeof(item.value)
              when 'string' then length(item.value #>> '{}')>8000
              when 'object' then jsonb_typeof(item.value->'questionId') is distinct from 'string'
                or (item.value ? 'required' and jsonb_typeof(item.value->'required') is distinct from 'boolean')
                or (item.value-array['questionId','required'])<>'{}'::jsonb
              else true end
          ) then raise exception 'Confira as células e colunas da tabela de itens.' using errcode='22023'; end if;
      end loop;
      select jsonb_agg(item.value->'questionId') into questions
      from jsonb_array_elements(form_rows) item_row(value)
      cross join lateral jsonb_array_elements(item_row.value) item(value)
      where jsonb_typeof(item.value)='object';
      if questions is null then raise exception 'Vincule uma pergunta à tabela de itens.' using errcode='22023'; end if;
    elsif questions is not null then
      if jsonb_typeof(questions) is distinct from 'array' then
        raise exception 'Seleção de perguntas inválida.' using errcode='22023';
      end if;
      if jsonb_array_length(questions)=0 or jsonb_array_length(questions)<>(
        select count(distinct item.id::uuid) from jsonb_array_elements_text(questions) as item(id)
      ) then raise exception 'Selecione perguntas distintas para a tabela.' using errcode='22023'; end if;
    end if;
    if questions is not null and exists (
      select 1 from jsonb_array_elements_text(questions) as item(id)
      where not exists (
        select 1 from public.rm_questoes q where q.id=item.id::uuid and q.form_id=form
          and q.tipo::text not in('subt_tulo','assinatura','foto','foto_antes_depois')
      )
    ) then raise exception 'Questão indisponível na versão selecionada.' using errcode='42501'; end if;
  end loop;
end;
$$;

commit;
