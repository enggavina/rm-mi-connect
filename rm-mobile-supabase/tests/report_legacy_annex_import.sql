\set ON_ERROR_STOP on
begin;
select set_config('em_test.annex_source',convert_from(pg_read_binary_file(:'annex_file'),'UTF8'),true)
  is not null as source_loaded \gset
select set_config('em_test.annex_order',convert_from(pg_read_binary_file(:'annex_order_file'),'UTF8'),true)
  is not null as order_loaded \gset

create function pg_temp.annex_id(n int) returns uuid language sql immutable as $$
  select ('15000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.annex_check(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %',message; end if; end;
$$;
create function pg_temp.annex_deny(stmt text,wanted text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then if sqlstate=wanted then return; end if; raise; end;
  raise exception 'FAIL: request unexpectedly accepted';
end;
$$;
create function pg_temp.annex_context(n int) returns jsonb language sql as $$
  select jsonb_build_object('version',2,'application','em','channel','web','authority','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
    'workshop',jsonb_build_object('id',pg_temp.annex_id(n),'code',case when n=1 then 'BMA' else 'BRJ' end,'name','Local','active',true,'revision',1,'updated_at',stamp),
    'principals',jsonb_build_array(jsonb_build_object('kind','corporate','issuer','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1','subject',pg_temp.annex_id(14),'revision',1)),
    'issued_at',stamp,'expires_at',stamp+interval '1 minute') from (select clock_timestamp() stamp) s;
$$;
create function pg_temp.annex_call(n int,operation text,data jsonb) returns jsonb language sql as $$
  select public.rm_sso_report_templates_v1(repeat('9',64),pg_temp.annex_context(n),operation,data);
$$;

insert into auth.users(id) values(pg_temp.annex_id(11));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.annex_id(12),pg_temp.annex_id(11),'Admin local','administrador');
insert into auth.sessions(id,user_id) values(pg_temp.annex_id(13),pg_temp.annex_id(11));
insert into rm_private.sso_identity_bindings(id,issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at) values
  (pg_temp.annex_id(15),'https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',pg_temp.annex_id(14),pg_temp.annex_id(12),pg_temp.annex_id(11),true,pg_temp.annex_id(12),clock_timestamp());
select public.rm_sso_session_put_v1(repeat('9',64),pg_temp.annex_id(15),pg_temp.annex_id(13),'opaque-annex-fixture',clock_timestamp()+interval '30 minutes');
insert into public.rm_celulas(id,nome) values(pg_temp.annex_id(20),'Célula local');
insert into public.rm_tipos_equipamento(id,nome) values(pg_temp.annex_id(21),'MOTOR -  AC-BT - EX-D WEG'),
  (pg_temp.annex_id(22),'Outro motor local');
insert into public.rm_projetos(id,numero,tipo_equipamento_id) values
  (pg_temp.annex_id(30),'LOCAL-30',pg_temp.annex_id(21)),(pg_temp.annex_id(31),'LOCAL-31',pg_temp.annex_id(22));
select rm_private.workshop_adopt_bma_roots_v1(
  '[{"id":"15000000-0000-4000-8000-000000000001","code":"BMA"},{"id":"15000000-0000-4000-8000-000000000002","code":"BRJ"},{"id":"15000000-0000-4000-8000-000000000003","code":"BBH"}]',
  'c45f1ff7d60b695cfa708041e959489b7e05a02ace4bcdce1ff16c8b80d14db2',2,1);
select rm_private.workshop_catalog_adopt_bma_v1('f08dcd11906184bede3406fbd2acbc193f455334362d1915b8d25c86b61621ff',0,2,0);

select pg_temp.annex_check(not has_function_privilege('anon','rm_private.report_import_bma_photo_annex_v1(text)','execute')
  and not has_function_privilege('authenticated','rm_private.report_import_bma_photo_annex_v1(text)','execute')
  and not has_function_privilege('service_role','rm_private.report_import_bma_photo_annex_v1(text)','execute'),
  'the catalog import is an owner operation');
select pg_temp.annex_deny($stmt$select rm_private.report_import_bma_photo_annex_v1(current_setting('em_test.annex_source')||' ')$stmt$,'22023');
select pg_temp.annex_deny($stmt$select rm_private.report_import_bma_photo_annex_v1(current_setting('em_test.annex_source'))$stmt$,'PT404');
update public.rm_projetos set numero='2026-06-17019' where id=pg_temp.annex_id(31);
select pg_temp.annex_deny($stmt$select rm_private.report_import_bma_photo_annex_v1(current_setting('em_test.annex_source'))$stmt$,'PT404');
update public.rm_projetos set numero='LOCAL-31' where id=pg_temp.annex_id(31);
update public.rm_projetos set numero='2026-06-17019' where id=pg_temp.annex_id(30);

do $catalog$
declare
  payload text:=current_setting('em_test.annex_source');
  receipt jsonb;
  imported uuid:=(payload::jsonb->>'id')::uuid;
  record_arg jsonb:=jsonb_build_object('id',imported);
  model jsonb;
  updated_title text:='Anexo fotográfico revisado';
  assign_args jsonb:=record_arg||jsonb_build_object('typeId',pg_temp.annex_id(21),'version',2);
  legacy_sequence jsonb:=current_setting('em_test.annex_order')::jsonb;
  output_photos jsonb;
  original_sort jsonb;
begin
  insert into rm_private.report_templates(id,workshop_id,title,category,draft,created_by,updated_by,creation_fingerprint)
  values(pg_temp.annex_id(40),pg_temp.annex_id(1),payload::jsonb->>'title','fotos',payload::jsonb->'draft',
    pg_temp.annex_id(12),pg_temp.annex_id(12),decode(repeat('3',64),'hex'));
  perform pg_temp.annex_deny($stmt$select rm_private.report_import_bma_photo_annex_v1(current_setting('em_test.annex_source'))$stmt$,'23505');
  delete from rm_private.report_templates where id=pg_temp.annex_id(40);

  receipt:=rm_private.report_import_bma_photo_annex_v1(payload);
  perform pg_temp.annex_check(receipt->>'template_id'=imported::text and receipt->>'replayed'='false'
    and receipt->>'technical_actor'=session_user::text,'the imported version records the real technical executor');
  perform pg_temp.annex_deny(format('update rm_private.report_catalog_legacy_imports set technical_actor=%L where template_id=%L','outro',imported),'42501');
  model:=pg_temp.annex_call(1,'detail',record_arg);
  perform pg_temp.annex_check(jsonb_array_length(model->'assignments')=1 and model->'assignments'->0->>'type_id'=pg_temp.annex_id(21)::text
    and model->'versions'->0->>'version'='1','the normal editor reads the imported version and its one assigned equipment type');
  perform pg_temp.annex_check(pg_temp.annex_call(1,'version',record_arg||'{"version":1}'::jsonb)=payload::jsonb->'draft',
    'the normal preview reads the exact reviewed asset');
  perform pg_temp.annex_deny(format('select pg_temp.annex_call(2,''detail'',%L)',record_arg),'PT404');
  perform pg_temp.annex_check(public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(30))
    ->'models'->0->>'id'=imported::text,'the pilot OS reads the assigned template');
  perform pg_temp.annex_check(jsonb_array_length(public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(31))
    ->'models')=0,'other equipment does not read the assigned template');

  perform pg_temp.annex_check(not has_function_privilege('service_role','rm_private.report_import_bma_annex_order_v1(text)','execute'),
    'the legacy sequence loader is private to the database owner');
  perform pg_temp.annex_deny($stmt$select rm_private.report_import_bma_annex_order_v1(current_setting('em_test.annex_order')||' ')$stmt$,'22023');
  perform pg_temp.annex_deny($stmt$select rm_private.report_import_bma_annex_order_v1(current_setting('em_test.annex_order'))$stmt$,'PT409');
  create temporary table annex_fixture_photo on commit drop as
    select pg_temp.annex_id(400-position::int) as id, item->>'id' as legacy_id, item->>'sha256' as content_sha,
      'https://fixture.test/annex/'||position as source, position,
      pg_temp.annex_id(500+position::int) as object_id
    from jsonb_array_elements(legacy_sequence->'photos') with ordinality p(item,position);
  insert into public.rm_fotos(id,projeto_id,titulo,numero,selecao_relatorio,foto_url,bubble_id)
    select id,pg_temp.annex_id(30),'Foto de teste '||position,1,true,source,legacy_id from annex_fixture_photo;
  insert into storage.objects(id,bucket_id,name,metadata,user_metadata,version)
    select object_id,'rm-documentos','acervo-oficina/'||pg_temp.annex_id(1)||'/'||
      encode(sha256(convert_to(source,'UTF8')),'hex')||'.jpg','{"mimetype":"image/jpeg","size":321}',jsonb_build_object('sha256',content_sha),'fixture'
    from annex_fixture_photo;
  insert into rm_private.workshop_archive_files(workshop_id,reference_sha256,content_sha256,mime_type,byte_size,object_id,object_path)
    select pg_temp.annex_id(1),encode(sha256(convert_to(f.source,'UTF8')),'hex'),f.content_sha,'image/jpeg',321,f.object_id,o.name
    from annex_fixture_photo f join storage.objects o on o.id=f.object_id;
  original_sort:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(30),imported,true,true)->'photos';
  perform pg_temp.annex_check(original_sort->0->>'id'=pg_temp.annex_id(381)::text,'default sequence orders equal numbers by EM id');
  perform pg_temp.annex_check(rm_private.report_import_bma_annex_order_v1(current_setting('em_test.annex_order'))=19,'order imported from the reviewed manifest');
  output_photos:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(30),imported,true,true)->'photos';
  perform pg_temp.annex_check((select array_agg(x->>'id' order by n) from jsonb_array_elements(output_photos) with ordinality q(x,n))
    =(select array_agg(id::text order by position) from annex_fixture_photo),'the model returns all nineteen photos in the exact legacy order');
  perform pg_temp.annex_check(output_photos @> original_sort and original_sort @> output_photos,'the order changes without altering any photo source fields');
  insert into public.rm_fotos(id,projeto_id,titulo,numero,selecao_relatorio)
    values(pg_temp.annex_id(200),pg_temp.annex_id(30),'Nova seleção',0,true);
  output_photos:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(30),imported,true,true)->'photos';
  perform pg_temp.annex_check(output_photos->19->>'id'=pg_temp.annex_id(200)::text
    and rm_private.report_import_bma_annex_order_v1(current_setting('em_test.annex_order'))=19,
    'a newly selected photo follows the verified sequence, and replay preserves that sequence');

  perform pg_temp.annex_call(1,'save',record_arg||jsonb_build_object('revision',1,'draft',payload::jsonb->'draft','title',updated_title));
  perform pg_temp.annex_call(1,'publish',record_arg||'{"revision":2}'::jsonb);
  perform pg_temp.annex_call(1,'assign',assign_args);
  perform pg_temp.annex_check(pg_temp.annex_call(1,'detail',record_arg)->'assignments'->0->>'version'='2',
    'an administrator can save, publish and reassign a later version through the regular workflow');
  output_photos:=public.rm_sso_project_report_sources_v1(repeat('9',64),pg_temp.annex_context(1),pg_temp.annex_id(30),imported,true,true)->'photos';
  perform pg_temp.annex_check(output_photos->0->>'id'=pg_temp.annex_id(200)::text,'a later model version keeps the default sequence');
  perform pg_temp.annex_check((select created_by is null and updated_by=pg_temp.annex_id(12) from rm_private.report_templates where id=imported),
    'a later human edit preserves the technical origin');
  perform pg_temp.annex_call(1,'unassign',assign_args);
  perform pg_temp.annex_check(rm_private.report_import_bma_photo_annex_v1(payload)=receipt||'{"replayed":true}'::jsonb
    and jsonb_array_length(pg_temp.annex_call(1,'detail',record_arg)->'assignments')=0,
    'an exact retry returns the original receipt without reversing a later administrator decision');
end;
$catalog$;

select 'annex legacy import SQL passed' as proof;
rollback;
