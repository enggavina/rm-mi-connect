begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

alter table rm_private.sso_sessions
  add column renewable boolean not null default false,
  add column renewal_id uuid,
  add column renewal_until timestamptz,
  add constraint rm_sso_session_renewal_lease check (
    (renewal_id is null and renewal_until is null)
    or (renewable and renewal_id is not null and renewal_until is not null)
  );

create function public.rm_sso_session_put_v2(p_hash text,p_binding_id uuid,p_local_session_id uuid,
  p_ciphertext text,p_expires_at timestamptz) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform public.rm_sso_session_put_v1(p_hash,p_binding_id,p_local_session_id,p_ciphertext,p_expires_at);
  update rm_private.sso_sessions set renewable=true where hash=p_hash;
end
$$;

create function public.rm_sso_session_get_v2(p_hash text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ciphertext',s.ciphertext,'binding_id',s.binding_id,
    'local_session_id',s.local_session_id,'renewable',s.renewable,
    'renewing',coalesce(s.renewal_until>statement_timestamp(),false))
  from rm_private.sso_sessions s join rm_private.sso_identity_bindings b on b.id=s.binding_id
    join public.rm_users u on u.id=b.rm_user_id and u.auth_user_id=b.auth_user_id
    join auth.sessions a on a.id=s.local_session_id and a.user_id=b.auth_user_id
  where s.hash=p_hash and (s.renewable or s.expires_at>statement_timestamp())
    and (a.not_after is null or a.not_after>statement_timestamp())
    and b.enabled and u.status='ativo' and u.perfil in ('administrador','padr_o','auditor');
$$;

-- Compare the encrypted envelope as well as the lease, so a second request can
-- never rotate the same provider tokens after another request has saved them.
create function public.rm_sso_session_claim_renewal_v1(p_hash text,p_ciphertext text,p_renewal_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_renewal_id is null then return false; end if;
  update rm_private.sso_sessions s set renewal_id=p_renewal_id,renewal_until=clock_timestamp()+interval '60 seconds'
  where s.hash=p_hash and s.renewable and s.ciphertext=p_ciphertext
    and s.expires_at<=clock_timestamp()+interval '2 minutes'
    and (s.renewal_until is null or s.renewal_until<=clock_timestamp())
    and public.rm_sso_session_get_v2(s.hash) is not null;
  return found;
end
$$;

create function public.rm_sso_session_finish_renewal_v1(p_hash text,p_renewal_id uuid,
  p_ciphertext text,p_expires_at timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if p_ciphertext is null and p_expires_at is null then
    update rm_private.sso_sessions set renewal_id=null,renewal_until=null
      where hash=p_hash and renewal_id=p_renewal_id;
    return found;
  end if;
  if p_ciphertext is null or octet_length(p_ciphertext) not between 16 and 65536
    or p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=clock_timestamp()
    or p_expires_at>clock_timestamp()+interval '1 hour' then
    raise exception 'Renovação de sessão SSO inválida.' using errcode='22023';
  end if;
  update rm_private.sso_sessions s set ciphertext=p_ciphertext,expires_at=p_expires_at,
    updated_at=clock_timestamp(),renewal_id=null,renewal_until=null
    where s.hash=p_hash and s.renewal_id=p_renewal_id and s.renewal_until>clock_timestamp()
      and public.rm_sso_session_get_v2(s.hash) is not null;
  return found;
end
$$;

create function public.rm_sso_session_end_v2(p_hash text) returns text
language sql security definer set search_path='' as $$
  delete from rm_private.sso_sessions where hash=p_hash returning ciphertext;
$$;

revoke all on function public.rm_sso_session_put_v2(text,uuid,uuid,text,timestamptz),
  public.rm_sso_session_get_v2(text),public.rm_sso_session_claim_renewal_v1(text,text,uuid),
  public.rm_sso_session_finish_renewal_v1(text,uuid,text,timestamptz),public.rm_sso_session_end_v2(text)
  from public,anon,authenticated,service_role;
grant execute on function public.rm_sso_session_put_v2(text,uuid,uuid,text,timestamptz),
  public.rm_sso_session_get_v2(text),public.rm_sso_session_claim_renewal_v1(text,text,uuid),
  public.rm_sso_session_finish_renewal_v1(text,uuid,text,timestamptz),public.rm_sso_session_end_v2(text)
  to service_role;

notify pgrst,'reload schema';
commit;
