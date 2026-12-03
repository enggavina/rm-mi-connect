import assert from 'node:assert/strict';
import test from 'node:test';
import { sealSso, openSso } from '../src/server/web/sso-crypto';
import { readSsoWebAccessByHash } from '../src/server/web/sso-bridge';

test('the portal renews expired tokens once for parallel requests and keeps the same browser session', async t => {
  const localOrigin = 'https://ellpxfbsrbhblyizvbbk.supabase.co';
  const authority = 'https://kxoriwvzmxhatzqcgnht.supabase.co';
  const hash = 'a'.repeat(64);
  const key = Buffer.alloc(32, 2).toString('base64url');
  const id = (value: number) => `16800000-0000-4000-8000-${String(value).padStart(12, '0')}`;
  const subject = id(1), user = id(2), corporateSessionId = id(3), localSessionId = id(4), profileId = id(5), bindingId = id(6);
  const now = Math.floor(Date.now() / 1000), loginTime = now - 3700;
  const config = { EM_SSO_ENABLED: 'true', EM_SSO_ENCRYPTION_KEY: key, EM_CORPORATE_SUPABASE_URL: authority,
    EM_CORPORATE_APP_SLUG: 'em', EM_PUBLIC_ORIGIN: 'https://em.example.test', EM_CORPORATE_PUBLISHABLE_KEY: 'sb_publishable_fixture_only',
    SUPABASE_URL: localOrigin, SUPABASE_ANON_KEY: 'local-public-fixture', EM_SSO_BRIDGE_SERVICE_ROLE_KEY: 'local-service-fixture' };
  for (const [name, value] of Object.entries(config)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
  }
  const person = { id: subject, email: 'operator@mielectric.com.br' };
  const decision = { application: 'em', issuer: authority + '/auth/v1', subject, app_access: true,
    capabilities: ['em.portal.read'], all_employees: false, fields: [], export_allowed: false };
  const profile = { id: profileId, nome: 'Fixture', perfil: 'administrador', status: 'ativo', auth_user_id: user };
  const binding = { binding_id: bindingId, rm_user_id: profileId, auth_user_id: user, profile };
  const jwt = (origin: string, sub: string, session: string, exp: number) => {
    const claims = { iss: origin + '/auth/v1', aud: 'authenticated', role: 'authenticated', sub, session_id: session,
      iat: exp - 3600, exp, aal: 'aal1', amr: [{ method: 'oauth', timestamp: loginTime }] };
    return `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2lnbmF0dXJl`;
  };
  const old = { corporate: { accessToken: jwt(authority, subject, corporateSessionId, now - 100), sessionId: corporateSessionId,
    refreshToken: 'corporate-old', user: person, expiresAt: (now - 100) * 1000, decision },
    localToken: jwt(localOrigin, user, localSessionId, now - 100), localRefreshToken: 'local-old',
    binding, localSessionId, expiresAt: (now - 100) * 1000 };
  const record = { ciphertext: sealSso(old, 'session', key), binding_id: bindingId, local_session_id: localSessionId, renewable: true, renewing: false };
  const renewedCorporate = jwt(authority, subject, corporateSessionId, now + 3599);
  const renewedLocal = jwt(localOrigin, user, localSessionId, now + 3599);
  let lease: string | null = null, corporateRefreshes = 0, localRefreshes = 0, decisions = 0;
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input)), body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    if (url.origin === localOrigin && url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop();
      if (name === 'rm_sso_binding_v1') return Response.json(binding);
      assert.equal(body.p_hash, hash);
      if (name === 'rm_sso_session_get_v2') return Response.json(record);
      if (name === 'rm_sso_session_claim_renewal_v1') {
        if (lease || body.p_ciphertext !== record.ciphertext) return Response.json(false);
        lease = body.p_renewal_id;
        record.renewing = true;
        return Response.json(true);
      }
      if (name === 'rm_sso_session_finish_renewal_v1') {
        assert.equal(body.p_renewal_id, lease);
        assert.ok(body.p_ciphertext);
        assert.ok(Date.parse(body.p_expires_at) > Date.now());
        record.ciphertext = body.p_ciphertext;
        record.renewing = false;
        lease = null;
        return Response.json(true);
      }
    }
    if (url.pathname === '/auth/v1/token') {
      assert.equal(url.searchParams.get('grant_type'), 'refresh_token');
      const isCorporate = url.origin === authority;
      if (isCorporate) corporateRefreshes++; else { assert.equal(url.origin, localOrigin); localRefreshes++; }
      const side = isCorporate ? 'corporate' : 'local';
      assert.equal(body.refresh_token, `${side}-old`);
      return Response.json({ access_token: isCorporate ? renewedCorporate : renewedLocal, refresh_token: `${side}-new`,
        expires_in: 3599, token_type: 'bearer', user: isCorporate ? person : { id: user } });
    }
    if (url.pathname === '/auth/v1/user') {
      const bearer = new Headers(init?.headers).get('authorization');
      if (url.origin === localOrigin) { assert.equal(bearer, `Bearer ${renewedLocal}`); return Response.json({ id: user }); }
      assert.equal(url.origin, authority);
      assert.equal(bearer, `Bearer ${renewedCorporate}`);
      return Response.json({ ...person, email_confirmed_at: new Date(loginTime * 1000).toISOString(),
        identities: [{ user_id: subject, provider: 'azure', updated_at: new Date(loginTime * 1000).toISOString() }] });
    }
    if (url.origin === authority && url.pathname === '/rest/v1/authorized_users') return Response.json([{ id: id(7), auth_user_id: subject, email: person.email, is_active: true }]);
    if (url.origin === localOrigin && url.pathname === '/rest/v1/rm_users') return Response.json([profile]);
    if (url.origin === 'https://acessos.miconnect.app.br' && url.pathname === '/authorization/v1/me/access') {
      decisions++;
      return Response.json(decision);
    }
    assert.fail(`Unexpected endpoint ${url.origin}${url.pathname}`);
  };

  const results = await Promise.all([readSsoWebAccessByHash(hash), readSsoWebAccessByHash(hash)]);
  for (const access of results) {
    assert.equal(access.state, 'authenticated');
    assert.equal(access.sso?.sessionHash, hash);
    assert.equal(access.sso?.subject, subject);
  }
  assert.deepEqual({ corporateRefreshes, localRefreshes, decisions }, { corporateRefreshes: 1, localRefreshes: 1, decisions: 2 });
  const next = openSso(record.ciphertext, 'session', key) as typeof old;
  assert.equal(next.localRefreshToken, 'local-new');
  assert.equal(next.corporate.refreshToken, 'corporate-new');
  assert.equal(next.localSessionId, localSessionId);
});
