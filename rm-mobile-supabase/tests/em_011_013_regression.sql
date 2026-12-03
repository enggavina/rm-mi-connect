-- Run after the seed portion of mobile_project_cache.sql in the same transaction.
\set ON_ERROR_STOP on

insert into public.rm_equipamentos(id,projeto_id,descricao) values(pg_temp.mc_id(1101),pg_temp.mc_id(301),'Descrição cadastral atual');
update public.rm_projetos set equipamento_id=pg_temp.mc_id(1101),descricao_equipamento='Descrição original do recebimento'
 where id=pg_temp.mc_id(301);
select pg_temp.mc_check((rm_private.workshop_project_read_data_v1('project_list',
'{"q":"cadastral atual","status":null,"client":null,"cell":null,"page":1,"planning":false}',pg_temp.mc_id(1))
 #>>'{rows,0,descricao_equipamento_exibicao}')='Descrição cadastral atual','scoped project search uses current equipment description');
select pg_temp.mc_check((pg_temp.mc_read(1,'list',101,null,1,'cadastral atual')#>>'{items,0,equipment}')='Descrição cadastral atual',
 'mobile list and search use the current description');
select pg_temp.mc_check((select descricao_equipamento='Descrição original do recebimento' from public.rm_projetos where id=pg_temp.mc_id(301)),
 'receiving text remains available');

update public.rm_projetos set nome='TESTE-FILTRO' where id in(pg_temp.mc_id(301),pg_temp.mc_id(303),pg_temp.mc_id(304),pg_temp.mc_id(305),pg_temp.mc_id(306));
update public.rm_celulas_projeto set status=case id
 when pg_temp.mc_id(401) then 'pendente' when pg_temp.mc_id(403) then 'em_dia' when pg_temp.mc_id(404) then 'para_execu__o'
 when pg_temp.mc_id(405) then 'finalizado' else 'atrasado' end::public.rm_status_cel_proj_enum
 where id in(pg_temp.mc_id(401),pg_temp.mc_id(403),pg_temp.mc_id(404),pg_temp.mc_id(405),pg_temp.mc_id(406));
select pg_temp.mc_check((pg_temp.mc_read(1,'list_cover',101,null,1,'TESTE-FILTRO','pendente,em_dia,para_execu__o')->>'total')::int=3,
 'native default returns only the three eligible allocation states');
select pg_temp.mc_check((pg_temp.mc_read(1,'list_cover',101,null,1,'TESTE-FILTRO','finalizado,atrasado')->>'total')::int=2,
 'excluded states remain available on explicit selection');
select pg_temp.mc_check((pg_temp.mc_read(1,'list_cover',101,null,1,'TESTE-FILTRO')->>'total')::int=5,
 'unfiltered native query preserves all eligible projects');
select pg_temp.mc_check(jsonb_array_length(pg_temp.mc_read(1,'list_cover',101,null,1)->'status_options')=
 cardinality(enum_range(null::public.rm_status_cel_proj_enum)),'native selector receives all official allocation states');
select pg_temp.mc_check(pg_temp.mc_read(1,'list_cover',102,null,1) is null,'filter does not grant cross-workshop cell access');

insert into public.rm_forms(id,titulo) values(pg_temp.mc_id(651),'Modelo de conclusão');
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
 values('form_model',pg_temp.mc_id(651),pg_temp.mc_id(1));
select pg_temp.mc_check((select not usa_aprovacao from public.rm_forms where id=pg_temp.mc_id(651)),'new model does not require approval');
insert into public.rm_questoes(id,form_id,indice,enunciado,tipo,obrigatorio,equipment_field) values
 (pg_temp.mc_id(751),pg_temp.mc_id(651),1,'Fabricante','texto_curto',true,'fabricante'),
 (pg_temp.mc_id(752),pg_temp.mc_id(651),2,'Evidência','foto',true,null);
update public.rm_celulas_projeto set forms_ids=array_append(forms_ids,pg_temp.mc_id(651)) where id=pg_temp.mc_id(401);
insert into public.rm_form_template_families(id,created_by) values(pg_temp.mc_id(1102),pg_temp.mc_id(31));
insert into public.rm_form_template_drafts(id,kind,state,family_id,published_form_id,content,source_snapshot,created_by,updated_by)
 values(pg_temp.mc_id(1103),'new','published',pg_temp.mc_id(1102),pg_temp.mc_id(651),
   public.rm_web_form_source_snapshot_v1(pg_temp.mc_id(651))->'content','{}',pg_temp.mc_id(31),pg_temp.mc_id(31));
insert into public.rm_form_template_versions(family_id,version,form_id,draft_id,legacy,published_by)
 values(pg_temp.mc_id(1102),1,pg_temp.mc_id(651),pg_temp.mc_id(1103),false,pg_temp.mc_id(31));
insert into rm_private.workshop_template_ownership(object_kind,object_id,workshop_id)
 values('family',pg_temp.mc_id(1102),pg_temp.mc_id(1)),('draft',pg_temp.mc_id(1103),pg_temp.mc_id(1));
do $$
declare event uuid:=pg_temp.mc_id(1110); reply jsonb; confirmation jsonb; record_id uuid;
  manufacturer jsonb:=jsonb_build_object('questao_id',pg_temp.mc_id(751),'resposta','WEG');
  photo jsonb:=jsonb_build_object('questao_id',pg_temp.mc_id(752),'fotos_urls',jsonb_build_array('https://example.invalid/a.jpg'));
begin
  begin
    perform rm_private.submit_form_inspection_core_v1(event,pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(651),
      pg_temp.mc_id(41),pg_temp.mc_id(31),0,jsonb_build_array(manufacturer),false);
    raise exception 'An incomplete form was concluded';
  exception when invalid_parameter_value then null;
  end;
  reply:=rm_private.submit_form_inspection_core_v1(event,pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(651),
    pg_temp.mc_id(41),pg_temp.mc_id(31),0,jsonb_build_array(manufacturer,photo),false);
  record_id:=(reply->>'registro_formulario_id')::uuid;
  perform pg_temp.mc_check(reply->>'novo_status'='concluido','a valid form concludes on submission');
  confirmation:=rm_private.submit_form_inspection_core_v1(event,pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(651),
    pg_temp.mc_id(41),pg_temp.mc_id(31),0,jsonb_build_array(manufacturer,photo),false);
  perform pg_temp.mc_check(confirmation->>'registro_formulario_id'=record_id::text and (confirmation->>'idempotent_replay')::boolean,
    'an offline replay keeps the original record');
  insert into rm_private.mobile_mutation_receipts(client_submission_id,auth_user_id,operator_id,rpc_name,params,result)
    values(event,pg_temp.mc_id(11),pg_temp.mc_id(41),'rm_submit_form_inspection_v1','{}',reply);
  perform pg_temp.mc_check((select status='concluido' and avaliador_user_id is null and data_conclusao is not null
    from public.rm_registros_formulario where id=record_id),'record has no attributed approval');
  perform pg_temp.mc_check(not exists(select 1 from public.rm_aprovacoes_registro where registro_formulario_id=record_id),
    'no form approval record emitted');
  perform pg_temp.mc_check(not exists(select 1 from public.rm_notificacoes where registro_formulario_id=record_id),
    'no form approval notification emitted');
end
$$;
select pg_temp.mc_check((public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
  pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(301),jsonb_build_object('recordId',
    (select id from public.rm_registros_formulario where client_submission_id=pg_temp.mc_id(1110))))
  #>>'{entry,status}')='concluido','completed response is immediately available in mobile history');
set constraints rm_sync_completed_form_equipment immediate;
select pg_temp.mc_check((select fabricante='WEG' from public.rm_equipamentos where id=pg_temp.mc_id(1101)),
 'equipment mapping still runs on completion');
select pg_temp.mc_check((select status='nulo' and ativo from public.rm_aprovacoes_etapas where id=pg_temp.mc_id(901)),
 'route stage remains available to be decided independently');
insert into auth.users(id) values(pg_temp.mc_id(1130));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.mc_id(1131),pg_temp.mc_id(1130),'Administrador QA','administrador');
select set_config('request.jwt.claim.sub',pg_temp.mc_id(1130)::text,true);
select set_config('request.jwt.claims','{"role":"authenticated","aal":"aal1"}',true);
update rm_private.sso_settings set require_sso=false;
do $$
declare r public.rm_registros_formulario;
begin
 select * into r from public.rm_registros_formulario where client_submission_id=pg_temp.mc_id(1110);
 begin
   set local role authenticated;
   perform public.rm_web_mutate_v1(gen_random_uuid(),'review_form',jsonb_build_object('decision','approve',
     'registro_formulario_id',r.id,'expected_updated_at',r.updated_at,'resposta_ids','[]'::jsonb,'parecer',''));
   raise exception 'Legacy client created a new form approval';
 exception when sqlstate 'PT409' then reset role;
 end;
end
$$;
select set_config('request.jwt.claim.sub','',true);
select set_config('request.jwt.claims','{}',true);

insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id,status,preenchido,data_conclusao)
 values(pg_temp.mc_id(1140),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(651),'direcionado',true,clock_timestamp()),
       (pg_temp.mc_id(1141),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(651),'direcionado',false,null);
insert into public.rm_respostas(registro_formulario_id,questao_id,resposta,revisar) values
 (pg_temp.mc_id(1140),pg_temp.mc_id(751),'Fabricante anterior',true),
 (pg_temp.mc_id(1141),pg_temp.mc_id(751),'Fabricante anterior',true);
insert into public.rm_respostas(registro_formulario_id,questao_id,fotos_urls) values
 (pg_temp.mc_id(1140),pg_temp.mc_id(752),array['https://example.invalid/revision.jpg']);
do $$
declare corrected jsonb:=jsonb_build_array(jsonb_build_object('questao_id',pg_temp.mc_id(751),'resposta','WEG corrigido'));
begin
 perform pg_temp.mc_check(public.rm_submit_form_revision_v1(pg_temp.mc_id(1140),pg_temp.mc_id(41),corrected)->>'novo_status'='concluido',
   'a valid corrected form does not require approval');
 begin
   perform public.rm_submit_form_revision_v1(pg_temp.mc_id(1141),pg_temp.mc_id(41),corrected);
   raise exception 'An incomplete legacy form was concluded after a correction';
 exception when invalid_parameter_value then null;
 end;
 perform pg_temp.mc_check((select status='direcionado' from public.rm_registros_formulario where id=pg_temp.mc_id(1141))
   and (select revisar from public.rm_respostas where registro_formulario_id=pg_temp.mc_id(1141)),
   'attempt to conclude a revision with missing mandatory evidence is rolled back');
end
$$;

insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id,preenchido,data_conclusao)
 values(pg_temp.mc_id(1120),pg_temp.mc_id(303),pg_temp.mc_id(101),pg_temp.mc_id(651),true,clock_timestamp());
insert into public.rm_respostas(registro_formulario_id,questao_id,resposta,fotos_urls) values
 (pg_temp.mc_id(1120),pg_temp.mc_id(751),'WEG','{}'),
 (pg_temp.mc_id(1120),pg_temp.mc_id(752),null,array['https://example.invalid/historic.jpg']);
select pg_temp.mc_check((select classification='conclusao_validada'
 from rm_private.prepare_historical_form_completion_v1(array[pg_temp.mc_id(1120)],false)),
 'historical preview compares authoritative questions and responses');
select pg_temp.mc_check((select status='em_an_lise' from public.rm_registros_formulario where id=pg_temp.mc_id(1120)),
 'historical preview leaves the original row intact');
select pg_temp.mc_check((select classification='migrado'
 from rm_private.prepare_historical_form_completion_v1(array[pg_temp.mc_id(1120)],true)),
 'the explicit batch migrates a valid record');
select pg_temp.mc_check((select status='concluido' and avaliador_user_id is null from public.rm_registros_formulario where id=pg_temp.mc_id(1120))
 and (select previous_status='em_an_lise' from rm_private.form_completion_migration_events where record_id=pg_temp.mc_id(1120)),
 'historical migration is audited without a fictitious approval');

select 'EM-011, EM-012 e EM-013 · validações SQL concluídas em homologação' as resultado;
rollback;
