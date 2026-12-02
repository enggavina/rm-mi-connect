-- The surrounding mobile_receiving_workshops suite provides scoped identities.
savepoint notification_contract;
insert into public.rm_celulas(id,nome) values (pg_temp.rx_id(71),'Recebimento'),(pg_temp.rx_id(72),'Recebimento');
insert into rm_private.workshop_cell_ownership(cell_id,workshop_id)
values (pg_temp.rx_id(71),pg_temp.rx_id(1)),(pg_temp.rx_id(72),pg_temp.rx_id(2));

create function pg_temp.receiving_project(cell uuid, project uuid, mode text) returns jsonb language sql as $$
 select public.rm_mobile_workshop_project_cache_v1(pg_temp.rx_id(11),pg_temp.rx_id(12),repeat('6',64),
  pg_temp.rx_context(1),mode,cell,project,case when mode='list' then 1 end,null,null,null)
$$;

create function pg_temp.receiving_notice_args(id uuid, phase text, photo text, invoice text default null) returns jsonb language sql as $$
 select jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.rx_payload(id,phase),
  '{p_fotos_recebimento,0,foto_url}',to_jsonb(photo)),
  '{p_receiving_draft_snapshot,fotos,0,uri}',to_jsonb(photo)),
  '{p_arquivo_nota_fiscal_url}',coalesce(to_jsonb(invoice),'null'::jsonb)),
  '{p_receiving_draft_snapshot,arquivoNotaFiscal}',coalesce(to_jsonb(invoice),'null'::jsonb))
$$;

do $notification$
declare
 sid uuid:=pg_temp.rx_id(73); qr uuid:=pg_temp.rx_id(75); asset uuid:=pg_temp.rx_id(76); invoice_asset uuid:=pg_temp.rx_id(77);
 project uuid; equipment uuid; allocation uuid; response jsonb; job jsonb; retry jsonb;
 open_args jsonb; complete_args jsonb; reserved jsonb; object_path text; invoice_path text; link text; invoice_link text; expiry timestamptz;
 reference text:='file:///qa/'||asset::text||'.png';
 invoice_reference text:='file:///qa/'||invoice_asset::text||'.png';
 digest constant text:=repeat('a',64);
 addresses constant jsonb:='{"to":["example@example.invalid"],"cc":[],"from":"em@example.invalid","fromName":"EM","portalOrigin":"https://em.example.invalid"}';
 routes constant jsonb:=jsonb_build_object('BMA',addresses);
begin
 perform pg_temp.rx_check(not exists(select 1 from rm_private.receiving_notifications where submission_id=pg_temp.rx_id(30)),
  'a failed receiving creates no mail job');
 open_args:=pg_temp.receiving_notice_args(sid,'open',reference,invoice_reference);
 response:=pg_temp.rx_call(sid,'open',open_args);
 project:=(response->>'projeto_id')::uuid; equipment:=(response->>'equipamento_id')::uuid;
 select n.allocation_id into allocation from rm_private.receiving_notifications n where n.submission_id=sid;
 perform pg_temp.rx_check(allocation is not null and exists(select 1 from public.rm_celulas_projeto a
  where a.id=allocation and a.projeto_id=project and a.celula_id=pg_temp.rx_id(71) and a.visibilidade),
  'the new request creates exactly one allocation in its own receiving cell');
 perform pg_temp.rx_check(not exists(select 1 from public.rm_fotos f where f.projeto_id=project),
  'receiving can be listed before its photo uploads');
 perform pg_temp.rx_check(pg_temp.receiving_project(pg_temp.rx_id(71),project,'list') is null,
  'a workshop match does not grant access to the receiving cell');
 insert into public.rm_tablet_celula_users(celula_id,identidade_id)
 values(pg_temp.rx_id(71),pg_temp.rx_id(14)),(pg_temp.rx_id(72),pg_temp.rx_id(14));
 response:=pg_temp.receiving_project(pg_temp.rx_id(71),project,'list');
 perform pg_temp.rx_check(response->>'total'='1' and response::text like '%'||project::text||'%'
  and pg_temp.receiving_project(pg_temp.rx_id(71),project,'project') is not null
  and pg_temp.receiving_project(pg_temp.rx_id(72),project,'project') is null,
  'authorized app can see and open the request only in its workshop and cell');
 response:=public.rm_web_project_equipment_snapshot_v1(project);
 perform pg_temp.rx_check(response @> '{"has_project_route":false,"can_change_type":true,"has_receiving_entry_allocation":true}',
  'a receiving allocation leaves the type editable before operational work');
 perform pg_temp.rx_check(not has_table_privilege('authenticated','rm_private.receiving_notifications','select')
  and not has_function_privilege('authenticated','public.rm_claim_receiving_notification_v1(jsonb)','execute')
  and not has_function_privilege('authenticated','public.rm_claim_receiving_notification_with_invoice_v1(jsonb)','execute')
  and not has_function_privilege('anon','public.rm_resolve_receiving_email_photo_v1(text)','execute')
  and not has_function_privilege('anon','public.rm_resolve_receiving_email_invoice_v1(text)','execute')
  and not has_table_privilege('service_role','rm_private.receiving_email_invoice_links','select'),
  'only the backend can claim mail jobs');
 perform pg_temp.rx_check(public.rm_claim_receiving_notification_with_invoice_v1(routes) is null
  and not exists(select 1 from rm_private.receiving_email_photo_links where submission_id=sid),
  'the opening is visible but the worker cannot claim before the photo receipt');
 reserved:=public.rm_mobile_workshop_upload_v1(pg_temp.rx_id(11),pg_temp.rx_id(12),repeat('6',64),pg_temp.rx_context(1),
  pg_temp.rx_id(1),sid,'rm_submit_recebimento_v1',open_args,asset,'photo',reference,'image/png',112,digest,false);
 object_path:=reserved->>'path';
 insert into storage.objects(bucket_id,name,metadata,user_metadata)
 values('rm-documentos',object_path,'{"size":112,"mimetype":"image/png"}',jsonb_build_object('sha256',digest));
 perform public.rm_mobile_workshop_upload_v1(pg_temp.rx_id(11),pg_temp.rx_id(12),repeat('6',64),pg_temp.rx_context(1),
  pg_temp.rx_id(1),sid,'rm_submit_recebimento_v1',open_args,asset,'photo',reference,'image/png',112,digest,true);
 reserved:=public.rm_mobile_workshop_upload_v1(pg_temp.rx_id(11),pg_temp.rx_id(12),repeat('6',64),pg_temp.rx_context(1),
  pg_temp.rx_id(1),sid,'rm_submit_recebimento_v1',open_args,invoice_asset,'document',invoice_reference,'image/png',113,digest,false);
 invoice_path:=reserved->>'path';
 insert into storage.objects(bucket_id,name,metadata,user_metadata)
 values('rm-documentos',invoice_path,'{"size":113,"mimetype":"image/png"}',jsonb_build_object('sha256',digest));
 perform public.rm_mobile_workshop_upload_v1(pg_temp.rx_id(11),pg_temp.rx_id(12),repeat('6',64),pg_temp.rx_context(1),
  pg_temp.rx_id(1),sid,'rm_submit_recebimento_v1',open_args,invoice_asset,'document',invoice_reference,'image/png',113,digest,true);
 perform pg_temp.rx_check(public.rm_claim_receiving_notification_with_invoice_v1(routes) is null,
  'upload storage alone is insufficient before the completed receiving receipt');
 complete_args:=pg_temp.receiving_notice_args(sid,'complete',
  'https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||object_path,
  'https://ellpxfbsrbhblyizvbbk.supabase.co/storage/v1/object/authenticated/rm-documentos/'||invoice_path);
 response:=pg_temp.rx_call(sid,'complete',complete_args);
 perform pg_temp.rx_check(response->>'projeto_id'=project::text, 'completing attachments retains the same project');
 perform pg_temp.rx_check(public.rm_claim_receiving_notification_with_invoice_v1(jsonb_build_object('BRJ',addresses)) is null
  and not exists(select 1 from rm_private.receiving_email_invoice_links where submission_id=sid),
  'a mail route for another workshop cannot claim this request');
 job:=public.rm_claim_receiving_notification_with_invoice_v1(routes);
 link:=job->'snapshot'->'fotos'->0->>'token';
 invoice_link:=job #>> '{snapshot,nota_fiscal_foto,token}';
 expiry:=(job->'snapshot'->'fotos'->0->>'expira_em')::timestamptz;
 perform pg_temp.rx_check(job->>'submission_id'=sid::text and job->'snapshot'->'solicitacao'->>'nota_fiscal'='NF-066'
  and job->'snapshot'->>'schema_version'='2' and job->'snapshot'->'solicitacao'->>'anexos_pendentes'='false'
  and jsonb_array_length(job->'snapshot'->'fotos')=1
  and (job->>'retry_until')::timestamptz>statement_timestamp()+interval '13 minutes'
  and expiry>statement_timestamp()+interval '6 days'
  and public.rm_claim_receiving_notification_v1(routes) is null,'one complete job exposes one labeled expiring photo link');
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_photo_v1(link)=object_path
  and public.rm_resolve_receiving_email_photo_v1(left(link,-1)||'x') is null,
  'valid token returns only its exact private path and changed token is refused');
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_invoice_v1(invoice_link)=invoice_path
  and (job #>> '{snapshot,nota_fiscal_foto,expira_em}')::timestamptz=expiry
  and public.rm_resolve_receiving_email_photo_v1(invoice_link) is null
  and public.rm_resolve_receiving_email_invoice_v1(link) is null,
  'the separate invoice link resolves only the authenticated invoice in the same protocol');
 update storage.objects set user_metadata='{}' where bucket_id='rm-documentos' and name=invoice_path;
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_invoice_v1(invoice_link) is null,
  'changed storage evidence invalidates the invoice link');
 update storage.objects set user_metadata=jsonb_build_object('sha256',digest) where bucket_id='rm-documentos' and name=invoice_path;
 update rm_private.receiving_notifications set links_expires_at=statement_timestamp()-interval '1 second' where submission_id=sid;
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_photo_v1(link) is null
  and public.rm_resolve_receiving_email_invoice_v1(invoice_link) is null,'expired grants are refused');
 update rm_private.receiving_notifications set links_expires_at=expiry where submission_id=sid;
 perform pg_temp.rx_check(not public.rm_finish_receiving_notification_v1(sid,gen_random_uuid(),'accepted','provider-1',null)
  and public.rm_finish_receiving_notification_v1(sid,(job->>'lease')::uuid,'retry',null,'provider_http_503')
  and public.rm_claim_receiving_notification_v1(routes) is null,'failure keeps the request and respects the scheduled retry');
 update rm_private.receiving_notifications set next_attempt_at=clock_timestamp(),
  first_attempt_at=first_attempt_at-interval '14 minutes' where submission_id=sid;
 perform pg_temp.rx_check(public.rm_claim_receiving_notification_v1(routes) is null,
  'no new Brevo attempt is reserved after the idempotency window');
 perform pg_temp.rx_check(exists(select 1 from rm_private.receiving_notifications n where n.submission_id=sid
   and n.status='review' and n.last_error='delivery_confirmation_expired'),
  'an expired lease is retained for review');
 update rm_private.receiving_notifications set status='retry',
  first_attempt_at=(job->>'retry_until')::timestamptz-interval '14 minutes' where submission_id=sid;
 update rm_private.receiving_notifications set next_attempt_at=clock_timestamp() where submission_id=sid;
 retry:=public.rm_claim_receiving_notification_with_invoice_v1(jsonb_build_object('BMA',addresses||'{"to":["changed@example.invalid"],"linkDays":1}'));
 perform pg_temp.rx_check(retry->'snapshot'=job->'snapshot' and retry->'delivery'=job->'delivery'
   and retry->>'lease'<>job->>'lease'
   and retry->>'retry_until'=job->>'retry_until'
   and public.rm_finish_receiving_notification_v1(sid,(retry->>'lease')::uuid,'accepted','<202612020110.79327754505@smtp-relay.mailin.fr>',null),
  'retry freezes recipients and deadline and stores the Brevo message identifier');
 perform pg_temp.rx_check(public.rm_claim_receiving_notification_v1(routes) is null
  and exists(select 1 from rm_private.receiving_notifications n where n.submission_id=sid
   and n.status='accepted' and n.accepted_at is not null
   and n.provider_id='<202612020110.79327754505@smtp-relay.mailin.fr>' and n.attempts=2),
  'accepted mail is audited and cannot be sent again');
 response:=pg_temp.rx_call(sid,'complete',complete_args);
 update public.rm_projetos set numero='OS-TESTE' where id=project;
 perform pg_temp.rx_check(response->>'projeto_id'=project::text and exists(select 1 from public.rm_fotos f where f.projeto_id=project)
  and (select count(*)=1 from rm_private.receiving_notifications n where n.project_id=project)
  and (select count(*)=1 from public.rm_celulas_projeto a where a.projeto_id=project)
  and public.rm_claim_receiving_notification_v1(routes) is null,
  'upload completion and opening the OS preserve the same allocation and produce no second email');
 update rm_private.receiving_email_photo_links set revoked_at=clock_timestamp() where submission_id=sid;
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_photo_v1(link) is null,'revoked grant is refused');
 update rm_private.receiving_email_invoice_links set revoked_at=clock_timestamp() where submission_id=sid;
 perform pg_temp.rx_check(public.rm_resolve_receiving_email_invoice_v1(invoice_link) is null,'revoked invoice link is refused');
 response:=pg_temp.rx_call(qr,'open',pg_temp.rx_payload(qr,'open')||jsonb_build_object('p_projeto_id',project));
 perform pg_temp.rx_check(response->>'projeto_id'=project::text
  and not exists(select 1 from rm_private.receiving_notifications n where n.submission_id=qr),
  'check-in for an existing project creates no new notification');
 insert into public.rm_tipos_equipamento(id,nome) values(pg_temp.rx_id(74),'Tipo de homologação');
 insert into rm_private.workshop_catalog_ownership(object_kind,object_id,workshop_id)
 values('equipment_type',pg_temp.rx_id(74),pg_temp.rx_id(1));
 insert into public.rm_celula_tipos_equipamento(celula_id,tipo_equipamento_id,ativo,visibilidade)
 values(pg_temp.rx_id(71),pg_temp.rx_id(74),true,true);
 update public.rm_equipamentos set tipo_equipamento_id=pg_temp.rx_id(74) where id=equipment;
 response:=rm_private.initialize_project_route_v1(project,pg_temp.rx_id(14),gen_random_uuid());
 perform pg_temp.rx_check(response->>'celulas_materializadas'='1'
  and (select count(*)=1 from public.rm_celulas_projeto a where a.projeto_id=project and a.id=allocation)
  and (rm_private.project_route_state_v1(project)->>'has_project_route')::boolean,
  'classifying the equipment promotes the receiving allocation without replacing its ID');
end
$notification$;
select 'PASS: receiving email includes separately scoped, expiring and revocable equipment and invoice photo links' result;
rollback to savepoint notification_contract;
release savepoint notification_contract;
