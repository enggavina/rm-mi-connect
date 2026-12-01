-- Included by mobile_project_cache.sql after its two-office fixtures.
savepoint inspection_draft_contract;
insert into auth.users(id) values(pg_temp.mc_id(14));
insert into auth.sessions(id,user_id) values(pg_temp.mc_id(24),pg_temp.mc_id(14));
insert into public.rm_users(id,auth_user_id,nome,perfil) values(pg_temp.mc_id(34),pg_temp.mc_id(14),'Segundo tablet QA','mobile');
insert into rm_private.operator_delegations(token_hash,auth_user_id,tablet_user_id,operator_id,expires_at)
values (extensions.digest(repeat('4',64),'sha256'),pg_temp.mc_id(14),pg_temp.mc_id(34),pg_temp.mc_id(41),clock_timestamp()+interval '1 day'),
       (extensions.digest(repeat('3',64),'sha256'),pg_temp.mc_id(11),pg_temp.mc_id(31),pg_temp.mc_id(43),clock_timestamp()+interval '1 day');
insert into public.rm_forms(id,titulo,ativo) values
 (pg_temp.mc_id(603),'Inspeção de teste dos rascunhos',true),(pg_temp.mc_id(604),'Inspeção iniciada offline',true);
insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
values ('form_model',pg_temp.mc_id(603),pg_temp.mc_id(1)),('form_model',pg_temp.mc_id(604),pg_temp.mc_id(1));
update public.rm_celulas_projeto set forms_ids=forms_ids||array[pg_temp.mc_id(603),pg_temp.mc_id(604)] where id=pg_temp.mc_id(401);
insert into public.rm_questoes(id,form_id,indice,enunciado,tipo,obrigatorio) values
 (pg_temp.mc_id(706),pg_temp.mc_id(603),1,'Leitura','texto_curto',true),
 (pg_temp.mc_id(707),pg_temp.mc_id(603),2,'Evidência','foto',true),
 (pg_temp.mc_id(708),pg_temp.mc_id(603),3,'Responsável','assinatura',true),
 (pg_temp.mc_id(709),pg_temp.mc_id(604),1,'Leitura offline','texto_curto',true);

create function pg_temp.inspection_context(device int,actor int,office int) returns jsonb language sql stable as $$
  select jsonb_set(jsonb_set(pg_temp.mc_context(office),'{principals,0,subject}',to_jsonb(pg_temp.mc_id(device+10))),
    '{principals,1,subject}',to_jsonb(pg_temp.mc_id(actor)));
$$;
create function pg_temp.inspection_draft(device int,actor int,office int,token text,command jsonb,form_id int default 603)
returns jsonb language sql as $$
  select public.rm_mobile_inspection_draft_v1(pg_temp.mc_id(device+10),pg_temp.mc_id(device+20),repeat(token,64),
    pg_temp.inspection_context(device,actor,office),pg_temp.mc_id(301),pg_temp.mc_id(101),pg_temp.mc_id(form_id),command)
$$;
create function pg_temp.inspection_submit(device int,token text,protocol uuid,params jsonb) returns jsonb
language plpgsql as $$
declare output jsonb; operation constant text:='rm_submit_form_inspection_v1';
begin
  perform set_config('request.jwt.claim.sub',pg_temp.mc_id(device+10)::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('session_id',pg_temp.mc_id(device+20),'aal','aal1')::text,true);
  perform public.rm_authorize_mobile_workshop_mutation_v1(pg_temp.mc_id(device+10),pg_temp.mc_id(device+20),repeat(token,64),
    pg_temp.inspection_context(device,41,1),protocol,operation,params);
  set local role authenticated;
  output:=public.rm_mobile_workshop_mutate_v1(protocol,operation,params,repeat(token,64));
  reset role;
  return output;
exception when others then reset role;raise;
end $$;

do $contract$
declare
  draft_id uuid:=gen_random_uuid(); protocol uuid:=gen_random_uuid(); save_id uuid:=gen_random_uuid();
  second_save uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid(); other_protocol uuid:=gen_random_uuid(); media_id uuid;
  stamp jsonb:=rm_private.mobile_inspection_model_v1(pg_temp.mc_id(603))->'stamp';
  content jsonb; args jsonb; saved jsonb; result jsonb; replay jsonb; other jsonb; final_answers jsonb;
  operation constant text:='rm_submit_form_inspection_v1'; sha constant text:=repeat('a',64);
  read_args constant jsonb:='{"action":"read"}';
  file_kind text; ref text; reserved jsonb; path text; url text; media_ref text[]:=array[]::text[];
begin
  perform pg_temp.mc_check(not has_function_privilege('authenticated','public.rm_mobile_inspection_draft_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,jsonb)','execute'),
    'caller only reaches the draft RPC through the scoped service');
  content:=jsonb_build_array(jsonb_build_object('questao_id',pg_temp.mc_id(706),'tipo','texto_curto','indice',1,'enunciado','Leitura','resposta','Primeira edição'));
  args:=jsonb_build_object('action','save','draftId',draft_id,'submissionId',protocol,'expectedRevision',0,
    'saveId',save_id,'startedAt',clock_timestamp(),'equipmentId',null,'modelStamp',stamp,'answers',content);
  saved:=pg_temp.inspection_draft(1,41,1,'1',args);
  perform pg_temp.mc_check(saved->>'revision'='1','partial save accepts missing required answers');
  perform pg_temp.mc_check(pg_temp.inspection_draft(1,41,1,'1',args)=saved,'exact save retry returns original receipt');
  result:=pg_temp.inspection_draft(4,41,1,'4',read_args);
  perform pg_temp.mc_check(result->>'revision'='1' and result->'answers'=content and result->'model_snapshot'->>'model'=pg_temp.mc_id(603)::text,
    'another device restores the same operator snapshot and answers');
  perform pg_temp.mc_check(pg_temp.inspection_draft(1,43,1,'3',read_args) is null,'another operator has a separate slot');
  begin
    perform pg_temp.inspection_draft(2,42,2,'2',read_args);
    raise exception 'FAIL: draft exposed to another office';
  exception when insufficient_privilege then null;
  end;
  begin
    perform pg_temp.inspection_draft(4,41,1,'4',args||jsonb_build_object('saveId',second_save));
    raise exception 'FAIL: stale edit was accepted';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform pg_temp.inspection_draft(4,41,1,'4',args||jsonb_build_object('saveId',second_save,'expectedRevision',1,
      'modelStamp',jsonb_set(stamp,'{form}','"2000-01-01T00:00:00Z"')));
    raise exception 'FAIL: stale model edition was accepted';
  exception when sqlstate 'PT409' then null;
  end;
  other:=pg_temp.inspection_draft(1,43,1,'3',args||jsonb_build_object('draftId',other_id,'submissionId',other_protocol,'saveId',gen_random_uuid()));
  perform pg_temp.mc_check(other->>'revision'='1','an independent draft can remain in progress');
  perform pg_temp.mc_check(not exists(select 1 from public.rm_registros_formulario f where id=protocol or f.form_id=pg_temp.mc_id(603))
    and not exists(select 1 from public.rm_respostas r where r.questao_id in (pg_temp.mc_id(706),pg_temp.mc_id(707),pg_temp.mc_id(708)))
    and not exists(select 1 from rm_private.mobile_mutation_receipts r where r.client_submission_id=protocol),
    'draft does not create definitive records, answers or receipts');
  args:=jsonb_build_object('p_projeto_id',pg_temp.mc_id(301),'p_celula_id',pg_temp.mc_id(101),'p_form_id',pg_temp.mc_id(603),
    'p_operador_id',pg_temp.mc_id(41),'p_form_draft_id',draft_id,'p_form_draft_revision',1,
    'p_form_draft_model_stamp',stamp,'p_form_draft_equipment_id',null,'p_respostas',content);
  begin
    perform pg_temp.inspection_submit(1,'1',protocol,args);
    raise exception 'FAIL: incomplete inspection was finalized';
  exception when sqlstate '22023' or sqlstate 'PT422' then null;
  end;
  perform pg_temp.mc_check(pg_temp.inspection_draft(1,41,1,'1',read_args)->'answers'=content,'failed business validation keeps the exact draft');

  final_answers:=content;
  for file_kind in select unnest(array['photo','signature']) loop
    media_id:=gen_random_uuid();
    ref:='file:///isolated-inspection/'||media_id||'.png';
    result:=args||jsonb_build_object('p_respostas',jsonb_build_array(case when file_kind='photo'
      then jsonb_build_object('fotos_urls',jsonb_build_array(ref)) else jsonb_build_object('assinatura_url',ref) end));
    reserved:=public.rm_mobile_workshop_upload_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),
      pg_temp.mc_id(1),protocol,operation,result,media_id,file_kind,ref,'image/png',112,sha,false);
    path:=reserved->>'path';
    insert into storage.objects(bucket_id,name,metadata,user_metadata)
      values('rm-documentos',path,'{"size":112,"mimetype":"image/png"}',jsonb_build_object('sha256',sha));
    reserved:=public.rm_mobile_workshop_upload_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('1',64),pg_temp.mc_context(1),
      pg_temp.mc_id(1),protocol,operation,result||'{"p_tempo_de_vida":90}',media_id,file_kind,ref,'image/png',112,sha,true);
    perform pg_temp.mc_check(reserved->>'stored'='true','an inspection asset keeps its reservation as the draft changes');
    url:='https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||path;
    media_ref:=array_append(media_ref,url);
    final_answers:=final_answers||jsonb_build_array(case when file_kind='photo' then
      jsonb_build_object('questao_id',pg_temp.mc_id(707),'tipo','foto','indice',2,'enunciado','Evidência','fotos_urls',jsonb_build_array(url))
      else jsonb_build_object('questao_id',pg_temp.mc_id(708),'tipo','assinatura','indice',3,'enunciado','Responsável','assinatura_url',url) end);
  end loop;
  perform pg_temp.mc_check(public.rm_mobile_workshop_media_v1(pg_temp.mc_id(14),pg_temp.mc_id(24),repeat('4',64),
    pg_temp.inspection_context(4,41,1),media_ref)->'files'='[]'::jsonb,'unlinked media is private');
  saved:=pg_temp.inspection_draft(4,41,1,'4',jsonb_build_object('action','save','draftId',draft_id,'submissionId',protocol,'expectedRevision',1,
    'saveId',second_save,'startedAt',clock_timestamp(),'equipmentId',null,'modelStamp',stamp,'answers',final_answers));
  perform pg_temp.mc_check(saved->>'revision'='2','new device can reuse evidence of the same draft');
  perform pg_temp.mc_check(jsonb_array_length(public.rm_mobile_workshop_media_v1(pg_temp.mc_id(14),pg_temp.mc_id(24),repeat('4',64),
    pg_temp.inspection_context(4,41,1),media_ref)->'files')=2,'restore can read saved photo and signature');
  perform pg_temp.mc_check(public.rm_mobile_workshop_media_v1(pg_temp.mc_id(11),pg_temp.mc_id(21),repeat('3',64),
    pg_temp.inspection_context(1,43,1),media_ref)->'files'='[]'::jsonb,'other operator cannot read draft media');
  begin
    perform pg_temp.inspection_submit(1,'1',protocol,args||jsonb_build_object('p_form_draft_save_id',second_save,'p_respostas',final_answers));
    raise exception 'FAIL: stale finalization or receipt of another device was accepted';
  exception when sqlstate 'PT409' then null;
  end;
  -- The second tablet lost the response to its latest save and still knows revision 1.
  args:=args||jsonb_build_object('p_form_draft_save_id',second_save,'p_respostas',final_answers);
  result:=pg_temp.inspection_submit(4,'4',protocol,args);
  replay:=pg_temp.inspection_submit(4,'4',protocol,args);
  perform pg_temp.mc_check(replay=result||'{"idempotent_replay":true}'::jsonb
    and result->'confirmacao'->>'oficina_id'=pg_temp.mc_id(1)::text,'exact finalization retry preserves the confirmed receipt');
  perform pg_temp.mc_check((select count(*)=1 from public.rm_registros_formulario f where f.form_id=pg_temp.mc_id(603))
    and (select count(*)=3 from public.rm_respostas r where r.registro_formulario_id=(result->>'registro_formulario_id')::uuid)
    and pg_temp.inspection_draft(1,41,1,'1',read_args) is null
    and pg_temp.inspection_draft(1,43,1,'3',read_args)->>'id'=other_id::text
    and not exists(select 1 from rm_private.mobile_inspection_draft_saves s where s.draft_id::text=args->>'p_form_draft_id'),
    'finalization consolidates one record, clears only its draft and keeps the other operator work');
  begin
    perform pg_temp.inspection_draft(1,41,1,'1',jsonb_build_object('action','save','draftId',draft_id,'submissionId',protocol,'expectedRevision',1,
      'saveId',gen_random_uuid(),'startedAt',clock_timestamp(),'equipmentId',null,'modelStamp',stamp,'answers',content));
    raise exception 'FAIL: stale device recreated a finalized draft';
  exception when sqlstate 'PT409' then null;
  end;
  -- A device can finalize the first offline version without a preceding draft save.
  other_protocol:=gen_random_uuid();
  stamp:=rm_private.mobile_inspection_model_v1(pg_temp.mc_id(604))->'stamp';
  args:=jsonb_build_object('p_projeto_id',pg_temp.mc_id(301),'p_celula_id',pg_temp.mc_id(101),'p_form_id',pg_temp.mc_id(604),
    'p_operador_id',pg_temp.mc_id(41),'p_form_draft_id',gen_random_uuid(),'p_form_draft_revision',0,
    'p_form_draft_model_stamp',stamp,'p_form_draft_equipment_id',null,'p_respostas',
    (select jsonb_agg(jsonb_build_object('questao_id',q.id,'resposta','Leitura executada offline')) from public.rm_questoes q where q.form_id=pg_temp.mc_id(604)));
  result:=pg_temp.inspection_submit(1,'1',other_protocol,args);
  perform pg_temp.mc_check(result?'registro_formulario_id' and pg_temp.inspection_draft(1,41,1,'1',read_args,604) is null,
    'first offline finalization returns a final receipt without leaving a draft');
end
$contract$;
select 'PASS: inspection drafts restore scope, protect revisions and evidence, and finalize atomically' result;
rollback to savepoint inspection_draft_contract;
release savepoint inspection_draft_contract;
