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
  (pg_temp.report_id(24),pg_temp.report_id(26),'Medição','numero');
select rm_private.workshop_adopt_bma_roots_v1(
  '[{"id":"13900000-0000-4000-8000-000000000001","code":"BMA"},{"id":"13900000-0000-4000-8000-000000000002","code":"BRJ"},{"id":"13900000-0000-4000-8000-000000000003","code":"BBH"}]',
  'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',0,1);
select rm_private.workshop_catalog_adopt_bma_v1('f08dcd11906184bede3406fbd2acbc193f455334362d1915b8d25c86b61621ff',0,1,2);

set local role authenticated;
select pg_temp.report_deny('select pg_temp.report_call(1,''list'',''{}'')','42501');
reset role;
set local role service_role;
do $$
declare
  first_id uuid:=pg_temp.report_id(40);second_id uuid:=pg_temp.report_id(41);
  type_id uuid:=pg_temp.report_id(21);draft jsonb;
  created jsonb;response jsonb;bad jsonb;assignment jsonb;
begin
  draft:=jsonb_build_object('definition','{"version":1,"layout":{"schemas":[[{"name":"medicao"}]]}}'::jsonb,
    'bindings',jsonb_build_array(jsonb_build_object('field','medicao','kind','answer','required',true,
      'cellId',pg_temp.report_id(20),'formId',pg_temp.report_id(22),'questionId',pg_temp.report_id(23))));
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
end;
$$;
reset role;
select pg_temp.report_deny('update rm_private.report_template_versions set title=''Reescrito''','42501');
select 'catalog report SQL passed' as proof;
rollback;
