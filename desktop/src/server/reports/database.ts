import { createClient } from '@supabase/supabase-js';
import { required } from '@/server/config';

/** Report RPCs accept only the EM server credential and verify the user's current workshop in SQL. */
export function reportDatabase() {
  const url = required('SUPABASE_URL');
  if (url !== 'https://ellpxfbsrbhblyizvbbk.supabase.co') throw new Error('Invalid EM report database');
  return createClient(url, required('EM_SSO_BRIDGE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (resource, init) => {
      const timeout = AbortSignal.timeout(25_000);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      return fetch(resource, { ...init, cache: 'no-store', redirect: 'error', signal });
    } },
  });
}
