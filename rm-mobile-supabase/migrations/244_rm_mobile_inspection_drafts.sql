begin;
set local lock_timeout = '5s';

create table rm_private.mobile_inspection_drafts (
  id uuid primary key,
  submission_id uuid not null unique,
  workshop_id uuid not null references rm_private.workshop_references(id),
  operator_id uuid not null references public.rm_users(id),
  allocation_id uuid not null references public.rm_celulas_projeto(id),
  form_id uuid not null references public.rm_forms(id),
  equipment_id uuid references public.rm_equipamentos(id),
  model_version text not null check (model_version ~ '^[a-f0-9]{64}$'),
  model_snapshot jsonb not null,
  started_at timestamptz not null,
  updated_at timestamptz not null,
  created_by_device uuid not null,
  updated_by_device uuid not null,
  revision integer not null check (revision > 0),
  answers jsonb not null check (jsonb_typeof(answers) = 'array' and octet_length(answers::text) <= 1048576),
  unique (workshop_id, operator_id, allocation_id, form_id)
);

create table rm_private.mobile_inspection_draft_saves (
  save_id uuid primary key,
  draft_id uuid not null references rm_private.mobile_inspection_drafts(id) on delete cascade,
  revision integer not null check (revision > 0),
  device_id uuid not null,
  saved_at timestamptz not null,
  digest bytea not null,
  unique (draft_id, revision)
);

alter table rm_private.mobile_inspection_drafts enable row level security;
alter table rm_private.mobile_inspection_draft_saves enable row level security;
revoke all on rm_private.mobile_inspection_drafts, rm_private.mobile_inspection_draft_saves from public, anon, authenticated, service_role;

create function rm_private.mobile_inspection_model_v1(p_form uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('version', encode(extensions.digest(jsonb_build_array(to_jsonb(f), q.definitions, i.definitions)::text,'sha256'),'hex'),
    'stamp', jsonb_build_object('form',f.updated_at,'questions',q.stamp,'items',i.stamp),
    'definition',jsonb_build_object('model',f.id,'modelVersion',f.updated_at,'questions',q.definitions,'items',i.definitions))
  from public.rm_forms f
  cross join lateral (select coalesce(jsonb_agg(to_jsonb(question) order by question.id),'[]') definitions,
    coalesce(jsonb_object_agg(question.id,question.updated_at),'{}') stamp from public.rm_questoes question where question.form_id=f.id) q
  cross join lateral (select coalesce(jsonb_agg(to_jsonb(item) order by item.id),'[]') definitions,
    coalesce(jsonb_object_agg(item.id,item.updated_at),'{}') stamp from public.rm_itens_questoes item
    join public.rm_questoes question on question.id=item.questao_id where question.form_id=f.id) i
  where f.id=p_form;
$$;

create function rm_private.mobile_inspection_media_refs_v1(p_answers jsonb) returns table(ref text,kind text)
language sql immutable set search_path='' as $$
  select media.ref,media.kind from jsonb_array_elements(p_answers) a cross join lateral (
    select value ref,'photo' kind from jsonb_array_elements_text(coalesce(a->'fotos_urls','[]'))
    union all select a->>'assinatura_url','signature' where nullif(a->>'assinatura_url','') is not null
  ) media where nullif(media.ref,'') is not null;
$$;

create function rm_private.mobile_inspection_media_valid_v1(p_answers jsonb,p_submission uuid,p_project uuid,p_office uuid,p_actor uuid)
returns boolean language sql stable set search_path='' as $$
  select not exists(select 1 from rm_private.mobile_inspection_media_refs_v1(p_answers) media
    where not exists(select 1 from rm_private.mobile_workshop_uploads u
      join storage.objects o on o.bucket_id='rm-documentos' and o.name=u.object_path
      where u.object_path=rm_private.receiving_private_media_path_v1(media.ref) and u.submission_id=p_submission
        and u.project_id=p_project and u.workshop_id=p_office and u.operator_id=p_actor
        and u.kind=media.kind and u.operation='rm_submit_form_inspection_v1' and u.stored_at is not null
        and o.user_metadata->>'sha256'=u.content_sha256));
$$;

create function rm_private.mobile_inspection_stamp_matches_v1(p_current jsonb, p_saved jsonb) returns boolean
language sql stable set search_path = '' as $$
  select jsonb_typeof(p_saved)='object'
    and (p_current->>'form')::timestamptz is not distinct from (p_saved->>'form')::timestamptz
    and jsonb_typeof(p_saved->'questions')='object' and jsonb_typeof(p_saved->'items')='object'
    and not exists (
      select 1 from (values ('questions'),('items')) s(part)
      cross join lateral (
        select a.value current_at,b.value saved_at from jsonb_each_text(p_current->s.part) a
        full join jsonb_each_text(p_saved->s.part) b using (key)
        where a.key is null or b.key is null or a.value::timestamptz is distinct from b.value::timestamptz
      ) mismatch
    );
$$;

create function public.rm_mobile_inspection_draft_v1(
  p_auth_user_id uuid, p_session_id uuid, p_operator_token text, p_workshop_context jsonb,
  p_project_id uuid, p_cell_id uuid, p_form_id uuid, p_command jsonb
) returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '5s' as $$
declare
  identity record; office uuid; target public.rm_celulas_projeto; project public.rm_projetos;
  draft rm_private.mobile_inspection_drafts; receipt rm_private.mobile_inspection_draft_saves;
  action text:=p_command->>'action'; model jsonb; content jsonb:=p_command->'answers';
  expected integer; draft_id uuid; protocol uuid; save_id uuid; digest bytea; started timestamptz;
begin
  if action is null or action not in ('read','save') or jsonb_typeof(p_command) is distinct from 'object'
    or octet_length(p_command::text)>1153434 then
    raise exception 'Comando de rascunho inválido.' using errcode='22023';
  end if;
  select * into identity from rm_private.online_operator_identity_v1(p_auth_user_id,p_session_id,p_operator_token);
  if identity.operator_subject is null then raise exception 'Identifique novamente o operador.' using errcode='28000'; end if;
  office:=rm_private.online_workshop_context_v1(p_workshop_context,p_auth_user_id,identity.operator_subject);
  if office is null or not rm_private.workshop_project_owned_v1(p_project_id,office)
    or not rm_private.workshop_cell_owned_v1(p_cell_id,office) or not rm_private.workshop_read_owned_v1('form_model',p_form_id,office)
    or not rm_private.operator_can_access_cell(identity.operator_subject,p_cell_id) then
    raise exception 'Rascunho indisponível nesta oficina.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text,11));
  select * into target from public.rm_celulas_projeto where projeto_id=p_project_id and celula_id=p_cell_id
    and visibilidade and not retirada and p_form_id=any(forms_ids);
  select * into project from public.rm_projetos where id=p_project_id;
  if target.id is null or project.id is null or not exists(select 1 from public.rm_forms where id=p_form_id and ativo)
    or not rm_private.workshop_project_owned_v1(p_project_id,office) or not rm_private.workshop_cell_owned_v1(p_cell_id,office)
    or not rm_private.workshop_read_owned_v1('form_model',p_form_id,office)
    or not rm_private.operator_can_access_cell(identity.operator_subject,p_cell_id) then
    raise exception 'Alocação ou formulário indisponível.' using errcode='42501';
  end if;
  if clock_timestamp()>=least(identity.expires_at,(p_workshop_context->>'expires_at')::timestamptz,
    (p_workshop_context->>'issued_at')::timestamptz+interval '15 seconds') then
    raise exception 'Confirme novamente a oficina.' using errcode='PT503';
  end if;
  select * into draft from rm_private.mobile_inspection_drafts where workshop_id=office
    and operator_id=identity.operator_subject and allocation_id=target.id and form_id=p_form_id for update;
  if action='read' then
    if draft.id is null then return null; end if;
    return to_jsonb(draft)-'created_by_device'-'updated_by_device';
  end if;
  if target.bloqueada='sim' then raise exception 'A execução está bloqueada.' using errcode='42501'; end if;
  if exists(select 1 from public.rm_registros_formulario f where f.projeto_id=p_project_id
    and f.celula_id=p_cell_id and f.form_id=p_form_id and f.preenchido) then
    raise exception 'Este formulário já foi respondido. As respostas locais foram preservadas.'
      using errcode='PT409',detail='form_already_submitted';
  end if;
  expected:=(p_command->>'expectedRevision')::integer;
  draft_id:=(p_command->>'draftId')::uuid;
  protocol:=(p_command->>'submissionId')::uuid;
  save_id:=(p_command->>'saveId')::uuid;
  started:=(p_command->>'startedAt')::timestamptz;
  if expected is null or expected<0 or draft_id is null or protocol is null or save_id is null or started is null
    or started>clock_timestamp()+interval '5 minutes'
    or jsonb_typeof(content) is distinct from 'array' or jsonb_array_length(content)>1000
    or exists(select 1 from jsonb_array_elements(content) a where jsonb_typeof(a) is distinct from 'object'
      or not exists (select 1 from public.rm_questoes q where q.form_id=p_form_id and q.id::text=a->>'questao_id' and q.tipo<>'subt_tulo')
      or a ? 'resposta_id' or a ? 'revisar' or jsonb_typeof(coalesce(a->'fotos_urls','[]'))<>'array')
    or exists(select 1 from jsonb_array_elements(content) a group by a->>'questao_id' having count(*)>1) then
    raise exception 'Dados do rascunho inválidos.' using errcode='22023';
  end if;
  if draft.id is not null and (draft.id<>draft_id or draft.submission_id<>protocol) then
    raise exception 'Já existe um preenchimento para este operador e alocação.' using errcode='PT409';
  end if;
  if not rm_private.mobile_inspection_media_valid_v1(content,protocol,p_project_id,office,identity.operator_subject) then
    raise exception 'Uma evidência não pertence a este rascunho.' using errcode='42501';
  end if;
  digest:=extensions.digest(p_command::text,'sha256');
  select * into receipt from rm_private.mobile_inspection_draft_saves s where s.save_id=(p_command->>'saveId')::uuid;
  if found then
    if receipt.draft_id is distinct from draft.id or receipt.device_id<>p_auth_user_id or receipt.digest<>digest then
      raise exception 'Protocolo de salvamento divergente.' using errcode='PT409';
    end if;
    return jsonb_build_object('id',draft.id,'submission_id',draft.submission_id,'revision',receipt.revision,'updated_at',receipt.saved_at);
  end if;
  if exists(select 1 from rm_private.mobile_mutation_receipts r where r.client_submission_id=protocol) then
    raise exception 'Este protocolo já foi concluído.' using errcode='PT409';
  end if;
  model:=rm_private.mobile_inspection_model_v1(p_form_id);
  if rm_private.mobile_inspection_stamp_matches_v1(model->'stamp', p_command->'modelStamp') is distinct from true
    or project.equipamento_id is distinct from nullif(p_command->>'equipmentId','')::uuid
    or draft.id is not null and (draft.model_version is distinct from model->>'version' or draft.equipment_id is distinct from project.equipamento_id) then
    raise exception 'Catálogo ou equipamento mudou. Rascunho preservado.' using errcode='PT409';
  end if;
  if coalesce(draft.revision,0)<>expected then raise exception 'O rascunho foi atualizado em outro dispositivo.' using errcode='PT409'; end if;
  if draft.id is null then
    insert into rm_private.mobile_inspection_drafts(id,submission_id,workshop_id,operator_id,allocation_id,form_id,equipment_id,
      model_version,model_snapshot,started_at,updated_at,created_by_device,updated_by_device,revision,answers)
    values(draft_id,protocol,office,identity.operator_subject,target.id,p_form_id,project.equipamento_id,
      model->>'version',(model->'definition')||jsonb_build_object('equipment',project.equipamento_id),started,
      clock_timestamp(),p_auth_user_id,p_auth_user_id,1,content) returning * into draft;
  else
    update rm_private.mobile_inspection_drafts d set answers=content,revision=d.revision+1,updated_at=clock_timestamp(),updated_by_device=p_auth_user_id
      where d.id=draft_id returning * into draft;
  end if;
  insert into rm_private.mobile_inspection_draft_saves(save_id,draft_id,revision,device_id,saved_at,digest)
    values(save_id,draft.id,draft.revision,p_auth_user_id,draft.updated_at,digest);
  return jsonb_build_object('id',draft.id,'submission_id',draft.submission_id,'revision',draft.revision,'updated_at',draft.updated_at);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'Dados do rascunho inválidos.' using errcode='22023';
when unique_violation then
  raise exception 'O identificador do rascunho já está reservado.' using errcode='PT409';
end;
$$;

revoke all on function rm_private.mobile_inspection_model_v1(uuid), rm_private.mobile_inspection_stamp_matches_v1(jsonb,jsonb),
  rm_private.mobile_inspection_media_refs_v1(jsonb),rm_private.mobile_inspection_media_valid_v1(jsonb,uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.rm_mobile_inspection_draft_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_mobile_inspection_draft_v1(uuid,uuid,text,jsonb,uuid,uuid,uuid,jsonb) to service_role;

create function rm_private.begin_inspection_draft_submission_v1(
  p_submission uuid,p_actor uuid,p_device uuid,p_office uuid,p_project uuid,p_params jsonb
) returns uuid language plpgsql set search_path='' as $$
declare
  active rm_private.mobile_inspection_drafts; model jsonb; equipment uuid;
  target_form uuid:=(p_params->>'p_form_id')::uuid; target_cell uuid:=(p_params->>'p_celula_id')::uuid;
  draft_id uuid:=nullif(p_params->>'p_form_draft_id','')::uuid; expected integer;
begin
  -- The original mutation still authenticates replays and checks the full payload digest.
  if exists(select 1 from rm_private.mobile_mutation_receipts r where r.client_submission_id=p_submission
    and r.auth_user_id=p_device and r.operator_id=p_actor and r.rpc_name='rm_submit_form_inspection_v1') then return null; end if;
  select d.* into active from rm_private.mobile_inspection_drafts d join public.rm_celulas_projeto a on a.id=d.allocation_id
    where d.workshop_id=p_office and d.operator_id=p_actor and a.projeto_id=p_project and a.celula_id=target_cell and d.form_id=target_form
    for update of d;
  if draft_id is null and active.id is null then return null; end if;
  expected:=(p_params->>'p_form_draft_revision')::integer;
  if draft_id is null or expected is null or expected<>coalesce(active.revision,0) and not (
      active.revision=expected+1 and exists (select 1 from rm_private.mobile_inspection_draft_saves s
        where s.draft_id=active.id and s.device_id=p_device and s.revision=active.revision
        and s.save_id::text=p_params->>'p_form_draft_save_id')
    )
    or active.id is not null and (active.id<>draft_id or active.submission_id<>p_submission) then
    raise exception 'O rascunho foi alterado em outro dispositivo. Preserve suas respostas.' using errcode='PT409';
  end if;
  model:=rm_private.mobile_inspection_model_v1(target_form);
  select p.equipamento_id into equipment from public.rm_projetos p where p.id=p_project;
  if rm_private.mobile_inspection_stamp_matches_v1(model->'stamp',p_params->'p_form_draft_model_stamp') is distinct from true
    or equipment is distinct from nullif(p_params->>'p_form_draft_equipment_id','')::uuid
    or active.id is not null and (active.model_version is distinct from model->>'version' or active.equipment_id is distinct from equipment) then
    raise exception 'O modelo ou o equipamento mudou. O rascunho foi preservado.' using errcode='PT409';
  end if;
  if not rm_private.mobile_inspection_media_valid_v1(p_params->'p_respostas',p_submission,p_project,p_office,p_actor) then
    raise exception 'Um anexo não foi confirmado para este envio.' using errcode='42501';
  end if;
  return active.id;
end;
$$;

revoke all on function rm_private.begin_inspection_draft_submission_v1(uuid,uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $submission$
declare
  gateway text:=pg_get_functiondef('public.rm_mobile_workshop_mutate_v1(uuid,text,jsonb,text)'::regprocedure);
  decl constant text:=' mutation_result jsonb; confirmation jsonb;';
  write_point constant text:=' mutation_result:=public.rm_mobile_mutate_v1(p_client_submission_id,p_rpc_name,p_params,p_operator_token);';
  finish_point constant text:=' return mutation_result||jsonb_build_object(''confirmacao'',confirmation);';
begin
  if array_length(string_to_array(gateway,decl),1) is distinct from 2
    or array_length(string_to_array(gateway,write_point),1) is distinct from 2
    or array_length(string_to_array(gateway,finish_point),1) is distinct from 2 then
    raise exception 'Unexpected scoped inspection submission contract';
  end if;
  gateway:=replace(gateway,decl,decl||' inspection_draft_id uuid;');
  gateway:=replace(gateway,write_point,$guard$ if p_rpc_name='rm_submit_form_inspection_v1' then
  inspection_draft_id:=rm_private.begin_inspection_draft_submission_v1(p_client_submission_id,permit.operator_id,
    permit.auth_user_id,permit.workshop_id,project,p_params);
 end if;
$guard$||write_point);
  execute replace(gateway,finish_point,$cleanup$ if inspection_draft_id is not null and mutation_result->'resource_deleted' is distinct from 'true'::jsonb then
  if not (mutation_result?'registro_formulario_id') then raise exception 'Recibo definitivo inválido.' using errcode='PT503'; end if;
  delete from rm_private.mobile_inspection_drafts where id=inspection_draft_id and submission_id=p_client_submission_id
    and operator_id=permit.operator_id and workshop_id=permit.workshop_id;
  if not found then raise exception 'O rascunho mudou durante a conclusão.' using errcode='PT409'; end if;
 end if;
$cleanup$||finish_point);
end
$submission$;

do $legacy$
declare
  definition text:=pg_get_functiondef('rm_private.require_mobile_mutation_workshop_v1(uuid,text,jsonb,jsonb,uuid,text)'::regprocedure);
  anchor constant text:=' if not exists(select 1 from rm_private.workshop_legacy_mobile_write_settings where singleton) then return;end if;';
begin
  if array_length(string_to_array(definition,anchor),1) is distinct from 2 then raise exception 'Unexpected legacy inspection contract'; end if;
  execute replace(definition,anchor,$guard$
 if p_rpc='rm_submit_form_inspection_v1' and not exists(select 1 from rm_private.mobile_workshop_mutation_permits a
    where a.submission_id=p_submission and a.rpc_name=p_rpc and a.gateway_xid=pg_current_xact_id_if_assigned())
    and not exists(select 1 from rm_private.mobile_mutation_receipts r where r.client_submission_id=p_submission
      and r.auth_user_id=auth.uid() and r.operator_id=p_operator and r.rpc_name=p_rpc) then
  perform pg_advisory_xact_lock(hashtextextended(p_args->>'p_projeto_id',11));
  if p_args?'p_form_draft_id' or exists(select 1 from rm_private.mobile_inspection_drafts d
    join public.rm_celulas_projeto a on a.id=d.allocation_id where d.operator_id=p_operator
    and a.projeto_id::text=p_args->>'p_projeto_id' and a.celula_id::text=p_args->>'p_celula_id'
    and d.form_id::text=p_args->>'p_form_id') then
    raise exception 'Envie este rascunho pelo aplicativo atualizado. As respostas foram preservadas.' using errcode='PT409';
  end if;
 end if;
$guard$||anchor);
end
$legacy$;

do $files$
declare
  uploader text:=pg_get_functiondef('public.rm_mobile_workshop_upload_v1(uuid,uuid,text,jsonb,uuid,uuid,text,jsonb,uuid,text,text,text,integer,text,boolean)'::regprocedure);
  reader text:=pg_get_functiondef('public.rm_mobile_workshop_media_v1(uuid,uuid,text,jsonb,text[])'::regprocedure);
  upload_anchor constant text:='else p_payload::text end,''UTF8''))';
  read_anchor constant text:='where rm_private.receiving_draft_media_readable_v1(u.url,s.source,office_id,p_auth_user_id,actor_id)';
begin
  if array_length(string_to_array(uploader,upload_anchor),1) is distinct from 2
  or array_length(string_to_array(reader,read_anchor),1) is distinct from 2 then raise exception 'Unexpected inspection draft media contract'; end if;
  execute replace(uploader,upload_anchor,$upload$when p_operation='rm_submit_form_inspection_v1' and p_payload?'p_form_draft_id' then
    jsonb_build_array(p_submission,actor_id,p_reference,p_payload->'p_form_draft_id',p_payload->'p_projeto_id',p_payload->'p_celula_id',p_payload->'p_form_id')::text
  $upload$||upload_anchor);
  execute replace(reader,read_anchor,read_anchor||$read$
    union select u.url,case when f.kind='signature' then 'answer_signature' else 'answer_photo' end from requested u
    join rm_private.mobile_inspection_drafts d on d.workshop_id=office_id and d.operator_id=actor_id
    join public.rm_celulas_projeto a on a.id=d.allocation_id and a.visibilidade and not a.retirada
    join lateral rm_private.mobile_inspection_media_refs_v1(d.answers) f on f.ref=u.url
    where rm_private.workshop_project_owned_v1(a.projeto_id,office_id) and rm_private.workshop_cell_owned_v1(a.celula_id,office_id)
      and rm_private.operator_can_access_cell(actor_id,a.celula_id)
  $read$);
end
$files$;
notify pgrst,'reload schema';
commit;
