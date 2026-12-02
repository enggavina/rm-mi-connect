begin;
set local lock_timeout='5s';

create table rm_private.receiving_email_invoice_links (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null unique references rm_private.receiving_notifications(submission_id) on delete cascade,
 upload_id uuid not null,
 access_key bytea not null default extensions.gen_random_bytes(32) check(octet_length(access_key)=32),
 revoked_at timestamptz
);
alter table rm_private.receiving_email_invoice_links enable row level security;
revoke all on rm_private.receiving_email_invoice_links from public,anon,authenticated,service_role;

-- Only the JPG or PNG declared by the original receiving protocol qualifies.
create function rm_private.receiving_email_invoice_file_v1(p_submission uuid)
returns table(upload_id uuid,object_path text)
language sql stable set search_path='' as $$
 select u.id,u.object_path
 from rm_private.receiving_notifications n
 join rm_private.mobile_mutation_receipts r on r.client_submission_id=n.submission_id
  and r.rpc_name='rm_submit_recebimento_v1' and r.result->>'projeto_id'=n.project_id::text
  and r.result->>'resource_deleted' is distinct from 'true'
 join public.rm_projetos p on p.id=n.project_id and p.arquivo_nota_fiscal_url=r.params->>'p_arquivo_nota_fiscal_url'
 join rm_private.mobile_workshop_uploads u on u.object_path=rm_private.receiving_private_media_path_v1(p.arquivo_nota_fiscal_url)
  and u.submission_id=n.submission_id and u.project_id=n.project_id and u.workshop_id=n.workshop_id
  and u.auth_user_id=r.auth_user_id and u.operator_id=r.operator_id and u.stored_at is not null
  and u.operation in('receiving_draft','rm_submit_recebimento_v1') and u.kind='document'
  and ((u.mime_type='image/jpeg' and right(u.object_path,4)='.jpg') or (u.mime_type='image/png' and right(u.object_path,4)='.png'))
 join storage.objects o on o.bucket_id='rm-documentos' and o.name=u.object_path
  and o.metadata->>'size'=u.byte_size::text and o.metadata->>'mimetype'=u.mime_type and o.user_metadata->>'sha256'=u.content_sha256
 where n.submission_id=p_submission and n.media_ready_at is not null
  and rm_private.workshop_project_owned_v1(n.project_id,n.workshop_id)
$$;
revoke all on function rm_private.receiving_email_invoice_file_v1(uuid) from public,anon,authenticated,service_role;

-- Keep the existing lease, idempotency window and routing. Freeze the
-- optional preview only on the first attempt, using the same expiration.
create function public.rm_claim_receiving_notification_with_invoice_v1(p_routes jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job jsonb; submission uuid; invoice jsonb;
begin
 job:=public.rm_claim_receiving_notification_v1(p_routes);
 if job is null then return null; end if;
 submission:=(job->>'submission_id')::uuid;
 insert into rm_private.receiving_email_invoice_links(submission_id,upload_id)
  select n.submission_id,f.upload_id from rm_private.receiving_notifications n
  join lateral rm_private.receiving_email_invoice_file_v1(n.submission_id) f on true
  where n.submission_id=submission and n.attempts=1
  on conflict(submission_id) do nothing;
 select jsonb_build_object('token',rm_private.receiving_email_photo_token_v1(l.id,l.access_key),'expira_em',n.links_expires_at)
  into invoice from rm_private.receiving_email_invoice_links l join rm_private.receiving_notifications n using(submission_id)
  where l.submission_id=submission;
 return case when invoice is null then job else jsonb_set(job,'{snapshot,nota_fiscal_foto}',invoice) end;
end
$$;
revoke all on function public.rm_claim_receiving_notification_with_invoice_v1(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.rm_claim_receiving_notification_with_invoice_v1(jsonb) to service_role;

create function public.rm_resolve_receiving_email_invoice_v1(p_token text)
returns text language plpgsql stable security definer set search_path='' as $$
declare link_id uuid;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[0-9a-f]{64}$' then return null; end if;
 link_id:=split_part(p_token,'.',1)::uuid;
 return (select f.object_path from rm_private.receiving_email_invoice_links l
  join rm_private.receiving_notifications n using(submission_id)
  join lateral rm_private.receiving_email_invoice_file_v1(l.submission_id) f on f.upload_id=l.upload_id
  where l.id=link_id and l.revoked_at is null and n.links_expires_at>statement_timestamp()
   and p_token=rm_private.receiving_email_photo_token_v1(l.id,l.access_key));
end
$$;
revoke all on function public.rm_resolve_receiving_email_invoice_v1(text) from public,anon,authenticated,service_role;
grant execute on function public.rm_resolve_receiving_email_invoice_v1(text) to service_role;

notify pgrst,'reload schema';
commit;
