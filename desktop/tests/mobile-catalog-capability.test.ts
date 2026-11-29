import assert from 'node:assert/strict';
import test from 'node:test';
import { POST } from '../src/app/api/mobile/catalogo/route';
import { operationService } from '../src/server/operation/session';
import { WorkshopContextError } from '../src/server/web/workshop-context';

const cacheHeader = 'x-em-project-cache';
const id = 'ca780000-0000-4000-8000-000000000001';

function request(authenticated = true) {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (authenticated) headers.set('Authorization', `Bearer ${'a'.repeat(64)}`);
  return new Request('http://localhost/api/mobile/catalogo', {
    method: 'POST', headers, body: JSON.stringify({ operatorToken: 'b'.repeat(64) }),
  });
}

test('only a successful, enabled native catalog read advertises the new project cache', async context => {
  const originalFlag = process.env.EM_NATIVE_PROJECT_CACHE;
  context.after(() => {
    if (originalFlag === undefined) delete process.env.EM_NATIVE_PROJECT_CACHE;
    else process.env.EM_NATIVE_PROJECT_CACHE = originalFlag;
  });
  delete process.env.EM_NATIVE_PROJECT_CACHE;
  const result = {
    deviceId: id, operatorId: id, expiresAt: '2026-12-01T12:00:00Z',
    workshop: { id, code: 'TESTE', revision: 1 },
    data: { kind: 'cells', items: [] },
  } satisfies NonNullable<Awaited<ReturnType<typeof operationService.loadNativeCatalog>>>;
  const read = context.mock.method(operationService, 'loadNativeCatalog', async () => result);

  const enabled = await POST(request());
  assert.equal(enabled.status, 200);
  assert.equal(enabled.headers.get(cacheHeader), 'v1');
  assert.equal(enabled.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await enabled.json(), result);

  process.env.EM_NATIVE_PROJECT_CACHE = 'false';
  const disabled = await POST(request());
  assert.equal(disabled.status, 200);
  assert.equal(disabled.headers.get(cacheHeader), null);
  assert.deepEqual(await disabled.json(), result);

  delete process.env.EM_NATIVE_PROJECT_CACHE;
  const anonymous = await POST(request(false));
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get(cacheHeader), null);

  read.mock.mockImplementation(async () => { throw new WorkshopContextError('WORKSHOP_FORBIDDEN'); });
  const denied = await POST(request());
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get(cacheHeader), null);
});
