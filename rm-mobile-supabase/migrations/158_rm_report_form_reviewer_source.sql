begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function rm_private.report_form_reviewer_source_v1(p_reviewer uuid,p_blueprint jsonb,p_cell uuid,p_form uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('reviewer',jsonb_build_object('id',u.id,'name',btrim(u.nome),'updated_at',u.updated_at))
    from public.rm_users u where u.id=p_reviewer and nullif(btrim(u.nome),'') is not null
      and exists(select 1 from jsonb_array_elements(p_blueprint->'bindings') b(value)
        where b.value->>'kind'='answer' and b.value->>'formField'='reviewer'
          and b.value->>'cellId'=p_cell::text and b.value->>'formId'=p_form::text)
  ),'{}'::jsonb);
$$;
revoke all on function rm_private.report_form_reviewer_source_v1(uuid,jsonb,uuid,uuid) from public,anon,authenticated,service_role;

do $reviewer_sources$
declare
  rules text:=pg_get_functiondef('rm_private.report_template_sources_check_v1(uuid,jsonb)'::regprocedure);
  normal text:=pg_get_functiondef('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)'::regprocedure);
  selected text:=pg_get_functiondef('public.rm_sso_project_report_occurrence_v1(text,jsonb,uuid,uuid,uuid,boolean,boolean)'::regprocedure);
  old_check text:='    if kind=''answer'' and not exists (';
  normal_tail text:='''reviewed_at'',r.data_revisao) record';
  selected_tail text:='''reviewed_at'',selected.data_revisao);';
begin
  if strpos(rules,old_check)=0 or strpos(normal,normal_tail)=0 or strpos(selected,selected_tail)=0 then
    raise exception 'Definição inesperada das fontes do relatório';
  end if;
  execute replace(rules,old_check,$validation$
    if binding ? 'formField' then
      if kind is distinct from 'answer' or binding->>'formField' is distinct from 'reviewer'
        or binding ? 'questionId' or binding ? 'valueFormat' then
        raise exception 'Origem de revisão inválida.' using errcode='22023';
      end if;
    elsif kind='answer' and not exists ($validation$);
  execute replace(normal,normal_tail,
    '''reviewed_at'',r.data_revisao)||rm_private.report_form_reviewer_source_v1(r.user_revisao_id,blueprint,b.cell_id,b.form_id) record');
  execute replace(selected,selected_tail,
    '''reviewed_at'',selected.data_revisao)||rm_private.report_form_reviewer_source_v1(selected.user_revisao_id,payload->''blueprint'',selected.celula_id,selected.form_id);');
end;
$reviewer_sources$;

notify pgrst,'reload schema';
commit;
