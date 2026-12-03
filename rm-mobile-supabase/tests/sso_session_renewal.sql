\set ON_ERROR_STOP on
begin;

create function pg_temp.check(value boolean, message text) returns void language plpgsql as $$
begin
  if value is distinct from true then raise exception 'FAIL: %',message; end if;
end
$$;

insert into auth.users(id) values('16800000-0000-4000-8000-000000000001');
insert into public.rm_users(id,auth_user_id,nome,perfil) values
 ('26800000-0000-4000-8000-000000000001','16800000-0000-4000-8000-000000000001','Renewal fixture','administrador');
insert into auth.sessions(id,user_id) values
 ('36800000-0000-4000-8000-000000000001','16800000-0000-4000-8000-000000000001');
insert into rm_private.sso_identity_bindings(id,issuer,subject,rm_user_id,auth_user_id,enabled,approved_by,approved_at) values
 ('46800000-0000-4000-8000-000000000001','https://kxoriwvzmxhatzqcgnht.supabase.co/auth/v1',
  '56800000-0000-4000-8000-000000000001','26800000-0000-4000-8000-000000000001','16800000-0000-4000-8000-000000000001',
  true,'26800000-0000-4000-8000-000000000001',clock_timestamp());

select pg_temp.check(not exists(
  select 1 from pg_proc p cross join (values('anon'),('authenticated')) as r(role_name)
  where p.pronamespace='public'::regnamespace and p.proname in ('rm_sso_session_put_v2','rm_sso_session_get_v2',
    'rm_sso_session_claim_renewal_v1','rm_sso_session_finish_renewal_v1','rm_sso_session_end_v2')
    and has_function_privilege(r.role_name,p.oid,'execute')
),'customer roles cannot read or refresh the encrypted envelope');

set local role service_role;
select public.rm_sso_session_put_v1(repeat('a',64),'46800000-0000-4000-8000-000000000001',
  '36800000-0000-4000-8000-000000000001','opaque-legacy-fixture',clock_timestamp()+interval '5 minutes');
select public.rm_sso_session_put_v2(repeat('b',64),'46800000-0000-4000-8000-000000000001',
  '36800000-0000-4000-8000-000000000001','opaque-renewable-fixture',clock_timestamp()+interval '5 minutes');
select pg_temp.check((public.rm_sso_session_get_v2(repeat('a',64))->>'renewable')::boolean=false,'old session remains readable and non-renewable');
select pg_temp.check(not public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-renewable-fixture',
  '66800000-0000-4000-8000-000000000001'),'fresh tokens are not rotated');

reset role;
update rm_private.sso_sessions set expires_at=clock_timestamp()-interval '15 minutes';
set local role service_role;
select pg_temp.check(public.rm_sso_session_get_v2(repeat('a',64)) is null,'expired legacy session requires sign-in');
select pg_temp.check(public.rm_sso_session_get_v1(repeat('b',64)) is null,'expired access tokens remain invalid for legacy operations');
select pg_temp.check(public.rm_sso_session_get_v2(repeat('b',64))->>'ciphertext'='opaque-renewable-fixture','renewable session survives token expiry');
select pg_temp.check(public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-renewable-fixture',
  '66800000-0000-4000-8000-000000000001'),'first renewal receives the lease');
select pg_temp.check(not public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-renewable-fixture',
  '66800000-0000-4000-8000-000000000002'),'second request cannot rotate the same tokens');
select pg_temp.check(not public.rm_sso_session_finish_renewal_v1(repeat('b',64),'66800000-0000-4000-8000-000000000002',
  'opaque-unowned-fixture',clock_timestamp()+interval '1 minute'),'unowned update refused');
select pg_temp.check(public.rm_sso_session_finish_renewal_v1(repeat('b',64),'66800000-0000-4000-8000-000000000001',
  null,null),'temporary provider failure releases the lease for retry');
select pg_temp.check(public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-renewable-fixture',
 '66800000-0000-4000-8000-000000000002'),'authorized retry can recover');
select pg_temp.check(public.rm_sso_session_finish_renewal_v1(repeat('b',64),'66800000-0000-4000-8000-000000000002',
  'opaque-refreshed-fixture',clock_timestamp()+interval '1 minute'),'refresh extends protected operation expiry');
select pg_temp.check(public.rm_sso_session_get_v1(repeat('b',64))->>'ciphertext'='opaque-refreshed-fixture','existing protected operation sees refreshed token expiry');
select pg_temp.check(not public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-renewable-fixture',
  '66800000-0000-4000-8000-000000000001'),'outdated envelope never starts another renewal');
select pg_temp.check(public.rm_sso_session_claim_renewal_v1(repeat('b',64),'opaque-refreshed-fixture',
  '66800000-0000-4000-8000-000000000001'),'valid envelope can renew');
select pg_temp.check(public.rm_sso_session_end_v2(repeat('b',64))='opaque-refreshed-fixture','explicit logout takes and deletes the session');
select pg_temp.check(not public.rm_sso_session_finish_renewal_v1(repeat('b',64),'66800000-0000-4000-8000-000000000001',
 'opaque-replaced-fixture',clock_timestamp()+interval '1 minute'),'in-flight renewal cannot revive a logged-out session');
select pg_temp.check(public.rm_sso_session_get_v2(repeat('b',64)) is null,'logged-out session stays unavailable');

select public.rm_sso_session_put_v2(repeat('c',64),'46800000-0000-4000-8000-000000000001',
  '36800000-0000-4000-8000-000000000001','opaque-revocation-fixture',clock_timestamp()+interval '1 minute');
reset role;
update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id='36800000-0000-4000-8000-000000000001';
set local role service_role;
select pg_temp.check(public.rm_sso_session_get_v2(repeat('c',64)) is null,'Auth lifetime and revocation still apply');
select pg_temp.check(not public.rm_sso_session_claim_renewal_v1(repeat('c',64),'opaque-revocation-fixture',
  '66800000-0000-4000-8000-000000000001'),'invalid upstream session cannot renew');
reset role;
rollback;
