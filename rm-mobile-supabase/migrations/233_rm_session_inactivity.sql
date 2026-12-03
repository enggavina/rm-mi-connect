begin;
set local lock_timeout='5s';

create table rm_private.inactivity_settings (
 singleton boolean primary key default true check(singleton),
 web boolean not null default false,
 mobile boolean not null default false
);
insert into rm_private.inactivity_settings default values;
alter table rm_private.inactivity_settings enable row level security;
revoke all on rm_private.inactivity_settings from public,anon,authenticated,service_role;

alter table rm_private.sso_sessions add column last_activity_at timestamptz not null default statement_timestamp();
do $migration$
declare
 source text := pg_get_functiondef('public.rm_sso_session_get_v2(text)'::regprocedure);
 anchor constant text := 'where s.hash=p_hash and (s.renewable or s.expires_at>statement_timestamp())';
begin
 if strpos(source,anchor)=0 then raise exception 'O contrato da sessão SSO mudou.'; end if;
 execute replace(source,anchor,anchor||$s$
    and (not (select web from rm_private.inactivity_settings)
      or s.last_activity_at+interval '10 minutes'>statement_timestamp())$s$);
end
$migration$;

create function public.rm_sso_session_activity_v1(p_hash text,p_touch boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare last_seen timestamptz; checked_at timestamptz;
begin
 if not (select web from rm_private.inactivity_settings) then return '{"enabled":false}'::jsonb; end if;
 select s.last_activity_at into last_seen from rm_private.sso_sessions s where s.hash=p_hash for update;
 checked_at:=clock_timestamp();
 if last_seen is null or last_seen+interval '10 minutes'<=checked_at or
   public.rm_sso_session_get_v2(p_hash) is null then
   return '{"enabled":true,"expired":true}'::jsonb;
 end if;
 if p_touch then
   last_seen:=checked_at;
   update rm_private.sso_sessions set last_activity_at=last_seen where hash=p_hash;
 end if;
 return jsonb_build_object('enabled',true,'expired',false,'remaining_ms',
   floor(extract(epoch from (last_seen+interval '10 minutes'-checked_at))*1000)::integer);
end
$$;
revoke all on function public.rm_sso_session_activity_v1(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_session_activity_v1(text,boolean) to service_role;

-- The existing delegation expiry is already checked by the native gateway and
-- the legacy mobile mutations. Keep its original limit when activity extends it.
alter table rm_private.operator_delegations add column inactivity_limit_at timestamptz;
create function rm_private.settings_apply_operator_inactivity_v1() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (select mobile from rm_private.inactivity_settings) then
   new.inactivity_limit_at:=new.expires_at;
   new.expires_at:=least(new.expires_at,clock_timestamp()+interval '10 minutes');
 end if;
 return new;
end
$$;
create trigger rm_operator_inactivity_start before insert on rm_private.operator_delegations
 for each row execute function rm_private.settings_apply_operator_inactivity_v1();
revoke all on function rm_private.settings_apply_operator_inactivity_v1() from public,anon,authenticated,service_role;

create function public.rm_mobile_operator_activity_v1(p_operator_token text,p_touch boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 delegation rm_private.operator_delegations;
 checked_at timestamptz;
 actor uuid := auth.uid();
 session_id uuid := nullif(auth.jwt()->>'session_id','')::uuid;
begin
 if not (select mobile from rm_private.inactivity_settings) then return '{"enabled":false}'::jsonb; end if;
 if actor is null or p_operator_token is null or p_operator_token !~ '^[0-9a-f]{64}$' then
   raise exception 'Identificação inválida.' using errcode='28000';
 end if;
 select d.* into delegation from rm_private.operator_delegations d
  where d.token_hash=extensions.digest(p_operator_token,'sha256') and d.auth_user_id=actor for update;
 checked_at:=clock_timestamp();
 if not found or delegation.revoked or delegation.expires_at<=checked_at or not exists (
   select 1 from rm_private.online_operator_identity_v1(actor,session_id,p_operator_token)
 ) then return '{"enabled":true,"expired":true}'::jsonb; end if;
 -- Pre-existing sessions keep their prior policy until that operator identifies again.
 if delegation.inactivity_limit_at is null then return '{"enabled":false}'::jsonb; end if;
 if p_touch then
   delegation.expires_at:=least(delegation.inactivity_limit_at,checked_at+interval '10 minutes');
   update rm_private.operator_delegations set expires_at=delegation.expires_at where token_hash=delegation.token_hash;
 end if;
 return jsonb_build_object('enabled',true,'expired',false,'expires_at',delegation.expires_at,
   'remaining_ms',floor(extract(epoch from (delegation.expires_at-checked_at))*1000)::integer);
end
$$;
revoke all on function public.rm_mobile_operator_activity_v1(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.rm_mobile_operator_activity_v1(text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
