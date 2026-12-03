begin;
set local lock_timeout='5s';
alter table public.rm_forms alter column usa_aprovacao set default false;

do $migration$
declare
 item record;
 source text;
begin
 for item in select * from (values
  ('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)',
   $s$  v_codigo := rm_private.next_form_sequence_v1(p_form_id);$s$,
   $s$  p_respostas:=rm_private.validate_form_answers(p_form_id,p_respostas,true);
  v_codigo := rm_private.next_form_sequence_v1(p_form_id);$s$),
  ('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)',
   $s$    'em_an_lise',
    true,$s$,$s$    'concluido',
    true,$s$),
  ('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)',
   $s$  -- User/membership locks prevent an in-flight revocation from becoming a grant.$s$,
   $s$  -- A completed submission has no assigned approver.$s$),
  ('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)',
   $s$    'respostas_gravadas', v_respostas_count,$s$,
   $s$    'respostas_gravadas', v_respostas_count,'novo_status','concluido',$s$),
  ('public.rm_submit_form_revision_v1(uuid,uuid,jsonb)',
   $s$  if v_pending=0 then update public.rm_registros_formulario set status='em_an_lise',revisado=true,$s$,
   $s$  if v_pending=0 then
    perform rm_private.validate_form_answers(r.form_id,coalesce((
      select jsonb_agg(to_jsonb(answer) order by answer.id) from public.rm_respostas answer
      where answer.registro_formulario_id=r.id
    ),'[]'::jsonb),true);
    update public.rm_registros_formulario set status='concluido',revisado=true,preenchido=true,
      data_conclusao=coalesce(r.data_conclusao,clock_timestamp()),$s$),
  ('public.rm_submit_form_revision_v1(uuid,uuid,jsonb)',
   $s$then 'em_an_lise' else 'direcionado' end$s$,$s$then 'concluido' else 'direcionado' end$s$),
  ('rm_private.web_mutate_form_template_core_v1(uuid,text,jsonb)',
   $s$"usa_aprovacao":true$s$,$s$"usa_aprovacao":false$s$),
  ('rm_private.web_mutate_form_template_core_v1(uuid,text,jsonb)',
   $s$true,(metadata->>'usa_aprovacao')::boolean,$s$,$s$true,false,$s$),
  ('rm_private.web_mutate_form_template_core_v1(uuid,text,jsonb)',
   $s$metadata:=source->'source_snapshot';$s$,$s$metadata:=(source->'source_snapshot')||'{"usa_aprovacao":false}'::jsonb;$s$),
  ('rm_private.web_mutate_project_core_v1(uuid,text,jsonb)',
   $s$r.preenchido and r.status='aprovado'$s$,$s$r.preenchido and r.status in ('concluido','aprovado')$s$),
  ('rm_private.web_mutate_project_core_v1(uuid,text,jsonb)',
   $s$and status<>'aprovado')$s$,$s$and status not in ('concluido','aprovado'))$s$),
  ('rm_private.web_mutate_project_core_v1(uuid,text,jsonb)',
   $s$if registration.status<>'em_an_lise' or not registration.preenchido then$s$,
   $s$if registration.status not in ('em_an_lise','concluido') or not registration.preenchido then$s$),
  ('rm_private.web_mutate_form_reviewer_core_v1(uuid,text,jsonb)',
   $s$   select * into registration from public.rm_registros_formulario where id=(p_payload->>'registro_formulario_id')::uuid;$s$,
   $s$   if p_payload->>'decision'='approve' then
    raise exception 'O formulário é concluído no envio. Esta ação está disponível para correções.' using errcode='PT409';
   end if;
   select * into registration from public.rm_registros_formulario where id=(p_payload->>'registro_formulario_id')::uuid;$s$),
  ('rm_private.web_mutate_form_reviewer_core_v1(uuid,text,jsonb)',
   $s$ if not p_payload ?& array['projeto_id','celula_projeto_id'$s$,
   $s$ if p_operation='assign_form_reviewer' then
   raise exception 'A designação de avaliadores de formulário foi encerrada.' using errcode='PT409';
 end if;
 if not p_payload ?& array['projeto_id','celula_projeto_id'$s$),
  ('rm_private.apply_completed_form_equipment_v1()',
   $s$(r.status='aprovado' or (not form.usa_aprovacao and r.status='em_an_lise'))$s$,
   $s$r.status in ('concluido','aprovado')$s$),
  ('public.rm_sso_project_report_sources_v1(text,jsonb,uuid,uuid,boolean,boolean)',
   $s$r.preenchido and r.status='aprovado'$s$,$s$r.preenchido and r.status in ('concluido','aprovado')$s$),
  ('public.rm_sso_project_report_occurrence_v1(text,jsonb,uuid,uuid,uuid,boolean,boolean)',
   $s$r.preenchido and r.status='aprovado'$s$,$s$r.preenchido and r.status in ('concluido','aprovado')$s$),
  ('rm_private.report_form_table_cell_sources_v1(uuid,uuid,uuid,jsonb)',
   $s$r.preenchido and r.status='aprovado'$s$,$s$r.preenchido and r.status in ('concluido','aprovado')$s$)
 ) patches(signature,old_value,new_value)
 loop
   source:=replace(pg_get_functiondef(item.signature::regprocedure),chr(13),'');
   if strpos(source,replace(item.old_value,chr(13),''))=0 then raise exception 'Contrato de conclusão alterado em % (%).',item.signature,item.old_value; end if;
   execute replace(source,replace(item.old_value,chr(13),''),replace(item.new_value,chr(13),''));
 end loop;

 source:=pg_get_functiondef('rm_private.submit_form_inspection_core_v1(uuid,uuid,uuid,uuid,uuid,uuid,integer,jsonb,boolean)'::regprocedure);
 if strpos(source,'  -- A completed submission has no assigned approver.')=0 or
    strpos(source,'  -- 4. Grava todas as Respostas')=0 then raise exception 'Atribuição antiga indisponível.'; end if;
 execute left(source,strpos(source,'  -- A completed submission has no assigned approver.')-1)||
   substring(source from strpos(source,'  -- 4. Grava todas as Respostas'));
end
$migration$;

-- Guard writes too, including a cutover instance running an older Web build.
-- Previously approved rows and their approval history remain queryable.
create function rm_private.reject_new_form_approval_v1() returns trigger
language plpgsql set search_path='' as $$
begin
  if auth.uid() is not null and new.status='aprovado' and new.sync_source='supabase' and
    (tg_op='INSERT' or old.status is distinct from new.status) then
    raise exception 'Novas aprovações de formulário estão desativadas.' using errcode='PT409';
  end if;
  return new;
end
$$;
create trigger rm_no_new_form_approval before insert or update of status on public.rm_registros_formulario
 for each row execute function rm_private.reject_new_form_approval_v1();
commit;
