\set ON_ERROR_STOP on
begin;
create function pg_temp.report_id(n int) returns uuid language sql immutable as $$
  select ('13900000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.report_context(n int) returns jsonb language sql as $$
  select jsonb_build_object('version',2,'application','em','channel','web','authority','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
    'workshop',jsonb_build_object('id',pg_temp.report_id(n),'code',case when n=1 then 'BMA' else 'BRJ' end,'name','Local','active',true,'revision',1,'updated_at',stamp),
    'principals',jsonb_build_array(jsonb_build_object('kind','corporate','issuer','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1','subject',pg_temp.report_id(14),'revision',1)),
    'issued_at',stamp,'expires_at',stamp+interval '1 minute') from (select clock_timestamp() stamp) s;
$$;
create function pg_temp.report_call(n int,operation text,data jsonb) returns jsonb language sql as $$
  select public.rm_sso_report_templates_v1(repeat('9',64),pg_temp.report_context(n),operation,data);
$$;
create function pg_temp.report_check(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',message; end if; end;
$$;
create function pg_temp.report_deny(stmt text,wanted text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then if sqlstate=wanted then return; end if; raise; end;
  raise exception 'FAIL: request unexpectedly accepted';
end;
$$;

insert into auth.users(id) values(pg_temp.report_id(11));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.report_id(12),pg_temp.report_id(11),'Admin local','administrador');
insert into auth.sessions(id,user_id) values(pg_temp.report_id(13),pg_temp.report_id(11));
insert into rm_private.sso_identity_bindings(id,issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at) values
  (pg_temp.report_id(15),'https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',pg_temp.report_id(14),pg_temp.report_id(12),pg_temp.report_id(11),true,pg_temp.report_id(12),clock_timestamp());
select public.rm_sso_session_put_v1(repeat('9',64),pg_temp.report_id(15),pg_temp.report_id(13),'opaque-local-report-session',clock_timestamp()+interval '30 minutes');
insert into public.rm_celulas(id,nome) values(pg_temp.report_id(20),'Célula local');
insert into public.rm_tipos_equipamento(id,nome) values(pg_temp.report_id(21),'Motor local');
insert into public.rm_forms(id,titulo,celulas_ids) values(pg_temp.report_id(22),'Versão local',array[pg_temp.report_id(20)]),
  (pg_temp.report_id(26),'Outra versão local',array[pg_temp.report_id(20)]);
insert into public.rm_questoes(id,form_id,enunciado,tipo) values(pg_temp.report_id(23),pg_temp.report_id(22),'Medição','numero'),
  (pg_temp.report_id(24),pg_temp.report_id(26),'Medição','numero'),
  (pg_temp.report_id(25),pg_temp.report_id(22),'Segunda medição','numero'),
  (pg_temp.report_id(27),pg_temp.report_id(22),'Foto de teste','foto');
insert into public.rm_questoes(id,form_id,enunciado,tipo,dimensoes) values
  (pg_temp.report_id(210),pg_temp.report_id(22),'Temperatura','texto_curto','ceusus'),
  (pg_temp.report_id(211),pg_temp.report_id(22),'Isolamento','numero','mega_ohms'),
  (pg_temp.report_id(212),pg_temp.report_id(22),'Leitura A','numero','mili_ohms'),
  (pg_temp.report_id(213),pg_temp.report_id(22),'Leitura B','numero','mili_ohms'),
  (pg_temp.report_id(214),pg_temp.report_id(22),'Leitura C','numero','mili_ohms'),
  (pg_temp.report_id(215),pg_temp.report_id(26),'Isolamento de outra versão','numero','mega_ohms');
insert into public.rm_projetos(id,numero,tipo_equipamento_id) values
  (pg_temp.report_id(30),'LOCAL-01',pg_temp.report_id(21)),(pg_temp.report_id(31),'LOCAL-02',pg_temp.report_id(21));
insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id,status,preenchido,revisado,data_revisao,data_conclusao) values
  (pg_temp.report_id(32),pg_temp.report_id(30),pg_temp.report_id(20),pg_temp.report_id(22),'aprovado',true,true,clock_timestamp(),clock_timestamp()),
  (pg_temp.report_id(33),pg_temp.report_id(31),pg_temp.report_id(20),pg_temp.report_id(22),'aprovado',true,true,clock_timestamp(),clock_timestamp()),
  (pg_temp.report_id(34),pg_temp.report_id(30),pg_temp.report_id(20),pg_temp.report_id(26),'aprovado',true,true,clock_timestamp(),clock_timestamp()),
  (pg_temp.report_id(35),pg_temp.report_id(30),pg_temp.report_id(20),pg_temp.report_id(22),'em_an_lise',true,false,null,clock_timestamp()+interval '1 minute');
insert into public.rm_respostas(id,registro_formulario_id,questao_id,resposta) values
  (pg_temp.report_id(60),pg_temp.report_id(32),pg_temp.report_id(23),'0'),
  (pg_temp.report_id(172001),pg_temp.report_id(35),pg_temp.report_id(23),'11');
insert into public.rm_fotos(id,projeto_id,celula_id,titulo,foto_url,numero) values
  (pg_temp.report_id(36),pg_temp.report_id(30),pg_temp.report_id(20),'Foto da OS','https://fixture.test/local-a.jpg',1),
  (pg_temp.report_id(37),pg_temp.report_id(31),pg_temp.report_id(20),'Foto de outra OS','https://fixture.test/local-b.jpg',1);
select rm_private.workshop_adopt_bma_roots_v1(
  '[{"id":"13900000-0000-4000-8000-000000000001","code":"BMA"},{"id":"13900000-0000-4000-8000-000000000002","code":"BRJ"},{"id":"13900000-0000-4000-8000-000000000003","code":"BBH"}]',
  'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',2,1);
select rm_private.workshop_catalog_adopt_bma_v1('f08dcd11906184bede3406fbd2acbc193f455334362d1915b8d25c86b61621ff',0,1,2);

set local role authenticated;
select pg_temp.report_deny('select pg_temp.report_call(1,''list'',''{}'')','42501');
reset role;
set local role service_role;
do $$
declare
  first_id uuid:=pg_temp.report_id(40);second_id uuid:=pg_temp.report_id(41);
  type_id uuid:=pg_temp.report_id(21);draft jsonb;
  created jsonb;response jsonb;bad jsonb;assignment jsonb;photo_request jsonb;table_source jsonb;checklist_source jsonb;form_table_source jsonb;
  calculated_rows jsonb;
begin
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"medicao"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','medicao','kind','answer','required',true,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23)),
      jsonb_build_object('field','fotos','kind','gallery','required',true)));
  created:=jsonb_build_object('id',first_id,'title','Peritagem local','category','peritagem','draft',draft);
  perform pg_temp.report_check(pg_temp.report_call(1,'create',created)->>'id'=first_id::text,'create');
  perform pg_temp.report_check(pg_temp.report_call(1,'create',created)->>'id'=first_id::text,'idempotent create');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''create'',%L)',created||'{"title":"Outros dados"}'),'23505');
  perform pg_temp.report_check(jsonb_array_length(pg_temp.report_call(2,'list','{}'))=0,'list scope');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''detail'',%L)',jsonb_build_object('id',first_id)),'PT404');
  perform pg_temp.report_check(jsonb_array_length(pg_temp.report_call(1,'sources','{}')->'forms')=2,'versioned catalog sources');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''questions'',%L)',jsonb_build_object('cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22))),'42501');
  bad:=jsonb_set(draft,'{bindings,0,questionId}',to_jsonb(pg_temp.report_id(24)));
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',bad)),'42501');
  table_source:=jsonb_build_object('field','medicao','kind','measurements','required',true,
    'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),
    'questionIds',jsonb_build_array(pg_temp.report_id(25),pg_temp.report_id(23)));
  bad:=jsonb_set(draft,'{bindings,0}',table_source);
  perform pg_temp.report_call(1,'create',created||jsonb_build_object('id',pg_temp.report_id(43),'draft',bad));
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',pg_temp.report_id(43)))
    ->'draft'->'bindings'->0->'questionIds'=table_source->'questionIds','selected questions are kept in the authored order');
  bad:=jsonb_set(bad,'{bindings,0,questionIds,0}',to_jsonb(pg_temp.report_id(24)));
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',bad)),'42501');
  bad:=jsonb_set(bad,'{bindings,0,questionIds,0}',to_jsonb(pg_temp.report_id(27)));
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',bad)),'42501');
  bad:=jsonb_set(bad,'{bindings,0,questionIds,0}',to_jsonb(pg_temp.report_id(23)));
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',bad)),'22023');
  bad:=jsonb_set(bad,'{bindings,0,questionIds}','[]'::jsonb);
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',bad)),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''create'',%L)',created||jsonb_build_object('id',pg_temp.report_id(44),
    'draft',jsonb_set(draft,'{bindings,0}',table_source))),'42501');
  checklist_source:=(table_source-'questionIds')||jsonb_build_object('checklistRows',jsonb_build_array(
    jsonb_build_object('label','Tampa','answerQuestionId',pg_temp.report_id(25),'noteQuestionId',pg_temp.report_id(23)),
    jsonb_build_object('label','Anel de fixação','answerQuestionId',pg_temp.report_id(23),'noteQuestionId',pg_temp.report_id(25))));
  bad:=jsonb_set(draft,'{bindings,0}',checklist_source);
  perform pg_temp.report_call(1,'create',created||jsonb_build_object('id',pg_temp.report_id(45),'draft',bad));
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',pg_temp.report_id(45)))
    ->'draft'->'bindings'->0->'checklistRows'=checklist_source->'checklistRows','checklist preserves labeled response and note pairs in order');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,checklistRows,0,noteQuestionId}',to_jsonb(pg_temp.report_id(24))))),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,checklistRows,0,answerQuestionId}',to_jsonb(pg_temp.report_id(27))))),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,checklistRows,0,noteQuestionId}',to_jsonb(pg_temp.report_id(25))))),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(draft,'{bindings,0}',checklist_source||jsonb_build_object('questionIds',table_source->'questionIds')))),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''create'',%L)',created||jsonb_build_object('id',pg_temp.report_id(46),
    'draft',bad)),'42501');
  form_table_source:=(table_source-'questionIds')||jsonb_build_object('formRows',jsonb_build_array(
    jsonb_build_array('1',jsonb_build_object('questionId',pg_temp.report_id(25)),'un',
      jsonb_build_object('questionId',pg_temp.report_id(23),'required',false),''),
    jsonb_build_array('2','','','','')));
  bad:=jsonb_set(draft,'{bindings,0}',form_table_source);
  perform pg_temp.report_call(1,'create',created||jsonb_build_object('id',pg_temp.report_id(47),'draft',bad));
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',pg_temp.report_id(47)))
    ->'draft'->'bindings'->0->'formRows'=form_table_source->'formRows','fixed cells, question positions and optional replies are preserved');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,formRows,0,1,questionId}',to_jsonb(pg_temp.report_id(24))))),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,formRows,1}','["2"]'::jsonb))),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('revision',1,'draft',
    jsonb_set(bad,'{bindings,0,formRows}','[["texto fixo"]]'::jsonb))),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''create'',%L)',created||jsonb_build_object('id',pg_temp.report_id(48),
    'draft',bad)),'42501');
  calculated_rows:=jsonb_build_array(jsonb_build_array('Isolamento',jsonb_build_object('calculation','insulationAt40C',
    'questionIds',jsonb_build_array(pg_temp.report_id(210),pg_temp.report_id(211)))),
    jsonb_build_array('Desequilíbrio',jsonb_build_object('calculation','copperImbalanceAt25C','required',false,
    'questionIds',jsonb_build_array(pg_temp.report_id(210),pg_temp.report_id(212),pg_temp.report_id(213),pg_temp.report_id(214)))));
  bad:=jsonb_set(draft,'{bindings,0}',(table_source-'questionIds')||jsonb_build_object('formRows',calculated_rows));
  perform pg_temp.report_call(1,'create',created||jsonb_build_object('id',pg_temp.report_id(216),'draft',bad));
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',pg_temp.report_id(216)))
    ->'draft'->'bindings'->0->'formRows'=calculated_rows,'the authored calculation preserves its input order');
  perform pg_temp.report_check(pg_temp.report_call(1,'questions',jsonb_build_object('cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22)))
    @> jsonb_build_array(jsonb_build_object('id',pg_temp.report_id(210),'unit','ceusus')),'the question catalog includes units for calculation inputs');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('id',pg_temp.report_id(216),
    'revision',1,'draft',jsonb_set(bad,'{bindings,0,formRows,0,1,questionIds,1}',to_jsonb(pg_temp.report_id(215))))),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('id',pg_temp.report_id(216),
    'revision',1,'draft',jsonb_set(bad,'{bindings,0,formRows,0,1,questionIds,1}',to_jsonb(pg_temp.report_id(212))))),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||jsonb_build_object('id',pg_temp.report_id(216),
    'revision',1,'draft',jsonb_set(bad,'{bindings,0,formRows,1,1,questionIds,3}',to_jsonb(pg_temp.report_id(213))))),'22023');
  response:=pg_temp.report_call(1,'publish',jsonb_build_object('id',first_id,'revision',1));
  perform pg_temp.report_check(response->>'version'='1','first publication');
  perform pg_temp.report_check(response=pg_temp.report_call(1,'publish',jsonb_build_object('id',first_id,'revision',1)),'publication replay');
  perform pg_temp.report_check(pg_temp.report_call(1,'save',created||jsonb_build_object('revision',1,'title','Nova revisão'))->>'revision'='2','save with revision');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',created||'{"revision":1}'),'PT409');
  perform pg_temp.report_check(pg_temp.report_call(1,'publish',jsonb_build_object('id',first_id,'revision',2))->>'version'='2','second publication');
  perform pg_temp.report_check(pg_temp.report_call(1,'version',jsonb_build_object('id',first_id,'version',1))=draft,'preserved published layout');
  perform pg_temp.report_call(1,'duplicate',jsonb_build_object('id',second_id,'sourceId',first_id,'title','Relatório complementar'));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',second_id,'revision',1));
  assignment:=jsonb_build_object('typeId',type_id,'version',1);
  perform pg_temp.report_call(1,'assign',assignment||jsonb_build_object('id',first_id));
  perform pg_temp.report_call(1,'assign',assignment||jsonb_build_object('id',second_id));
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',first_id))->'assignments'->0->>'version'='1','previous revision remains assigned');
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',second_id))->'assignments'->0->>'type_id'=type_id::text,'multiple templates for one type');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''duplicate'',%L)',jsonb_build_object('id',pg_temp.report_id(42),'sourceId',first_id,'title','Outro')),'PT404');
  response:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30));
  perform pg_temp.report_check(jsonb_array_length(response->'models')=2,'assigned models on actual project type');
  response:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),first_id,true,true);
  perform pg_temp.report_check(response->'model'->>'version'='1','uses the assigned immutable version');
  perform pg_temp.report_check(response->'records'->0->'approved'->>'id'=pg_temp.report_id(32)::text,'exact form version, OS and approved response');
  perform pg_temp.report_check(response->'records'->0->'latest'->>'id'=pg_temp.report_id(35)::text,'newer pending occurrence is visible for review');
  perform pg_temp.report_check(response->'records'->0->'answers'->0->>'answer'='0','zero is preserved');
  perform pg_temp.report_check(jsonb_array_length(response->'photos')=1 and response->'photos'->0->>'id'=pg_temp.report_id(36)::text,'photo from another OS is excluded');
  response:=public.rm_sso_project_report_submitted_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),first_id,true,true,null,false);
  perform pg_temp.report_check(response->'records'->0->'submitted'->>'id'=pg_temp.report_id(35)::text
    and response->'records'->0->'submitted'->>'status'='em_an_lise'
    and response->'records'->0->'answers'->0->>'answer'='11','MCP accepts latest submitted source in review');
  perform pg_temp.report_check(public.rm_sso_project_report_submitted_v1(repeat('9',64),pg_temp.report_context(1),
    pg_temp.report_id(30),first_id,true,true,pg_temp.report_id(32),false)->'records'->0->'answers'->0->>'answer'='0',
    'MCP respects the exact submitted occurrence');
  perform pg_temp.report_check(public.rm_sso_project_report_submitted_v1(repeat('9',64),pg_temp.report_context(1),
    pg_temp.report_id(30),null,true,true,null,true) @> jsonb_build_array(jsonb_build_object('id',pg_temp.report_id(35))),
    'MCP lists completed pending occurrences');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_submitted_v1(%L,pg_temp.report_context(1),%L,%L,true,true,%L,false)',
    repeat('9',64),pg_temp.report_id(30),first_id,pg_temp.report_id(33)),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_submitted_v1(%L,pg_temp.report_context(2),%L,null,true,true,null,true)',
    repeat('9',64),pg_temp.report_id(30)),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_submitted_v1(%L,pg_temp.report_context(1),%L,null,false,true,null,true)',
    repeat('9',64),pg_temp.report_id(30)),'42501');
  response:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),first_id,true,true);
  photo_request:=jsonb_build_array(jsonb_build_object('id',pg_temp.report_id(36),'updated_at',response->'photos'->0->>'updated_at'));
  perform pg_temp.report_check(public.rm_sso_project_report_photo_refs_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),photo_request)->0->>'id'=pg_temp.report_id(36)::text,'exact photo reference');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_photo_refs_v1(%L,pg_temp.report_context(1),%L,%L)',repeat('9',64),pg_temp.report_id(31),photo_request),'PT409');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_photo_refs_v1(%L,pg_temp.report_context(2),%L,%L)',repeat('9',64),pg_temp.report_id(30),photo_request),'PT404');
  photo_request:=jsonb_set(photo_request,'{0,updated_at}',to_jsonb('2000-01-01T00:00:00Z'::text));
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_photo_refs_v1(%L,pg_temp.report_context(1),%L,%L)',repeat('9',64),pg_temp.report_id(30),photo_request),'PT409');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_sources_v1(%L,pg_temp.report_context(2),%L)',repeat('9',64),pg_temp.report_id(30)),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_sources_v1(%L,pg_temp.report_context(1),%L,%L,false,true)',repeat('9',64),pg_temp.report_id(30),first_id),'42501');
end;
$$;
reset role;
insert into public.rm_registros_formulario(id,projeto_id,celula_id,form_id,status,preenchido,revisado,data_revisao,data_conclusao)
values(pg_temp.report_id(38),pg_temp.report_id(30),pg_temp.report_id(20),pg_temp.report_id(22),'aprovado',true,true,
  clock_timestamp()-interval '1 day',clock_timestamp()-interval '1 day');
insert into public.rm_respostas(id,registro_formulario_id,questao_id,resposta)
values(pg_temp.report_id(61),pg_temp.report_id(38),pg_temp.report_id(23),'23');

create function pg_temp.report_occurrence(office integer,project integer,occurrence integer,template integer default null,forms boolean default true)
returns jsonb language sql as $$
  select public.rm_sso_project_report_occurrence_v1(repeat('9',64),pg_temp.report_context(office),pg_temp.report_id(project),
    pg_temp.report_id(occurrence),pg_temp.report_id(template),forms,true);
$$;

set local role authenticated;
select pg_temp.report_deny('select pg_temp.report_occurrence(1,30,38)','42501');
reset role;
set local role service_role;
do $occurrence$
declare
  response jsonb;
begin
  perform pg_temp.report_call(1,'create',jsonb_build_object('id',pg_temp.report_id(42),'title','Fotos da OS','category','fotos',
    'draft','{"definition":{"version":1,"layout":{"schemas":[[{"name":"fotos"}]]}},"bindings":[{"field":"fotos","kind":"gallery","required":true}]}'::jsonb));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',pg_temp.report_id(42),'revision',1));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',pg_temp.report_id(42),'typeId',pg_temp.report_id(21),'version',1));

  response:=pg_temp.report_occurrence(1,30,38);
  perform pg_temp.report_check(jsonb_array_length(response->'models')=2,'catalog restricts models to the exact form and cell');
  perform pg_temp.report_check(jsonb_array_length(pg_temp.report_occurrence(1,30,34)->'models')=0,'different form version never substitutes');
  response:=pg_temp.report_occurrence(1,30,38,40);
  perform pg_temp.report_check(response->'records'->0->'approved'->>'id'=pg_temp.report_id(38)::text
    and response->'records'->0->'latest'->>'id'=pg_temp.report_id(38)::text
    and response->'records'->0->'answers'->0->>'answer'='23','selected occurrence is used even when a newer approved record exists');
  perform pg_temp.report_check(jsonb_array_length(response->'photos')=1,'other model sources remain available');
  perform pg_temp.report_check(public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),
    pg_temp.report_id(40),true,true)->'records'->0->'approved'->>'id'=pg_temp.report_id(32)::text,
    'normal selection still uses the latest approved record');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,38,42)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,34,40)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,35,40)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,33,40)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(2,30,38,40)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,38,null,false)','42501');
end;
$occurrence$;
reset role;

insert into public.rm_equipamentos(id,projeto_id,tipo_equipamento_id,fabricante,modelo,rotacao,grau_ip) values
  (pg_temp.report_id(201),pg_temp.report_id(30),pg_temp.report_id(21),'Fabricante A','Modelo A','1.780 rpm','IP 55'),
  (pg_temp.report_id(202),pg_temp.report_id(31),pg_temp.report_id(21),'Fabricante B','Modelo B','3.560 rpm','IP 56');
update public.rm_projetos set tipo_equipamento_id=null,equipamento_id=pg_temp.report_id(201)
  where id=pg_temp.report_id(30);
update public.rm_projetos set tipo_equipamento_id=null where id=pg_temp.report_id(31);
select pg_temp.report_check(
  public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),null,false,false)->'models'
    @> jsonb_build_array(jsonb_build_object('id',pg_temp.report_id(40))),
  'legacy OS with an explicit primary equipment finds its assigned models');
select pg_temp.report_check(
  pg_temp.report_occurrence(1,30,32,40)->'records'->0->'approved'->>'id'=pg_temp.report_id(32)::text,
  'existing exact occurrence can preview a model assigned through the primary equipment');
select pg_temp.report_check(
  pg_temp.report_occurrence(1,30,32,40)->'project'->'fields'
    @> '{"fabricante":"Fabricante A","modelo":"Modelo A","rotacao":"1.780 rpm","grau_ip":"IP 55",
         "fabricante_modelo":"Fabricante A / Modelo A"}',
  'exact occurrence retains separate nameplate fields and the existing combined binding');
select pg_temp.report_check(
  public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(31),null,false,false)
    ->'project'->'fields' @> '{"fabricante":null,"modelo":null,"rotacao":null,"grau_ip":null}',
  'unlinked equipment does not provide nameplate values');
select pg_temp.report_check(
  public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(31),null,false,false)->'models'='[]'::jsonb,
  'an equipment without the explicit OS pointer cannot select a report type');
select pg_temp.report_check(
  rm_private.report_effective_equipment_type_v1(pg_temp.report_id(22),pg_temp.report_id(21),pg_temp.report_id(1))=pg_temp.report_id(22)
  and rm_private.report_effective_equipment_type_v1(null,pg_temp.report_id(21),pg_temp.report_id(2)) is null,
  'OS classification wins and a fallback type outside the workshop is unavailable');

do $reports$
declare
  model uuid:=pg_temp.report_id(40);project uuid:=pg_temp.report_id(30);created jsonb;claimed jsonb;
  payload jsonb;job_id uuid;old_lease uuid;operation jsonb;sha text:=repeat('7',64);
  path text;composition jsonb;dossier_payload jsonb;dossier jsonb;dossier_id uuid;old_document uuid;
  first_receipt jsonb;second_receipt jsonb;dossier_receipt jsonb;second_id uuid;second_sha text:=repeat('6',64);
  history_scope jsonb:=jsonb_build_object('recordId',pg_temp.report_id(32));
  other_scope jsonb:=jsonb_build_object('recordId',pg_temp.report_id(38));
  history jsonb;
  acceptance jsonb;
  accept_sql text:='select public.rm_sso_project_report_accept_v1(%L,pg_temp.report_context(%s),%L,%L,%L,%L,%L,%L)';
begin
  payload:=jsonb_build_object('modelId',model,'requestId',pg_temp.report_id(80),'digest',repeat('d',64),'version',1,
    'values',jsonb_build_object('medicao',0,'fotos','[]'::jsonb),'sources',jsonb_build_object(
      'medicao',jsonb_build_array(pg_temp.report_id(60)),
      'envio',jsonb_build_array(jsonb_build_object('kind','form','id',pg_temp.report_id(32)))));
  created:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'enqueue',true,true,true,payload);
  job_id:=(created->>'id')::uuid;
  perform pg_temp.report_check(created->>'status'='queued','job is persisted for the type of the primary equipment');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,pg_temp.report_context(1),%L,%L,true,true)',
    repeat('9',64),project,job_id),'PT404');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,true,true,true),'PT404');
  perform pg_temp.report_check(created=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'enqueue',true,true,true,payload),'replay same logical job');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,%L)',
    repeat('9',64),project,'enqueue',jsonb_set(payload,'{digest}',to_jsonb(repeat('0',64)))),'PT409');
  claimed:=public.rm_report_job_claim_v1();
  old_lease:=(claimed->>'lease')::uuid;
  perform pg_temp.report_check(claimed->>'id'=job_id::text and claimed->'values'->>'medicao'='0','worker receives frozen values');
  perform pg_temp.report_check(public.rm_report_job_claim_v1() is null,'claim is exclusive during the lease');
  operation:=jsonb_build_object('jobId',job_id,'lease',old_lease,'sha256',sha,'bytes',321);
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(2),%L,%L,true,true,true,%L)',
    repeat('9',64),project,'verify',operation),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,%L)',
    repeat('9',64),project,'finish',operation),'PT409');
  path:=claimed->>'object_path';
  insert into storage.objects(bucket_id,name,metadata,user_metadata,version)
    values('rm-documentos',path,'{"mimetype":"application/pdf","size":321}',jsonb_build_object('sha256',sha),'fixture');
  update rm_private.project_report_jobs set lease_until=clock_timestamp()-interval '1 second' where id=job_id;
  claimed:=public.rm_report_job_claim_v1();
  perform pg_temp.report_check(claimed->>'id'=job_id::text and (claimed->>'lease')::uuid<>old_lease and claimed->>'object_path'=path,
    'a restart claims the same job and deterministic object with a new lease');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,%L)',
    repeat('9',64),project,'finish',operation),'PT409');
  operation:=jsonb_set(operation,'{lease}',claimed->'lease');
  created:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'finish',true,true,true,operation);
  perform pg_temp.report_check(created->>'status'='succeeded' and created->>'document_id'=job_id::text,'store and publish a single document');
  perform pg_temp.report_check(created=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'finish',true,true,true,operation),
    'repeat acknowledgement does not duplicate the PDF');
  perform pg_temp.report_check((select count(*) from public.rm_documentos where projeto_id=project and id=job_id)=1,'one document in project');
  perform pg_temp.report_deny(format('update public.rm_documentos set nome=%L where id=%L','Outro nome',job_id),'22023');
  perform pg_temp.report_check((select input_values is null and sources->'medicao'->>0=pg_temp.report_id(60)::text
    from rm_private.project_report_jobs where id=job_id),'source identifiers stay in history');
  perform pg_temp.report_check(public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'download',true,true,false,operation)->>'object_path'=path,
    'authorized reader obtains the deterministic private path');
  first_receipt:=public.rm_sso_project_report_receipt_v1(repeat('9',64),pg_temp.report_context(1),project,job_id,true,true);
  perform pg_temp.report_check(not ((first_receipt->'emission')?'object_path') and first_receipt->>'source_digest'=repeat('d',64)
    and first_receipt->'emission'->>'sha256'=sha and first_receipt->'references'=payload->'sources',
    'receipt exposes persisted references and hashes without storage paths or render values');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,pg_temp.report_context(1),%L,%L,false,true)',
    repeat('9',64),project,job_id),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,pg_temp.report_context(1),%L,%L,true,false)',
    repeat('9',64),project,job_id),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,pg_temp.report_context(1),%L,%L,true,true)',
    repeat('9',64),pg_temp.report_id(31),job_id),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,pg_temp.report_context(2),%L,%L,true,true)',
    repeat('9',64),project,job_id),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,false,false,%L)',
    repeat('9',64),project,'download',operation),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,false,%L)',
    repeat('9',64),pg_temp.report_id(31),'download',operation),'PT404');
  perform pg_temp.report_check(not (first_receipt->'emission' ? 'technical_acceptance'),'an issued PDF starts without technical acceptance');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,true,true,false),'42501');
  perform pg_temp.report_deny(format(accept_sql,repeat('0',64),1,project,job_id,sha,true,true,true),'42501');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),2,project,job_id,sha,true,true,true),'PT404');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,pg_temp.report_id(31),job_id,sha,true,true,true),'PT404');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,false,true,true),'PT404');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,true,false,true),'PT404');
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,second_sha,true,true,true),'PT409');
  update storage.objects set user_metadata=jsonb_build_object('sha256',second_sha) where name=path and bucket_id='rm-documentos';
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,true,true,true),'PT409');
  update storage.objects set user_metadata=jsonb_build_object('sha256',sha) where name=path and bucket_id='rm-documentos';
  update public.rm_users set perfil='padr_o' where id=pg_temp.report_id(12);
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,job_id,sha,true,true,true),'42501');
  update public.rm_users set perfil_assinante='{aprovador_supervis_o}' where id=pg_temp.report_id(12);
  acceptance:=public.rm_sso_project_report_accept_v1(repeat('9',64),pg_temp.report_context(1),project,job_id,sha,true,true,true);
  update public.rm_users set perfil='administrador',perfil_assinante='{}' where id=pg_temp.report_id(12);
  perform pg_temp.report_check(acceptance->'technical_acceptance'->>'accepted_by'=pg_temp.report_id(12)::text
    and acceptance->'technical_acceptance'->>'accepted_by_name'='Admin local'
    and acceptance->'technical_acceptance'->>'pdf_sha256'=sha
    and acceptance->'technical_acceptance'->>'source_digest'=first_receipt->>'source_digest'
    and (acceptance->'technical_acceptance'->>'accepted_at')::timestamptz >= (acceptance->>'completed_at')::timestamptz,
    'technical acceptance belongs to the signed-in approver and the exact stored PDF and sources');
  perform pg_temp.report_check(acceptance=public.rm_sso_project_report_accept_v1(repeat('9',64),pg_temp.report_context(1),
    project,job_id,sha,true,true,true),'repeat confirmation preserves the first acceptance');
  perform pg_temp.report_deny(format('update rm_private.project_report_acceptances set pdf_sha256=%L where report_id=%L',second_sha,job_id),'42501');
  first_receipt:=public.rm_sso_project_report_receipt_v1(repeat('9',64),pg_temp.report_context(1),project,job_id,true,true);
  perform pg_temp.report_check(first_receipt->'emission'->'technical_acceptance'=acceptance->'technical_acceptance',
    'downloadable source receipt includes the matching technical acceptance');
  perform pg_temp.report_check(jsonb_array_length(public.rm_sso_project_dossier_sources_v1(repeat('9',64),pg_temp.report_context(1),project,true,true)->'sources')=2,
    'dossier lists only the issued document and the photo of this OS');
  composition:=jsonb_build_array(jsonb_build_object('id',job_id,'source','report','updated_at',created->>'completed_at'));
  perform pg_temp.report_check(
    public.rm_sso_project_dossier_sources_v1(repeat('9',64),pg_temp.report_context(1),project,true,true,composition)
      ->'sources'->0->'reference'->>'object_path'=path,'dossier selects the exact revision and private report object');
  perform pg_temp.report_deny(format('select public.rm_sso_project_dossier_sources_v1(%L,pg_temp.report_context(1),%L,true,true,%L)',
    repeat('9',64),pg_temp.report_id(31),composition),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_dossier_sources_v1(%L,pg_temp.report_context(2),%L,true,true,%L)',
    repeat('9',64),project,composition),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_dossier_sources_v1(%L,pg_temp.report_context(1),%L,true,false,%L)',
    repeat('9',64),project,composition),'PT404');
  old_document:=job_id;
  dossier_payload:=jsonb_build_object('requestId',pg_temp.report_id(81),'digest',repeat('b',64),'selection',composition,
    'manifest',jsonb_build_array((composition->0)||jsonb_build_object('sha256',sha,'mime','application/pdf')),
    'projectVersion',(select updated_at from public.rm_projetos where id=project));
  dossier:=public.rm_sso_project_dossier_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'enqueue',true,true,true,dossier_payload);
  dossier_id:=(dossier->>'id')::uuid;
  perform pg_temp.report_check(dossier->>'category'='dossie' and dossier->>'revision'='1' and dossier->>'status'='queued','dossier has independent revision');
  perform pg_temp.report_check(dossier=public.rm_sso_project_dossier_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'enqueue',
    true,true,true,dossier_payload),'dossier submission is idempotent');
  claimed:=public.rm_report_job_claim_v1();
  path:=claimed->>'object_path';
  old_lease:=(claimed->>'lease')::uuid;
  perform pg_temp.report_check(claimed->>'id'=dossier_id::text and claimed->'definition'='null'::jsonb
    and claimed->'values'->'manifest'->0->>'id'=old_document::text,'worker receives dossier frozen source manifest');
  insert into storage.objects(bucket_id,name,metadata,user_metadata,version)
    values('rm-documentos',path,'{"mimetype":"application/pdf","size":321}',jsonb_build_object('sha256',sha),'dossier fixture');
  update rm_private.project_report_jobs set lease_until=clock_timestamp()-interval '1 second' where id=dossier_id;
  claimed:=public.rm_report_job_claim_v1();
  perform pg_temp.report_check((claimed->>'lease')::uuid<>old_lease and claimed->>'object_path'=path,'dossier is recovered with the same path after interruption');
  operation:=jsonb_build_object('jobId',dossier_id,'lease',claimed->>'lease','sha256',sha,'bytes',321);
  dossier:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'finish',true,true,true,operation);
  perform pg_temp.report_check(dossier->>'status'='succeeded' and dossier=public.rm_sso_project_report_jobs_v1(
    repeat('9',64),pg_temp.report_context(1),project,'finish',true,true,true,operation),'dossier finalization remains idempotent');
  perform pg_temp.report_check((select tipo_documento='Dossiê técnico' and documentos_origem_ids=array[old_document]
    from public.rm_documentos where id=dossier_id),'published dossier points to exact source document');
  perform pg_temp.report_check(jsonb_array_length(public.rm_sso_project_dossier_sources_v1(repeat('9',64),pg_temp.report_context(1),project,true,true)->'sources')=2,
    'compiled dossier does not appear as a recursive source');
  dossier_receipt:=public.rm_sso_project_report_receipt_v1(repeat('9',64),pg_temp.report_context(1),project,dossier_id,true,true);
  perform pg_temp.report_deny(format(accept_sql,repeat('9',64),1,project,dossier_id,sha,true,true,true),'PT404');
  perform pg_temp.report_check(not ((dossier_receipt->'references')?'cover')
    and dossier_receipt->'references'->'items'->0->>'id'=old_document::text
    and dossier_receipt->'references'->'items'->0->>'sha256'=sha,
    'dossier receipt identifies the exact older PDF in order with its hash');

  payload:=payload||jsonb_build_object('requestId',pg_temp.report_id(82),'digest',repeat('c',64),
    'sources',jsonb_build_object('medicao',jsonb_build_array(pg_temp.report_id(61)),
      'envio',jsonb_build_array(jsonb_build_object('kind','form','id',pg_temp.report_id(38)))));
  created:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'enqueue',true,true,true,payload);
  second_id:=(created->>'id')::uuid;
  claimed:=public.rm_report_job_claim_v1();
  insert into storage.objects(bucket_id,name,metadata,user_metadata,version)
    values('rm-documentos',claimed->>'object_path','{"mimetype":"application/pdf","size":321}',jsonb_build_object('sha256',second_sha),'fixture');
  perform public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'finish',true,true,true,
    jsonb_build_object('jobId',second_id,'lease',claimed->>'lease','sha256',second_sha,'bytes',321));
  second_receipt:=public.rm_sso_project_report_receipt_v1(repeat('9',64),pg_temp.report_context(1),project,second_id,true,true);
  perform pg_temp.report_check(second_receipt->'emission'->>'revision'='2' and second_receipt->'emission'->>'sha256'=second_sha
    and second_receipt->'references'=payload->'sources' and second_receipt->>'source_digest'=repeat('c',64)
    and not (second_receipt->'emission' ? 'technical_acceptance'),
    'a revised PDF keeps its own source receipt and requires its own acceptance');
  perform pg_temp.report_check(first_receipt=public.rm_sso_project_report_receipt_v1(repeat('9',64),pg_temp.report_context(1),
    project,old_document,true,true) and dossier_receipt=public.rm_sso_project_report_receipt_v1(repeat('9',64),
    pg_temp.report_context(1),project,dossier_id,true,true),
    'reissuing leaves the original PDF hash, recorded sources, acceptance and dossier selection intact');
  perform pg_temp.report_check(public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,
    'download',true,true,false,jsonb_build_object('jobId',old_document))->>'object_path'
     =rm_private.project_report_job_path_v1(project,old_document),'the previous PDF remains available through its original private path');
  history:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'list',true,true,false,'{}');
  perform pg_temp.report_check(jsonb_array_length(history)=3,'the OS history retains both revisions and the dossier');
  history:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'list',true,true,false,history_scope);
  perform pg_temp.report_check(jsonb_array_length(history)=1 and history->0->>'id'=old_document::text
    and history->0->'technical_acceptance'=acceptance->'technical_acceptance',
    'occurrence history retains its issued PDF and acceptance after another occurrence is issued');
  history:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'list',true,true,false,other_scope);
  perform pg_temp.report_check(jsonb_array_length(history)=1 and history->0->>'id'=second_id::text,
    'occurrence history excludes the older PDF and the dossier for the other occurrence');
  history:=public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'list',true,true,false,
    other_scope||jsonb_build_object('before',history->0->>'created_at','beforeId',second_id));
  perform pg_temp.report_check(history='[]','historical pagination stays within the selected occurrence');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,false,%L)',
    repeat('9',64),project,'list',jsonb_build_object('recordId',pg_temp.report_id(33))),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(2),%L,%L,true,true,false,%L)',
    repeat('9',64),project,'list',history_scope),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,false,true,false,%L)',
    repeat('9',64),project,'list',history_scope),'42501');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_jobs_v1(%L,pg_temp.report_context(1),%L,%L,true,true,true,%L)',
    repeat('9',64),project,'retry',other_scope||jsonb_build_object('jobId',old_document)),'PT404');
  perform pg_temp.report_check(public.rm_sso_project_report_jobs_v1(repeat('9',64),pg_temp.report_context(1),project,'retry',
    true,true,true,history_scope||jsonb_build_object('jobId',old_document))->>'status'='succeeded','correct occurrence preserves idempotent retry');
end;
$reports$;
do $references$
declare
  request jsonb;
  path text:='mobile-oficina/'||pg_temp.report_id(1)::text||'/'||pg_temp.report_id(38)::text||'/'||pg_temp.report_id(39)::text||'.jpg';
begin
  insert into rm_private.mobile_workshop_uploads(id,submission_id,workshop_id,project_id,operation,auth_user_id,operator_id,
    intent_sha256,kind,mime_type,byte_size,content_sha256,object_path,stored_at)
  values(pg_temp.report_id(39),pg_temp.report_id(38),pg_temp.report_id(1),pg_temp.report_id(31),'rm_record_cell_photo_v1',
    pg_temp.report_id(11),pg_temp.report_id(12),repeat('1',64),'photo','image/jpeg',321,repeat('2',64),path,clock_timestamp());
  update public.rm_fotos set foto_url='https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||path
    where id=pg_temp.report_id(36);
  select jsonb_build_array(jsonb_build_object('id',id,'updated_at',updated_at)) into request
    from public.rm_fotos where id=pg_temp.report_id(36);
  perform pg_temp.report_check(
    public.rm_sso_project_report_photo_refs_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),request)->0->'file'='null'::jsonb,
    'native photo from another OS cannot be read through a copied URL');
  update public.rm_fotos set foto_url='https://fixture.test/local-b.jpg' where id=pg_temp.report_id(36);
  select jsonb_build_array(jsonb_build_object('id',id,'updated_at',updated_at)) into request
    from public.rm_fotos where id=pg_temp.report_id(36);
  perform pg_temp.report_check(
    public.rm_sso_project_report_photo_refs_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),request)->0->'file'='null'::jsonb,
    'legacy photo from another OS cannot be read through a copied URL');
end;
$references$;
select pg_temp.report_deny('update rm_private.report_template_versions set title=''Reescrito''','42501');
select pg_temp.report_check(not has_function_privilege('anon','public.rm_sso_project_report_receipt_v1(text,jsonb,uuid,uuid,boolean,boolean)','execute')
  and not has_function_privilege('authenticated','public.rm_sso_project_report_receipt_v1(text,jsonb,uuid,uuid,boolean,boolean)','execute')
  and has_function_privilege('service_role','public.rm_sso_project_report_receipt_v1(text,jsonb,uuid,uuid,boolean,boolean)','execute'),
  'only the portal can request persisted receipts from the database');
select 'catalog report SQL passed' as proof;
select pg_temp.report_check(not has_function_privilege('anon','public.rm_sso_project_report_accept_v1(text,jsonb,uuid,uuid,text,boolean,boolean,boolean)','execute')
  and not has_function_privilege('authenticated','public.rm_sso_project_report_accept_v1(text,jsonb,uuid,uuid,text,boolean,boolean,boolean)','execute')
  and has_function_privilege('service_role','public.rm_sso_project_report_accept_v1(text,jsonb,uuid,uuid,text,boolean,boolean,boolean)','execute')
  and not has_table_privilege('service_role','rm_private.project_report_acceptances','insert'),
  'only the authenticated portal flow can write acceptance');
insert into public.rm_respostas (id,bubble_id,registro_formulario_id,questao_id,tag,tipo,resposta,sync_source) values
  (pg_temp.report_id(230),'legacy-current',pg_temp.report_id(32),null,'{{ohmica_desequilibrio}}','texto_curto','0,41','bubble'),
  (pg_temp.report_id(231),'legacy-selected',pg_temp.report_id(38),null,' {{OHMICA_DESEQUILIBRIO}} ','texto_curto','0,14','etl'),
  (pg_temp.report_id(232),'legacy-other-order',pg_temp.report_id(33),null,'{{ohmica_desequilibrio}}','texto_curto','0,71','bubble'),
  (pg_temp.report_id(233),'legacy-other-version',pg_temp.report_id(34),null,'{{versao_diferente}}','texto_curto','0,34','bubble'),
  (pg_temp.report_id(234),'legacy-pending',pg_temp.report_id(35),null,'{{pendente}}','texto_curto','0,35','bubble'),
  (pg_temp.report_id(235),'legacy-not-requested',pg_temp.report_id(38),null,'{{outra_resposta}}','texto_curto','0,38','bubble'),
  (pg_temp.report_id(183001),'legacy-alias-approved',pg_temp.report_id(32),null,'{{ohmica_desiquilibrio}}','texto_curto','0,41','bubble'),
  (pg_temp.report_id(183002),'legacy-alias-submitted',pg_temp.report_id(35),null,'{{ohmica_desiquilibrio}}','texto_curto','N/A','bubble');

set local role service_role;
do $historical$
declare
  model_id uuid:=pg_temp.report_id(236);
  draft jsonb;
  payload jsonb;
  record_answers jsonb;
begin
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"ensaios"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','ensaios','kind','measurements','required',true,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),
      'formRows','[["legacyTag",{"legacyTag":"ohmica_desequilibrio"}]]'::jsonb)));
  payload:=jsonb_build_object('id',model_id,'title','Ensaio histórico','category','ensaios','draft',draft);
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''create'',%L)',jsonb_set(payload,
    '{draft,bindings,0,formRows,0,1,legacyTag}','"versao_diferente"')),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''create'',%L)',jsonb_set(payload,
    '{draft,bindings,0,formRows,0,1,legacyTag}','"pendente"')),'42501');
  perform pg_temp.report_call(1,'create',payload);
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model_id,'revision',1));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',model_id,'typeId',pg_temp.report_id(21),'version',1));

  record_answers:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),model_id,true,true)
    ->'records'->0->'answers';
  perform pg_temp.report_check(jsonb_array_length(record_answers)=2 and record_answers @>
    '[{"legacy_tag":"ohmica_desequilibrio","answer":"0,41","question_id":null}]','default sources use the latest approved legacy snapshot');
  record_answers:=pg_temp.report_occurrence(1,30,38,236)->'records'->0->'answers';
  perform pg_temp.report_check(jsonb_array_length(record_answers)=2 and record_answers @>
    '[{"legacy_tag":"ohmica_desequilibrio","answer":"0,14","question_id":null}]','selected occurrence uses only its requested legacy snapshot');
  record_answers:=pg_temp.report_occurrence(1,30,38,40)->'records'->0->'answers';
  perform pg_temp.report_check(jsonb_array_length(record_answers)=1 and not (record_answers->0 ? 'legacy_tag'),
    'other templates continue to receive linked answers only');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(2,30,38,236)','PT404');
  payload:=payload||jsonb_build_object('revision',1);
  draft:=jsonb_set(draft,'{bindings,0,formRows,0,1,legacyAliases}','["versao_diferente"]');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',payload||jsonb_build_object('draft',draft)),'42501');
  draft:=jsonb_set(draft,'{bindings,0,formRows,0,1,legacyAliases}','["ohmica_desiquilibrio"]');
  perform pg_temp.report_call(1,'save',payload||jsonb_build_object('draft',draft));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model_id,'revision',2));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',model_id,'typeId',pg_temp.report_id(21),'version',2));
  record_answers:=public.rm_sso_project_report_submitted_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),model_id,
    true,true,pg_temp.report_id(35),false)->'records'->0->'answers';
  perform pg_temp.report_check(record_answers @> '[{"legacy_tag":"ohmica_desiquilibrio","answer":"N/A"}]',
    'the alias is read only from the selected submitted occurrence and keeps its own tag');
end;
$historical$;
reset role;

insert into public.rm_celula_tipos_equipamento(id,celula_id,tipo_equipamento_id)
  values(pg_temp.report_id(237),pg_temp.report_id(20),pg_temp.report_id(21));
insert into public.rm_celula_form_tipos_equipamento(id,celula_tipo_equipamento_id,form_id)
  values(pg_temp.report_id(238),pg_temp.report_id(237),pg_temp.report_id(22));

do $technical_publication$
declare
  model_id uuid:=pg_temp.report_id(239);
  basis uuid:=pg_temp.report_id(30);
  approved uuid:=pg_temp.report_id(38);
  office uuid:=pg_temp.report_id(1);
  equipment uuid:=pg_temp.report_id(21);
  import_hash text:=repeat('2',64);
  preview_hash text:=repeat('3',64);
  draft jsonb;
  source text;
  review_hash text;
  receipt jsonb;
  details jsonb;
  call_sql text:='select rm_private.report_publish_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L)';
  signature text:='rm_private.report_publish_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)';
  followup_source text;
  followup_hash text;
  followup_preview text:=repeat('8',64);
  followup_receipt jsonb;
  followup_sql text:='select rm_private.report_publish_reviewed_legacy_followup_v1(%L,%L,%L,%L,%L,%L,%L,%L)';
  followup_signature text:='rm_private.report_publish_reviewed_legacy_followup_v1(uuid,uuid,uuid,uuid,text,text,text,text)';
begin
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"ensaio"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('kind','answer','field','ensaio','required',false,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23))));
  insert into rm_private.report_catalog_legacy_imports(template_id,workshop_id,equipment_type_id,source_sha256,technical_actor)
    values(model_id,office,equipment,import_hash,session_user);
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,legacy_import_id,creation_fingerprint)
    values(model_id,office,'Modelo legado revisado','ensaios',draft,model_id,decode(import_hash,'hex'));
  source:=jsonb_build_object('id',model_id,'title','Modelo legado revisado','category','ensaios','workshop','BMA','formatVersion',1,
    'draft',jsonb_set(draft,'{bindings,0,required}','true'))::text;
  review_hash:=encode(sha256(convert_to(source,'UTF8')),'hex');

  perform pg_temp.report_check(not has_function_privilege('anon',signature,'execute')
    and not has_function_privilege('authenticated',signature,'execute') and not has_function_privilege('service_role',signature,'execute'),
    'the reviewed publication uses the database owner privilege');
  perform pg_temp.report_deny(format(call_sql,office,equipment,basis,approved,import_hash,review_hash,preview_hash,source||' '),'22023');
  perform pg_temp.report_deny(format(call_sql,pg_temp.report_id(2),equipment,basis,approved,import_hash,review_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(call_sql,office,pg_temp.report_id(299),basis,approved,import_hash,review_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(call_sql,office,equipment,basis,pg_temp.report_id(35),import_hash,review_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(call_sql,office,equipment,basis,pg_temp.report_id(33),import_hash,review_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(call_sql,office,equipment,basis,pg_temp.report_id(34),import_hash,review_hash,preview_hash,source),'PT404');

  receipt:=rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,basis,approved,import_hash,review_hash,preview_hash,source);
  perform pg_temp.report_check(receipt->>'replayed'='false' and receipt->>'technical_actor'=session_user::text
    and receipt->>'checked_record_id'=approved::text and receipt->>'preview_sha256'=preview_hash,'the receipt identifies the review and technical executor');
  perform pg_temp.report_check((select previous_draft=draft from rm_private.report_catalog_legacy_publications where template_id=model_id),
    'the original imported draft is archived');
  perform pg_temp.report_deny(format('delete from rm_private.report_catalog_legacy_publications where template_id=%L',model_id),'42501');
  perform pg_temp.report_deny(format(call_sql,office,equipment,basis,approved,import_hash,review_hash,repeat('4',64),source),'PT409');

  details:=pg_temp.report_call(1,'detail',jsonb_build_object('id',model_id));
  perform pg_temp.report_check(details->>'revision'='2' and details->'versions'->0->>'version'='1'
    and details->'assignments'->0->>'type_id'=equipment::text,'the normal catalog reads the reviewed draft, version and assignment');
  perform pg_temp.report_check(pg_temp.report_occurrence(1,30,38,239)->'blueprint'=source::jsonb->'draft',
    'the exact-form preview resolves the same immutable reviewed blueprint');
  followup_source:=jsonb_set(jsonb_set(source::jsonb,'{draft,definition,layout,schemas,0,1}',
    '{"name":"ordem_servico_atual"}'),'{draft,bindings,1}',
    '{"kind":"project","field":"ordem_servico_atual","key":"ordem_servico","required":true}')::text;
  followup_hash:=encode(sha256(convert_to(followup_source,'UTF8')),'hex');
  perform pg_temp.report_check(not has_function_privilege('anon',followup_signature,'execute')
    and not has_function_privilege('authenticated',followup_signature,'execute')
    and not has_function_privilege('service_role',followup_signature,'execute'), 'the follow-up is database owner only');
  perform pg_temp.report_deny(format(followup_sql,office,equipment,basis,approved,review_hash,followup_hash,followup_preview,followup_source||' '),'22023');
  perform pg_temp.report_deny(format(followup_sql,pg_temp.report_id(2),equipment,basis,approved,review_hash,followup_hash,followup_preview,followup_source),'PT404');
  perform pg_temp.report_deny(format(followup_sql,office,equipment,basis,approved,import_hash,followup_hash,followup_preview,followup_source),'PT404');
  perform pg_temp.report_deny(format(followup_sql,office,equipment,basis,pg_temp.report_id(35),review_hash,followup_hash,followup_preview,followup_source),'PT404');
  perform pg_temp.report_deny(format(followup_sql,office,equipment,basis,pg_temp.report_id(34),review_hash,followup_hash,followup_preview,followup_source),'PT404');

  followup_receipt:=rm_private.report_publish_reviewed_legacy_followup_v1(office,equipment,basis,approved,review_hash,followup_hash,followup_preview,followup_source);
  perform pg_temp.report_check(followup_receipt->>'replayed'='false' and followup_receipt->>'technical_actor'=session_user::text
    and followup_receipt->>'checked_record_id'=approved::text and followup_receipt->>'preview_sha256'=followup_preview,
    'the follow-up records its exact review and technical executor');
  perform pg_temp.report_deny(format('delete from rm_private.report_catalog_legacy_followups where template_id=%L',model_id),'42501');
  perform pg_temp.report_deny(format(followup_sql,office,equipment,basis,approved,review_hash,followup_hash,repeat('9',64),followup_source),'PT409');
  perform pg_temp.report_check((select v.definition=source::jsonb->'draft' from rm_private.report_template_versions v
    where v.template_id=model_id and v.version=1),'the first published version remains immutable');
  details:=pg_temp.report_call(1,'detail',jsonb_build_object('id',model_id));
  perform pg_temp.report_check(details->>'revision'='3' and details->'versions'->0->>'version'='2'
    and details->'assignments'->0->>'version'='2','the catalog exposes the second version in the original scope');
  perform pg_temp.report_check(pg_temp.report_occurrence(1,30,38,239)->'blueprint'=followup_source::jsonb->'draft',
    'the selected occurrence resolves the follow-up blueprint');

  perform pg_temp.report_call(1,'save',jsonb_build_object('id',model_id,'revision',3,'title','Revisão humana','draft',draft));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model_id,'revision',4));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',model_id,'typeId',equipment,'version',3));
  perform pg_temp.report_check(rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,basis,approved,import_hash,review_hash,preview_hash,source)
    =receipt||'{"replayed":true}'::jsonb,'replay preserves the technical receipt');
  perform pg_temp.report_check(rm_private.report_publish_reviewed_legacy_followup_v1(office,equipment,basis,approved,review_hash,followup_hash,followup_preview,followup_source)
    =followup_receipt||'{"replayed":true}'::jsonb,'follow-up replay preserves the technical receipt');
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',model_id))->'assignments'->0->>'version'='3',
    'technical replays preserve subsequent administrative assignment');
end;
$technical_publication$;

insert into public.rm_users(id,nome,perfil) values(pg_temp.report_id(241),'Revisor local da ocorrência','padr_o');
update public.rm_registros_formulario set user_revisao_id=case when id=pg_temp.report_id(32) then pg_temp.report_id(12) else pg_temp.report_id(241) end
  where id in(pg_temp.report_id(32),pg_temp.report_id(38));

set local role service_role;
do $form_reviewer$
declare
  model_id uuid:=pg_temp.report_id(240);
  payload jsonb;
  reviewed jsonb;
begin
  payload:=jsonb_build_object('id',model_id,'title','Ficha com revisor','category','outro','draft',jsonb_build_object(
    'definition','{"version":1,"layout":{"schemas":[[{"name":"revisor"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','revisor','kind','answer','required',true,'formField','reviewer',
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22)))));
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''create'',%L)',jsonb_set(payload,
    '{draft,bindings,0,formField}','"approver"')),'22023');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''create'',%L)',jsonb_set(payload,
    '{draft,bindings,0,questionId}',to_jsonb(pg_temp.report_id(23)))),'22023');
  perform pg_temp.report_call(1,'create',payload);
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model_id,'revision',1));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',model_id,'typeId',pg_temp.report_id(21),'version',1));
  reviewed:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.report_context(1),pg_temp.report_id(30),model_id,true,true)
    ->'records'->0->'approved';
  perform pg_temp.report_check(reviewed->'reviewer'->>'id'=pg_temp.report_id(12)::text,'the latest approved submission includes its reviewer');
  reviewed:=pg_temp.report_occurrence(1,30,38,240)->'records'->0->'approved';
  perform pg_temp.report_check(reviewed->'reviewer'->>'id'=pg_temp.report_id(241)::text
    and reviewed->'reviewer'->>'name'='Revisor local da ocorrência','the chosen approved submission keeps its distinct reviewer');
  perform pg_temp.report_check(not (pg_temp.report_occurrence(1,30,38,40)->'records'->0->'approved' ? 'reviewer'),
    'an unrelated template receives no reviewer metadata');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(2,30,38,240)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,38,240,false)','42501');
end;
$form_reviewer$;
reset role;

do $technical_draft$
declare
  model_id uuid:=pg_temp.report_id(242);
  office uuid:=pg_temp.report_id(1);
  equipment uuid:=pg_temp.report_id(21);
  basis uuid:=pg_temp.report_id(30);
  approved uuid:=pg_temp.report_id(38);
  original_hash text:=repeat('5',64);
  staged_preview_hash text:=repeat('6',64);
  emission_preview_hash text:=repeat('7',64);
  editable_draft jsonb;
  revised_draft jsonb;
  envelope text;
  revised_hash text;
  edited text;
  receipt jsonb;
  details jsonb;
  stage_sql text:='select rm_private.report_stage_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L)';
  publish_sql text:='select rm_private.report_publish_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L)';
  signature text:='rm_private.report_stage_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,text,text,text,text)';
begin
  editable_draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"ensaio"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('kind','answer','field','ensaio','required',false,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23))));
  revised_draft:=jsonb_set(editable_draft,'{bindings,0,required}','true');
  envelope:=jsonb_build_object('id',model_id,'title','Modelo legado em revisão','category','ensaios','workshop','BMA',
    'formatVersion',1,'draft',revised_draft)::text;
  revised_hash:=encode(sha256(convert_to(envelope,'UTF8')),'hex');
  insert into rm_private.report_catalog_legacy_imports(template_id,workshop_id,equipment_type_id,source_sha256,technical_actor)
    values(model_id,office,equipment,original_hash,session_user);
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,legacy_import_id,creation_fingerprint)
    values(model_id,office,'Modelo legado em revisão','ensaios',editable_draft,model_id,decode(original_hash,'hex'));

  perform pg_temp.report_check(not has_function_privilege('anon',signature,'execute')
    and not has_function_privilege('authenticated',signature,'execute') and not has_function_privilege('service_role',signature,'execute')
    and not has_table_privilege('service_role','rm_private.report_catalog_legacy_draft_reviews','select'),
    'the revision and its receipt remain private to the database owner');
  perform pg_temp.report_deny(format(stage_sql,office,equipment,basis,approved,original_hash,revised_hash,staged_preview_hash,envelope||' '),'22023');
  perform pg_temp.report_deny(format(stage_sql,pg_temp.report_id(2),equipment,basis,approved,original_hash,revised_hash,staged_preview_hash,envelope),'PT404');
  perform pg_temp.report_deny(format(stage_sql,office,equipment,basis,pg_temp.report_id(35),original_hash,revised_hash,staged_preview_hash,envelope),'PT404');

  delete from public.rm_celula_form_tipos_equipamento where id=pg_temp.report_id(238);
  receipt:=rm_private.report_stage_reviewed_legacy_draft_v1(office,equipment,basis,approved,original_hash,revised_hash,staged_preview_hash,envelope);
  perform pg_temp.report_check(receipt->>'replayed'='false' and receipt->>'draft_revision'='2'
    and receipt->>'technical_actor'=session_user::text and receipt->>'checked_record_id'=approved::text,'the review receipt attributes the revision');
  perform pg_temp.report_deny(format(publish_sql,office,equipment,basis,approved,original_hash,revised_hash,emission_preview_hash,envelope),'PT404');
  insert into public.rm_celula_form_tipos_equipamento(id,celula_tipo_equipamento_id,form_id)
    values(pg_temp.report_id(238),pg_temp.report_id(237),pg_temp.report_id(22));
  perform pg_temp.report_check((select previous_draft=editable_draft and reviewed_draft=revised_draft
    from rm_private.report_catalog_legacy_draft_reviews where template_id=model_id),'both blueprints are retained');
  perform pg_temp.report_deny(format('update rm_private.report_catalog_legacy_draft_reviews set preview_sha256=%L where template_id=%L',
    emission_preview_hash, model_id),'42501');
  details:=pg_temp.report_call(1,'detail',jsonb_build_object('id',model_id));
  perform pg_temp.report_check(details->>'revision'='2' and details->'draft'=revised_draft
    and details->'versions'='[]'::jsonb and details->'assignments'='[]'::jsonb,'the editor reads the revision without making it selectable for issue');
  perform pg_temp.report_deny(format('select pg_temp.report_call(2,''detail'',%L)',jsonb_build_object('id',model_id)),'PT404');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',jsonb_build_object('id',model_id,
    'revision',1,'title','Alteração concorrente','draft',editable_draft)),'PT409');
  perform pg_temp.report_check(rm_private.report_stage_reviewed_legacy_draft_v1(office,equipment,basis,approved,original_hash,
    revised_hash,staged_preview_hash,envelope)=receipt||'{"replayed":true}'::jsonb,'a retry keeps the exact revision');

  edited:=jsonb_set(envelope::jsonb,'{draft,bindings,0,required}','false')::text;
  perform pg_temp.report_deny(format(publish_sql,office,equipment,basis,approved,original_hash,
    encode(sha256(convert_to(edited,'UTF8')),'hex'),emission_preview_hash,edited),'PT409');
  receipt:=rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,basis,approved,original_hash,revised_hash,emission_preview_hash,envelope);
  perform pg_temp.report_check(receipt->>'draft_revision'='2' and receipt->>'preview_sha256'=emission_preview_hash
    and (select previous_draft=editable_draft from rm_private.report_catalog_legacy_publications where template_id=model_id),
    'publication uses a fresh preview and retains the pre-review draft');
  perform pg_temp.report_check(pg_temp.report_occurrence(1,30,38,242)->'blueprint'=revised_draft,
    'the official occurrence resolves the same reviewed content after publication');
end;
$technical_draft$;

do $reviewed_historical_occurrence$
declare
  model_id uuid:=pg_temp.report_id(247);
  office uuid:=pg_temp.report_id(1);
  equipment uuid:=pg_temp.report_id(21);
  project uuid:=pg_temp.report_id(30);
  reviewed_record uuid:=pg_temp.report_id(38);
  import_hash text:=repeat('8',64);
  preview_hash text:=repeat('a',64);
  draft jsonb;
  revised jsonb;
  envelope text;
  review_hash text;
  receipt jsonb;
  publish_sql text:='select rm_private.report_publish_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L)';
begin
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"teste"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('kind','answer','field','teste','required',false,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23))));
  revised:=jsonb_set(draft,'{bindings,0,required}','true');
  envelope:=jsonb_build_object('id',model_id,'title','Relatório histórico revisado','category','ensaios','workshop','BMA',
    'formatVersion',1,'draft',revised)::text;
  review_hash:=encode(sha256(convert_to(envelope,'UTF8')),'hex');

  insert into rm_private.report_catalog_legacy_imports(template_id,workshop_id,equipment_type_id,source_sha256,technical_actor)
    values(model_id,office,equipment,import_hash,session_user);
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,legacy_import_id,creation_fingerprint)
    values(model_id,office,'Relatório histórico revisado','ensaios',draft,model_id,decode(import_hash,'hex'));
  delete from public.rm_celula_form_tipos_equipamento where id=pg_temp.report_id(238);
  perform pg_temp.report_deny(format(publish_sql,office,equipment,project,reviewed_record,import_hash,review_hash,preview_hash,envelope),'PT404');

  perform rm_private.report_stage_reviewed_legacy_draft_v1(office,equipment,project,reviewed_record,import_hash,review_hash,preview_hash,envelope);
  perform pg_temp.report_deny(format(publish_sql,office,equipment,project,reviewed_record,import_hash,review_hash,repeat('b',64),envelope),'PT404');
  perform pg_temp.report_deny(format(publish_sql,office,equipment,project,pg_temp.report_id(32),import_hash,review_hash,preview_hash,envelope),'PT404');
  perform pg_temp.report_deny(format(publish_sql,pg_temp.report_id(2),equipment,project,reviewed_record,
    import_hash,review_hash,preview_hash,envelope),'PT404');

  receipt:=rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,project,reviewed_record,
    import_hash,review_hash,preview_hash,envelope);
  perform pg_temp.report_check(receipt->>'version'='1' and receipt->>'checked_record_id'=reviewed_record::text
    and receipt->>'checked_project_id'=project::text and receipt->>'preview_sha256'=preview_hash,
    'the historical publication accepts the exact reviewed source and preview');
  perform pg_temp.report_check(not exists(select 1 from public.rm_celula_form_tipos_equipamento where id=pg_temp.report_id(238)),
    'publishing a historical occurrence does not restore its form route');
  perform pg_temp.report_check(pg_temp.report_occurrence(1,30,38,247)->'blueprint'=revised
    and pg_temp.report_occurrence(1,30,38,247)->'records'->0->'approved'->>'id'=reviewed_record::text,
    'the portal still resolves the explicitly approved occurrence of the historical form');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(2,30,38,247)','PT404');
  perform pg_temp.report_deny('select pg_temp.report_occurrence(1,30,38,247,false)','42501');
end;
$reviewed_historical_occurrence$;

do $stage_sources$
declare
  office uuid:=pg_temp.report_id(1);
  origin uuid:=pg_temp.report_id(20);
  destination uuid:=pg_temp.report_id(311);
  foreign_cell uuid:=pg_temp.report_id(312);
  allocation uuid:=pg_temp.report_id(313);
  decision uuid:=pg_temp.report_id(314);
  project uuid:=pg_temp.report_id(30);
  model uuid:=pg_temp.report_id(315);
  session_hash text:=repeat('9',64);
  ctx jsonb:=pg_temp.report_context(1)||'{"reportApprovalsRead":true}';
  draft jsonb;
  chosen jsonb;
  snapshot jsonb;
  start_job jsonb;
  job jsonb;
  job_id uuid;
  claim jsonb;
  finish jsonb;
  selection jsonb;
  dossier jsonb;
  sha text:=repeat('5',64);
  source_sql text:='select public.rm_sso_project_report_sources_v1(%L,%L,%L,%L,true,true)';
  job_sql text:='select public.rm_sso_project_report_jobs_v1(%L,%L,%L,%L,true,true,true,%L)';
begin
  insert into public.rm_celulas(id,nome) values(destination,'Ensaio parcial local'),(foreign_cell,'Célula de outra oficina');
  insert into rm_private.workshop_cell_ownership(cell_id,workshop_id) values(destination,office),(foreign_cell,pg_temp.report_id(2));
  insert into public.rm_celulas_projeto(id,projeto_id,celula_id,retirada) values(allocation,project,origin,false);
  insert into public.rm_aprovacoes_etapas(id,projeto_id,celula_origem_id,celula_destino_id,status,ativo,
    aprovado_por_id,data_aprovacao)
    values(decision,project,origin,destination,'aprovado',true,pg_temp.report_id(12),clock_timestamp());
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"etapa"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','etapa','kind','stageApproval','required',true,
      'cellId',origin,'destinationCellId',destination)));
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',office,
    jsonb_set(draft,'{bindings,0,destinationCellId}',to_jsonb(foreign_cell))),'42501');
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',office,
    jsonb_set(draft,'{bindings,0,destinationCellId}',to_jsonb(origin))),'22023');
  perform pg_temp.report_call(1,'create',jsonb_build_object('id',model,'title','Aprovação de etapa local','category','outro','draft',draft));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model,'revision',1));
  perform pg_temp.report_call(1,'assign',jsonb_build_object('id',model,'version',1,'typeId',pg_temp.report_id(21)));
  perform pg_temp.report_deny(format(source_sql,session_hash,pg_temp.report_context(1),project,model),'42501');
  perform pg_temp.report_deny(format(source_sql,session_hash,pg_temp.report_context(2)||'{"reportApprovalsRead":true}',project,model),'PT404');
  snapshot:=public.rm_sso_project_report_sources_v1(session_hash,ctx,project,model,true,true)->'stageApprovals';
  chosen:=snapshot->0->'reference';
  perform pg_temp.report_check(jsonb_array_length(snapshot)=1 and chosen->>'id'=decision::text
    and chosen->>'allocationId'=allocation::text and chosen->>'approverId'=pg_temp.report_id(12)::text,
    'stage source captures the approved transition and the unique legacy allocation');
  update public.rm_projetos set tipo_equipamento_id=pg_temp.report_id(21) where id=pg_temp.report_id(31);
  perform pg_temp.report_check(public.rm_sso_project_report_sources_v1(session_hash,ctx,pg_temp.report_id(31),model,true,true)
    ->'stageApprovals'='[]'::jsonb,'a different order cannot use the decision');
  start_job:=jsonb_build_object('modelId',model,'requestId',pg_temp.report_id(316),'digest',repeat('e',64),'version',1,
    'values',jsonb_build_object('etapa','Resultado da aprovação'),'sources',jsonb_build_object('etapa',jsonb_build_array(chosen)));
  perform pg_temp.report_deny(format(job_sql,session_hash,pg_temp.report_context(1),project,'enqueue',start_job),'42501');
  perform pg_temp.report_deny(format(job_sql,session_hash,ctx,project,'enqueue',jsonb_set(start_job,'{sources,etapa}','[]')),'PT409');
  begin
    insert into rm_private.cell_availability_events(projeto_id,celula_projeto_id,actor_id,action,old_visibility,new_visibility,
      old_retired,new_retired,allocation_version,client_submission_id)
    select projeto_id,id,pg_temp.report_id(12),'retire',visibilidade,false,retirada,true,updated_at,gen_random_uuid()
    from public.rm_celulas_projeto where id=allocation;
    update public.rm_celulas_projeto set retirada=true,visibilidade=false where id=allocation;
    perform pg_temp.report_check(public.rm_sso_project_report_sources_v1(session_hash,ctx,project,model,true,true)
      ->'stageApprovals'='[]'::jsonb,'a retired allocation does not support an approval for a new report');
    perform pg_temp.report_deny(format(job_sql,session_hash,ctx,project,'enqueue',start_job),'PT409');
    raise exception 'Rollback retirement fixture' using errcode='P0099';
  exception when sqlstate 'P0099' then null;
  end;
  job:=public.rm_sso_project_report_jobs_v1(session_hash,ctx,project,'enqueue',true,true,true,start_job);
  job_id:=(job->>'id')::uuid;
  perform pg_temp.report_check((select needs_approvals from rm_private.project_report_jobs where id=job_id),'approval permission is stored on the revision');
  perform pg_temp.report_check(not exists(select 1 from jsonb_array_elements(
    public.rm_sso_project_report_jobs_v1(session_hash,pg_temp.report_context(1),project,'list',true,true,false)) j
    where j->>'id'=job_id::text),'history does not disclose revisions with restricted sources');
  claim:=public.rm_report_job_claim_v1();
  perform pg_temp.report_check(claim->>'id'=job_id::text,'the worker claims the tested report');
  finish:=jsonb_build_object('jobId',job_id,'lease',claim->'lease','sha256',sha,'bytes',321);
  insert into storage.objects(bucket_id,name,metadata,user_metadata,version)
    values('rm-documentos',claim->>'object_path','{"mimetype":"application/pdf","size":321}',jsonb_build_object('sha256',sha),'fixture');
  job:=public.rm_sso_project_report_jobs_v1(session_hash,ctx,project,'finish',true,true,true,finish);
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_receipt_v1(%L,%L,%L,%L,true,true)',
    session_hash,pg_temp.report_context(1),project,job_id),'PT404');
  perform pg_temp.report_check(public.rm_sso_project_report_receipt_v1(session_hash,ctx,project,job_id,true,true)
    ->'references'->'etapa'->0=chosen,'the source receipt preserves the exact decision used during issuance');
  selection:=jsonb_build_array(jsonb_build_object('id',job_id,'source','report','updated_at',job->'completed_at'));
  perform pg_temp.report_deny(format('select public.rm_sso_project_dossier_sources_v1(%L,%L,%L,true,true,%L)',
    session_hash,pg_temp.report_context(1),project,selection),'PT404');
  perform pg_temp.report_check(public.rm_sso_project_dossier_sources_v1(session_hash,ctx,project,true,true,selection)
    ->'sources'->0->'needs_approvals'='true'::jsonb,'dossier selection retains the approval restriction');
  dossier:=public.rm_sso_project_dossier_jobs_v1(session_hash,ctx,project,'enqueue',true,true,true,
    jsonb_build_object('requestId',pg_temp.report_id(317),'digest',repeat('f',64),'selection',selection,
      'manifest',jsonb_build_array((selection->0)||jsonb_build_object('mime','application/pdf','sha256',sha)),
      'projectVersion',(select updated_at from public.rm_projetos where id=project)));
  perform pg_temp.report_check((select needs_approvals and sources->'items'->0->'needs_approvals'='true'::jsonb
    from rm_private.project_report_jobs where id=(dossier->>'id')::uuid),'dossier revision inherits the source permission');
end;
$stage_sources$;

do $draft_amendments$
declare
  model uuid:=pg_temp.report_id(320);
  office uuid:=pg_temp.report_id(1);
  equipment uuid:=pg_temp.report_id(21);
  project uuid:=pg_temp.report_id(30);
  approved uuid:=pg_temp.report_id(38);
  pending uuid:=pg_temp.report_id(35);
  original_hash text:=repeat('4',64);
  preview_hash text:=repeat('5',64);
  initial jsonb;
  first_review jsonb;
  second_review jsonb;
  third_review jsonb;
  envelope jsonb;
  source text;
  first_hash text;
  second_hash text;
  third_hash text;
  publication jsonb;
  receipt jsonb;
  amend_sql constant text:='select rm_private.report_amend_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L,%L)';
begin
  initial:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"medicao"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('kind','answer','field','medicao','required',false,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23))));
  first_review:=jsonb_set(initial,'{bindings,0,required}','true');
  second_review:=jsonb_set(first_review,'{definition,layout,schemas,0,0,content}','"Texto revisto"',true);
  third_review:=jsonb_set(second_review,'{definition,layout,schemas,0,0,content}','"Texto conferido"',true);
  envelope:=jsonb_build_object('id',model,'title','Rascunho local com revisões','category','ensaios','workshop','BMA','formatVersion',1);

  insert into rm_private.report_catalog_legacy_imports(template_id,workshop_id,equipment_type_id,source_sha256,technical_actor)
    values(model,office,equipment,original_hash,session_user);
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,legacy_import_id,creation_fingerprint)
    values(model,office,envelope->>'title','ensaios',initial,model,decode(original_hash,'hex'));
  source:=(envelope||jsonb_build_object('draft',first_review))::text;
  first_hash:=encode(sha256(convert_to(source,'UTF8')),'hex');
  perform rm_private.report_stage_reviewed_legacy_draft_v1(office,equipment,project,approved,original_hash,first_hash,preview_hash,source);
  source:=(envelope||jsonb_build_object('draft',second_review))::text;
  second_hash:=encode(sha256(convert_to(source,'UTF8')),'hex');
  perform pg_temp.report_deny(format(amend_sql,pg_temp.report_id(2),equipment,project,approved,2,
    first_hash,second_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(amend_sql,office,equipment,project,pending,2,first_hash,second_hash,preview_hash,source),'PT404');
  perform pg_temp.report_deny(format(amend_sql,office,equipment,project,approved,2,repeat('6',64),second_hash,preview_hash,source),'PT409');
  receipt:=rm_private.report_amend_reviewed_legacy_draft_v1(office,equipment,project,approved,2,first_hash,second_hash,preview_hash,source);
  perform pg_temp.report_check(receipt->>'revision'='3' and receipt->>'technical_actor'=session_user::text and receipt->>'replayed'='false',
    'the saved correction is attributed to the technical operation');
  perform pg_temp.report_check(rm_private.report_amend_reviewed_legacy_draft_v1(office,equipment,project,approved,2,
    first_hash,second_hash,preview_hash,source)=receipt||'{"replayed":true}','the same draft review can be retried');
  perform pg_temp.report_deny(format('update rm_private.report_catalog_legacy_draft_amendments set preview_sha256=%L where template_id=%L',
    repeat('8',64),model),'42501');
  perform pg_temp.report_deny(format('select pg_temp.report_call(1,''save'',%L)',jsonb_build_object('id',model,
    'revision',2,'title','Alteração concorrente','draft',first_review)),'PT409');

  source:=(envelope||jsonb_build_object('draft',third_review))::text;
  third_hash:=encode(sha256(convert_to(source,'UTF8')),'hex');
  perform rm_private.report_amend_reviewed_legacy_draft_v1(office,equipment,project,approved,3,second_hash,third_hash,preview_hash,source);
  perform pg_temp.report_check(pg_temp.report_call(1,'detail',jsonb_build_object('id',model))->'draft'=third_review,
    'the normal workshop editor reads the latest staged revision');
  perform pg_temp.report_check((select revision=4 and legacy_draft_amendment_revision=4 and updated_by is null
    from rm_private.report_templates where id=model),'successive reviews do not invent a user actor');
  perform pg_temp.report_check((select count(*)=2 and bool_and(
    (revision=3 and previous_draft=first_review and reviewed_draft=second_review) or
    (revision=4 and previous_draft=second_review and reviewed_draft=third_review))
    from rm_private.report_catalog_legacy_draft_amendments where template_id=model),'every prior editor layout remains in immutable history');
  perform pg_temp.report_check(not exists(select 1 from rm_private.report_template_versions where template_id=model)
    and not exists(select 1 from rm_private.report_template_assignments where template_id=model),'staging does not publish or assign the model');

  perform pg_temp.report_deny(format('select rm_private.report_publish_reviewed_legacy_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L)',
    office,equipment,project,approved,original_hash,third_hash,repeat('7',64),source),'PT404');
  publication:=rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,project,approved,original_hash,third_hash,preview_hash,source);
  perform pg_temp.report_check(publication->>'draft_revision'='4' and publication->>'version'='1'
    and (select definition=third_review and draft_revision=4 from rm_private.report_template_versions
         where workshop_id=office and template_id=model and version=1),'approved publication promotes the exact amended revision');
  perform pg_temp.report_check(rm_private.report_publish_reviewed_legacy_draft_v1(office,equipment,project,approved,
    original_hash,third_hash,preview_hash,source)=publication||'{"replayed":true}','technical publish replay returns the original draft revision');
  perform pg_temp.report_check(not has_function_privilege('service_role',
    'rm_private.report_amend_reviewed_legacy_draft_v1(uuid,uuid,uuid,uuid,bigint,text,text,text,text)','execute'),
    'only the database owner can perform a technical amendment');
end;
$draft_amendments$;

do $table_applicability$
declare
  office uuid:=pg_temp.report_id(1);
  draft jsonb:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"ensaios"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','ensaios','kind','measurements','required',true,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'formRows',
      '[["Data",{"legacyTag":"ohmica_desequilibrio","optionalWhenAllNotApplicable":["outra_resposta"]}],["Resultado",{"legacyTag":"outra_resposta"}]]'::jsonb)));
  rule_path text[]:='{bindings,0,formRows,0,1,optionalWhenAllNotApplicable}';
begin
  perform rm_private.report_template_sources_check_v1(office,draft);
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',
    office,draft #- '{bindings,0,formRows,1}'),'22023');
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',
    office,jsonb_set(draft,rule_path,'["outra_resposta","outra_resposta"]')),'22023');
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',
    office,jsonb_set(draft,rule_path,'["ohmica_desequilibrio"]')),'22023');
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',
    office,jsonb_set(draft,rule_path,'"outra_resposta"')),'22023');
  perform pg_temp.report_deny(format('select rm_private.report_template_sources_check_v1(%L,%L)',
    office,jsonb_set(draft,'{bindings,0,formRows,0,1,required}','false')),'22023');
end;
$table_applicability$;

\ir report_word_mcp.sql

insert into public.rm_respostas(id,registro_formulario_id,questao_id,resposta)
values(pg_temp.report_id(226001),pg_temp.report_id(34),pg_temp.report_id(24),'22');
do $selected_word_sources$
declare
  model_id uuid:=pg_temp.report_id(226002);
  project_id uuid:=pg_temp.report_id(30);
  type_id uuid:=pg_temp.report_id(21);
  session_hash text:=repeat('9',64);
  selected uuid[]:=array[pg_temp.report_id(34),pg_temp.report_id(32)];
  spec jsonb:='{"file":"Duas fontes.docx","sha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","fields":["primeira","segunda"],"mapping":{"primeira":{"field":"primeira"},"segunda":{"field":"segunda"}}}';
  preview_context jsonb;
  draft jsonb;
  result jsonb;
begin
  draft:=jsonb_build_object(
    'definition','{"version":1,"layout":{"schemas":[[{"name":"primeira"},{"name":"segunda"}]]}}'::jsonb,
    'bindings',jsonb_build_array(
      jsonb_build_object('field','primeira','kind','answer','required',true,'cellId',pg_temp.report_id(20),
        'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23)),
      jsonb_build_object('field','segunda','kind','answer','required',true,'cellId',pg_temp.report_id(20),
        'formId',pg_temp.report_id(26),'questionId',pg_temp.report_id(24))
    ));
  perform pg_temp.report_call(1,'create',jsonb_build_object('id',model_id,'title','Duas fontes','category','ensaios','draft',draft));
  perform pg_temp.report_call(1,'publish',jsonb_build_object('id',model_id,'revision',1));
  perform public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'save',
    jsonb_build_object('model',model_id,'revision',0,'source_version',1,'spec',spec),true,true);
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,pg_temp.report_context(1),%L,%L,true,false,%L)',
    session_hash,project_id,model_id,selected),'PT404');

  preview_context:=pg_temp.report_context(1)||jsonb_build_object('reportWordDraft',
    jsonb_build_object('revision',1,'version',1,'types',jsonb_build_array(type_id)));
  result:=public.rm_sso_project_report_selected_sources_v1(session_hash,preview_context,project_id,model_id,true,false,selected);
  perform pg_temp.report_check(result->'model'->>'id'=model_id::text
    and not exists(select 1 from rm_private.report_template_assignments where template_id=model_id),
    'isolated preview reads the unpublished Word draft without assigning the equipment type');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,%L,%L,%L,true,false,%L)',
    session_hash,jsonb_set(preview_context,'{reportWordDraft,revision}','2'),project_id,model_id,selected),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,%L,%L,%L,true,false,%L)',
    session_hash,jsonb_set(preview_context,'{reportWordDraft,types}','[]'),project_id,model_id,selected),'PT404');
  result:=public.rm_sso_report_word_catalog_v1(session_hash,pg_temp.report_context(1),'publish',
    jsonb_build_object('model',model_id,'revision',1,'types',jsonb_build_array(type_id),'spec',spec,'assign_after_preview',true),true,true);
  perform pg_temp.report_check(result->>'version'='1' and exists(select 1 from rm_private.report_template_assignments
    where template_id=model_id and equipment_type_id=type_id and version=1),'Word publication assigns reviewed equipment types atomically');

  result:=public.rm_sso_project_report_selected_sources_v1(session_hash,pg_temp.report_context(1),project_id,model_id,true,false,selected);
  perform pg_temp.report_check(result->'records' @> jsonb_build_array(
    jsonb_build_object('submitted',jsonb_build_object('id',pg_temp.report_id(32)),
      'answers',jsonb_build_array(jsonb_build_object('answer','0'))),
    jsonb_build_object('submitted',jsonb_build_object('id',pg_temp.report_id(34)),
      'answers',jsonb_build_array(jsonb_build_object('answer','22')))
  ),'Word selects independent occurrences and isolates the answers of each');
  result:=public.rm_sso_project_report_selected_sources_v1(session_hash,pg_temp.report_context(1),project_id,model_id,true,false,selected[1:1]);
  perform pg_temp.report_check(result->'records' @> jsonb_build_array(jsonb_build_object(
    'submitted',jsonb_build_object('id',pg_temp.report_id(35),'status','em_an_lise'))),
    'Word preserves the latest completed occurrence for unpinned sources regardless of review');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,pg_temp.report_context(1),%L,%L,true,false,%L)',
    session_hash,project_id,model_id,array[pg_temp.report_id(32),pg_temp.report_id(35)]),'22023');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,pg_temp.report_context(1),%L,%L,true,false,%L)',
    session_hash,project_id,model_id,array[pg_temp.report_id(33),pg_temp.report_id(34)]),'PT404');
  perform pg_temp.report_deny(format('select public.rm_sso_project_report_selected_sources_v1(%L,pg_temp.report_context(2),%L,%L,true,false,%L)',
    session_hash,project_id,model_id,selected),'PT404');
end
$selected_word_sources$;
rollback;
