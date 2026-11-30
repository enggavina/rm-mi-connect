begin;

create or replace function rm_private.report_template_sources_check_v1(p_office uuid,p_draft jsonb)
returns void language plpgsql stable set search_path='' as $$
declare binding jsonb; kind text; cell uuid; form uuid; questions jsonb;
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
    if kind='measurements' and binding ? 'questionIds' then
      questions:=binding->'questionIds';
      if jsonb_typeof(questions) is distinct from 'array' then
        raise exception 'Seleção de perguntas inválida.' using errcode='22023';
      end if;
      if jsonb_array_length(questions)=0 or jsonb_array_length(questions)<>(
        select count(distinct item.id::uuid) from jsonb_array_elements_text(questions) as item(id)
      ) then raise exception 'Selecione perguntas distintas para a tabela.' using errcode='22023'; end if;
      if exists (
        select 1 from jsonb_array_elements_text(questions) as item(id)
        where not exists (
          select 1 from public.rm_questoes q where q.id=item.id::uuid and q.form_id=form
            and q.tipo::text not in('subt_tulo','assinatura','foto','foto_antes_depois')
        )
      ) then raise exception 'Questão indisponível na versão selecionada.' using errcode='42501'; end if;
    end if;
  end loop;
end;
$$;

commit;
