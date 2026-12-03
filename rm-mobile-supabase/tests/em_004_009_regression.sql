-- Run after the seed portion of mobile_project_cache.sql in the same transaction.
\set ON_ERROR_STOP on

update public.rm_projetos set status_pcp='atrasado',data_prevista_final=statement_timestamp()-interval '2 days'
 where id=pg_temp.mc_id(301);
select pg_temp.mc_check((rm_private.workshop_overview_v1('{"projects":true,"forms":false,"planning":false,"documents":false}',pg_temp.mc_id(1))
  ->'counts'->>'overdueProjects')::int=1,'active project deadline counted in BMA');
update public.rm_projetos set data_real_de_entrega=statement_timestamp() where id=pg_temp.mc_id(301);
select pg_temp.mc_check((rm_private.workshop_overview_v1('{"projects":true,"forms":false,"planning":false,"documents":false}',pg_temp.mc_id(1))
  ->'counts'->>'overdueProjects')::int=0,'closed project removed from overdue count');
update public.rm_projetos set data_real_de_entrega=null where id=pg_temp.mc_id(301);

select pg_temp.mc_check((public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
 pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(301),'{"page":1,"sort":"latest"}')
 ->>'total')::int=1,'history omits a record from a cell without access');
select pg_temp.mc_check(public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
 pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(302),'{"page":1,"sort":"latest"}') is null,'other office project denied');
select pg_temp.mc_check(public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
 pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(301),jsonb_build_object('recordId',pg_temp.mc_id(722))) is null,
 'direct history record access obeys cell permission');
insert into public.rm_tablet_celula_users(celula_id,identidade_id) values(pg_temp.mc_id(103),pg_temp.mc_id(41));
update public.rm_respostas set enunciado='Enunciado original' where id=pg_temp.mc_id(732);
select pg_temp.mc_check((public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
 pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(301),jsonb_build_object('recordId',pg_temp.mc_id(722)))
 #>>'{answers,0,enunciado}')='Enunciado original','authorized second cell and recorded snapshot');
select pg_temp.mc_check((public.rm_mobile_form_history_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),
 pg_temp.mc_context(1),pg_temp.mc_id(101),pg_temp.mc_id(301),jsonb_build_object('page',1,'cellFilter',pg_temp.mc_id(103),'search','Modelo','sort','title'))
 ->>'total')::int=1,'server applies title search and cell filter');
select pg_temp.mc_check(not has_function_privilege('authenticated','public.rm_mobile_form_history_v1(uuid,uuid,text,jsonb,uuid,uuid,jsonb)','execute'),
 'history RPC restricted to the trusted server');

insert into public.rm_equipamentos(id,projeto_id,modelo) values(pg_temp.mc_id(1001),pg_temp.mc_id(301),'Preservar');
update public.rm_projetos set equipamento_id=pg_temp.mc_id(1001) where id=pg_temp.mc_id(301);
insert into public.rm_questoes(id,form_id,indice,enunciado,tipo,equipment_field,dimensoes) values
 (pg_temp.mc_id(705),pg_temp.mc_id(601),4,'Fabricante','texto_curto','fabricante',null),
 (pg_temp.mc_id(706),pg_temp.mc_id(601),5,'Modelo','texto_curto','modelo',null),
 (pg_temp.mc_id(707),pg_temp.mc_id(601),6,'Potência','numero','potencia','kilowatts'),
 (pg_temp.mc_id(708),pg_temp.mc_id(601),7,'Série','texto_curto','numero_serie',null);
select pg_temp.mc_check(exists(select 1 from jsonb_array_elements(public.rm_web_form_source_snapshot_v1(pg_temp.mc_id(601))
  ->'content'->'questions') q where q->>'equipment_field'='fabricante'),'source snapshot retains equipment mapping');
insert into public.rm_form_template_families(id,created_by) values(pg_temp.mc_id(1002),pg_temp.mc_id(31));
insert into public.rm_form_template_drafts(id,kind,state,family_id,published_form_id,content,source_snapshot,created_by,updated_by)
 values(pg_temp.mc_id(1003),'new','published',pg_temp.mc_id(1002),pg_temp.mc_id(601),
   public.rm_web_form_source_snapshot_v1(pg_temp.mc_id(601))->'content','{}',pg_temp.mc_id(31),pg_temp.mc_id(31));
insert into public.rm_form_template_versions(family_id,version,form_id,draft_id,legacy,published_by)
 values(pg_temp.mc_id(1002),1,pg_temp.mc_id(601),pg_temp.mc_id(1003),false,pg_temp.mc_id(31));
insert into public.rm_registros_formulario(id,client_submission_id,projeto_id,celula_id,form_id,identidade_user_id,data_conclusao,preenchido)
 values(pg_temp.mc_id(723),pg_temp.mc_id(724),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(601),pg_temp.mc_id(41),clock_timestamp(),true);
insert into public.rm_respostas(id,registro_formulario_id,questao_id,resposta) values
 (pg_temp.mc_id(733),pg_temp.mc_id(723),pg_temp.mc_id(705),'WEG'),
 (pg_temp.mc_id(734),pg_temp.mc_id(723),pg_temp.mc_id(706),'Outro modelo'),
 (pg_temp.mc_id(735),pg_temp.mc_id(723),pg_temp.mc_id(707),'250'),
 (pg_temp.mc_id(736),pg_temp.mc_id(723),pg_temp.mc_id(708),'N/A');
insert into rm_private.mobile_mutation_receipts(client_submission_id,auth_user_id,operator_id,rpc_name,params,result)
 values(pg_temp.mc_id(724),pg_temp.mc_id(11),pg_temp.mc_id(41),'rm_submit_form_inspection_v1','{}',
   jsonb_build_object('registro_formulario_id',pg_temp.mc_id(723)));
set constraints rm_sync_completed_form_equipment immediate;
select pg_temp.mc_check((select fabricante is null from public.rm_equipamentos where id=pg_temp.mc_id(1001)),
 'submission awaiting approval does not update equipment');
update public.rm_registros_formulario set status='aprovado',avaliador_user_id=pg_temp.mc_id(31) where id=pg_temp.mc_id(723);
select pg_temp.mc_check((select fabricante='WEG' and modelo='Preservar' and potencia='250 kW' and numero_serie is null
 from public.rm_equipamentos where id=pg_temp.mc_id(1001)),'approval applies only blank compatible fields and retains units');
update public.rm_registros_formulario set data_conclusao=clock_timestamp() where id=pg_temp.mc_id(723);
select pg_temp.mc_check((select count(*)=3 and count(*) filter(where outcome='conflict' and before_value=after_value)=1
 from rm_private.form_equipment_events where record_id=pg_temp.mc_id(723)),'history is idempotent and documents conflicts');

update public.rm_users set perfil='administrador' where id=pg_temp.mc_id(31);
insert into rm_private.sso_identity_bindings(issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at)
 values('https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',pg_temp.mc_id(51),pg_temp.mc_id(31),pg_temp.mc_id(11),
  true,pg_temp.mc_id(31),clock_timestamp());
select public.rm_sso_session_put_v2(repeat('a',64),(select id from rm_private.sso_identity_bindings where subject=pg_temp.mc_id(51)),
 pg_temp.mc_id(21),'em-test-idle-envelope',clock_timestamp()+interval '1 hour'-interval '1 second');
update rm_private.sso_sessions set last_activity_at=clock_timestamp()-interval '10 minutes 1 second' where hash=repeat('a',64);
select pg_temp.mc_check(public.rm_sso_session_get_v2(repeat('a',64)) is not null,'manual production policy accepts old activity');
update rm_private.inactivity_settings set web=true,mobile=true;
select pg_temp.mc_check(public.rm_sso_session_get_v2(repeat('a',64)) is null and
 (public.rm_sso_session_activity_v1(repeat('a',64),true)->>'expired')::boolean,'server refuses expired read and activity');
update rm_private.sso_sessions set last_activity_at=clock_timestamp()-interval '9 minutes 15 seconds' where hash=repeat('a',64);
select pg_temp.mc_check((public.rm_sso_session_activity_v1(repeat('a',64),false)->>'remaining_ms')::int between 0 and 60000,
 'read-only status leaves warning countdown intact');
select pg_temp.mc_check((public.rm_sso_session_activity_v1(repeat('a',64),true)->>'remaining_ms')::int >590000,
 'activity restarts one session');
insert into rm_private.operator_delegations(token_hash,auth_user_id,tablet_user_id,operator_id,expires_at)
 values(extensions.digest(repeat('c',64),'sha256'),pg_temp.mc_id(11),pg_temp.mc_id(31),pg_temp.mc_id(41),clock_timestamp()+interval '12 hours');
select set_config('request.jwt.claim.sub',pg_temp.mc_id(11)::text,true);
select set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(21),'aal','aal1')::text,true);
select pg_temp.mc_check((public.rm_mobile_operator_activity_v1(repeat('c',64),false)->>'remaining_ms')::int between 590000 and 600000,
 'native delegation starts with ten minutes');
update rm_private.operator_delegations set expires_at=clock_timestamp()-interval '1 second'
 where token_hash=extensions.digest(repeat('c',64),'sha256');
select pg_temp.mc_check((public.rm_mobile_operator_activity_v1(repeat('c',64),true)->>'expired')::boolean
 and public.rm_online_operator_identity_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('c',64)) is null
 and public.rm_online_operator_identity_v1(pg_temp.mc_id(12),pg_temp.mc_id(22),repeat('2',64)) is not null,
 'native expired delegation cannot renew and another device remains active');

select 'EM-004, EM-005, EM-007 e EM-009: regressões SQL aprovadas' as result;
rollback;
