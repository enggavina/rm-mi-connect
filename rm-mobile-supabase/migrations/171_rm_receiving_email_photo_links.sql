begin;
set local lock_timeout='5s';

alter table rm_private.receiving_notifications add column media_ready_at timestamptz, add column links_expires_at timestamptz;

create table rm_private.receiving_email_photo_links (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references rm_private.receiving_notifications(submission_id) on delete cascade,
 upload_id uuid not null,
 photo_id uuid not null,
 title text not null check(length(title) between 1 and 400),
 sort_index integer not null,
 access_key bytea not null default extensions.gen_random_bytes(32) check(octet_length(access_key)=32),
 revoked_at timestamptz,
 unique(submission_id,photo_id)
);
alter table rm_private.receiving_email_photo_links enable row level security;
revoke all on rm_private.receiving_email_photo_links from public,anon,authenticated,service_role;

-- Only the originals declared in the completed native receipt qualify.
-- Check the registered photo and immutable private upload against Storage.
create function rm_private.receiving_email_photo_files_v1(p_submission uuid)
returns table(photo_id uuid,upload_id uuid,title text,sort_index int,object_path text)
language sql stable set search_path='' as $$
 select distinct on (u.id) f.id,u.id,
  coalesce(nullif(left(btrim(f.titulo),400),''),nullif(left(btrim(entry.value->>'titulo'),400),''),'Foto '||entry.ord),
  entry.ord::integer,u.object_path
 from rm_private.receiving_notifications n
 join rm_private.mobile_mutation_receipts r on r.client_submission_id=n.submission_id
  and r.rpc_name='rm_submit_recebimento_v1' and r.result->>'projeto_id'=n.project_id::text
  and r.result->>'resource_deleted' is distinct from 'true'
 cross join lateral jsonb_array_elements(case when jsonb_typeof(r.params->'p_fotos_recebimento')='array'
  then r.params->'p_fotos_recebimento' else '[]'::jsonb end) with ordinality entry(value,ord)
 join rm_private.mobile_workshop_uploads u on u.object_path=rm_private.receiving_private_media_path_v1(entry.value->>'foto_url')
  and u.submission_id=n.submission_id and u.project_id=n.project_id and u.workshop_id=n.workshop_id
  and u.auth_user_id=r.auth_user_id and u.operator_id=r.operator_id
  and u.operation in ('receiving_draft','rm_submit_recebimento_v1') and u.kind='photo' and u.stored_at is not null
  and u.mime_type in ('image/png','image/jpeg')
 join storage.objects o on o.bucket_id='rm-documentos' and o.name=u.object_path
  and o.metadata->>'size'=u.byte_size::text and o.metadata->>'mimetype'=u.mime_type and o.user_metadata->>'sha256'=u.content_sha256
 join public.rm_fotos f on f.projeto_id=n.project_id and f.foto_url=entry.value->>'foto_url' and f.etapa='recebimento' and not f.lixeira
 where n.submission_id=p_submission and rm_private.workshop_project_owned_v1(n.project_id,n.workshop_id)
 order by u.id,entry.ord,f.id
$$;

create function rm_private.finalize_receiving_email_media_v1(p_submission uuid,p_completed_at timestamptz)
returns void language plpgsql set search_path='' as $$
declare photos jsonb; expected integer; matched integer;
begin
 perform 1 from rm_private.receiving_notifications where submission_id=p_submission
  and status='pending' and attempts=0 and media_ready_at is null for update;
 if not found then return; end if;
 select coalesce(r.params->'p_fotos_recebimento','[]') into photos
  from rm_private.mobile_mutation_receipts r join rm_private.receiving_notifications n on n.submission_id=r.client_submission_id
  where r.client_submission_id=p_submission and r.rpc_name='rm_submit_recebimento_v1'
  and r.result->>'projeto_id'=n.project_id::text and r.result->>'resource_deleted' is distinct from 'true';
 if not found then return; end if;
 if jsonb_typeof(photos) is distinct from 'array' then expected:=-1;
 else
  select case when count(*) filter(where nullif(entry->>'foto_url','') is null)>0 then -1
   else count(distinct entry->>'foto_url') end into expected from jsonb_array_elements(photos) entry;
 end if;
 select count(*) into matched from rm_private.receiving_email_photo_files_v1(p_submission);
 if expected<>matched or matched>100 then
  update rm_private.receiving_notifications set status='review',last_error='receiving_photos_unavailable' where submission_id=p_submission;
  return;
 end if;
 insert into rm_private.receiving_email_photo_links(submission_id,upload_id,photo_id,title,sort_index)
  select p_submission,f.upload_id,f.photo_id,f.title,f.sort_index from rm_private.receiving_email_photo_files_v1(p_submission) f;
 update rm_private.receiving_notifications set media_ready_at=p_completed_at,next_attempt_at=clock_timestamp(),
  snapshot=jsonb_set(jsonb_set(snapshot,'{schema_version}','2'),'{solicitacao,anexos_pendentes}','false')
 where submission_id=p_submission;
end $$;

create or replace function rm_private.receiving_request_effects_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' and new.creation_phase is not null then
  perform rm_private.record_receiving_request_v1(new.submission_id,new.project_id,new.equipment_id,new.operator_id,
   new.workshop_id,coalesce(new.opened_at,new.completed_at),new.creation_phase='open');
 end if;
 if new.completed_at is not null and (tg_op='INSERT' or old.completed_at is null) then
  perform rm_private.finalize_receiving_email_media_v1(new.submission_id,new.completed_at);
 end if;
 return new;
end $$;

drop trigger receiving_request_effects on rm_private.receiving_workshop_protocols;
create trigger receiving_request_effects after insert or update of completed_at on rm_private.receiving_workshop_protocols
for each row execute function rm_private.receiving_request_effects_v1();

create function rm_private.receiving_legacy_photo_ready_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from rm_private.workshop_legacy_mobile_write_settings where singleton)
  and not exists(select 1 from rm_private.mobile_receiving_workshop_permits p
   where p.submission_id=new.client_submission_id and p.gateway_xid=pg_current_xact_id_if_assigned()) then
  perform rm_private.finalize_receiving_email_media_v1(new.client_submission_id,new.created_at);
 end if;
 return new;
end $$;
create trigger receiving_legacy_photo_ready after insert on rm_private.mobile_mutation_receipts
for each row when(new.rpc_name='rm_submit_recebimento_v1') execute function rm_private.receiving_legacy_photo_ready_v1();

create function rm_private.receiving_email_photo_token_v1(p_id uuid,p_key bytea) returns text
language sql immutable strict set search_path='' as $$
 select p_id::text||'.'||encode(extensions.hmac(convert_to(p_id::text,'UTF8'),p_key,'sha256'),'hex')
$$;

do $claim$
declare
 body text:=pg_get_functiondef('public.rm_claim_receiving_notification_v1(jsonb)'::regprocedure);
 gate constant text:='where q.status in (''pending'',''retry'',''processing'') and q.next_attempt_at<=now_at';
 route constant text:='delivery=coalesce(q.delivery,p_routes->(q.snapshot->''oficina''->>''codigo''))';
 shape constant text:='''snapshot'',job.snapshot,''delivery''';
begin
 if array_length(string_to_array(body,gate),1) is distinct from 2
  or array_length(string_to_array(body,route),1) is distinct from 2
  or array_length(string_to_array(body,shape),1) is distinct from 2 then raise exception 'Unexpected receiving email queue'; end if;
 body:=replace(body,gate,gate||' and q.media_ready_at is not null');
 body:=replace(body,route,route||$expiry$,
  links_expires_at=coalesce(q.links_expires_at,now_at+make_interval(days=>case
    when p_routes->(q.snapshot->'oficina'->>'codigo')->>'linkDays' ~ '^([1-9]|[12][0-9]|30)$'
    then (p_routes->(q.snapshot->'oficina'->>'codigo')->>'linkDays')::integer else 7 end))
 $expiry$);
 execute replace(body,shape,$links$'snapshot',job.snapshot||jsonb_build_object('fotos',
  (select coalesce(jsonb_agg(jsonb_build_object('titulo',l.title,'token',rm_private.receiving_email_photo_token_v1(l.id,l.access_key),
   'expira_em',job.links_expires_at) order by l.sort_index,l.id),'[]')
   from rm_private.receiving_email_photo_links l where l.submission_id=job.submission_id)), 'delivery'$links$);
end
$claim$;

create function public.rm_resolve_receiving_email_photo_v1(p_token text) returns text
language plpgsql stable security definer set search_path='' as $$
declare link_id uuid;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[0-9a-f]{64}$' then return null; end if;
 link_id:=split_part(p_token,'.',1)::uuid;
 return (select f.object_path from rm_private.receiving_email_photo_links l
  join rm_private.receiving_notifications n using(submission_id)
  join lateral rm_private.receiving_email_photo_files_v1(l.submission_id) f on f.photo_id=l.photo_id and f.upload_id=l.upload_id
  where l.id=link_id and l.revoked_at is null and n.links_expires_at>statement_timestamp()
   and p_token=rm_private.receiving_email_photo_token_v1(l.id,l.access_key));
end $$;

revoke all on function rm_private.receiving_email_photo_files_v1(uuid),rm_private.finalize_receiving_email_media_v1(uuid,timestamptz),
 rm_private.receiving_legacy_photo_ready_v1(),rm_private.receiving_email_photo_token_v1(uuid,bytea),
 public.rm_resolve_receiving_email_photo_v1(text) from public,anon,authenticated,service_role;
grant execute on function public.rm_resolve_receiving_email_photo_v1(text) to service_role;
notify pgrst,'reload schema';
commit;
