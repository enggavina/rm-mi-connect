begin;
set local lock_timeout='5s';

-- A job already attempted with the previous transport cannot safely change providers.
update rm_private.receiving_notifications
set status='review',last_error='provider_transition_unconfirmed',lease=null,lease_until=null
where status in ('pending','processing','retry') and attempts>0;

-- The single-message Brevo API documents a 15-minute idempotency window.
-- Leave one minute for time differences and the in-flight request.
do $brevo$
declare
 claim text:=pg_get_functiondef('public.rm_claim_receiving_notification_v1(jsonb)'::regprocedure);
 finish text:=pg_get_functiondef('public.rm_finish_receiving_notification_v1(uuid,uuid,text,text,text)'::regprocedure);
 previous_window constant text:='interval ''23 hours''';
 lease_field constant text:='''lease'',job.lease,';
 outcomes constant text:='(''accepted'',''retry'',''failed'')';
 provider_regex constant text:='^[a-zA-Z0-9_-]{1,128}$';
begin
 if cardinality(string_to_array(claim,previous_window)) is distinct from 2
   or cardinality(string_to_array(claim,lease_field)) is distinct from 2
   or cardinality(string_to_array(finish,outcomes)) is distinct from 2
   or cardinality(string_to_array(finish,provider_regex)) is distinct from 2 then
   raise exception 'Unexpected receiving notification contract';
 end if;
 claim:=replace(claim,previous_window,'interval ''14 minutes''');
 execute replace(claim,lease_field,lease_field||'''retry_until'',job.first_attempt_at+interval ''14 minutes'',');
 finish:=replace(finish,outcomes,'(''accepted'',''retry'',''failed'',''review'')');
 execute replace(finish,provider_regex,'^([a-zA-Z0-9_-]{1,128}|<[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+>)$');
end
$brevo$;

notify pgrst,'reload schema';
commit;
