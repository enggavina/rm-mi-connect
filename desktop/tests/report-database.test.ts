import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportDatabase } from '../src/server/reports/database';

test('report RPCs work with the EM Railway server configuration and reject a different Supabase project', async () => {
  const target = 'https://ellpxfbsrbhblyizvbbk.supabase.co';
  const keys = ['SUPABASE_URL', 'EM_SSO_BRIDGE_SERVICE_ROLE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
  const previous = keys.map(key => [key, process.env[key]] as const);
  const originalFetch = globalThis.fetch;
  try {
    process.env.SUPABASE_URL = target;
    process.env.EM_SSO_BRIDGE_SERVICE_ROLE_KEY = 'local-em-fixture';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    globalThis.fetch = async (resource, options) => {
      assert.equal(String(resource), `${target}/rest/v1/rpc/rm_report_job_claim_v1`);
      const headers = new Headers(options?.headers);
      assert.equal(headers.get('authorization'), 'Bearer local-em-fixture');
      assert.equal(options?.redirect, 'error');
      return Response.json(null);
    };
    const result = await reportDatabase().rpc('rm_report_job_claim_v1');
    assert.equal(result.error, null);
    process.env.SUPABASE_URL = 'https://unrelated.supabase.test';
    assert.throws(reportDatabase, /Invalid EM report database/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
