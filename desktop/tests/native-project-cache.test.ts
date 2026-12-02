import test from 'node:test';
import assert from 'node:assert/strict';
import { readNativeProjectCache, saveNativeProjectCover, type NativeProjectSelection } from '../src/server/operation/project-cache';
import { browserProjectCode, browserProjectFilters, operationCellCatalogPage } from '../src/server/operation/browser-catalog';
import { WorkshopContextError } from '../src/server/web/workshop-context';
import { resolveWorkshopArchive, resolveWorkshopMedia } from '../src/server/web/workshop-media';

const id = (n: number) => `97000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const cell = id(1), project = id(2), allocation = id(3), office = id(4), operator = id(5);
const stamp = '2026-11-29T20:00:00.000+00:00';
const revision = 'ab'.repeat(32);
const token = 'x'.repeat(70), operatorToken = 'a'.repeat(64);
const root = { workshop_id: office, operator_id: operator, cell_id: cell, cell_name: 'Recebimento' };
const summary = { project_id: project, allocation_id: allocation, number: 'OS-177', name: 'Motor', client: 'Cliente', equipment: null,
  status: 'em_dia', deadline: null, front_photo_url: null, updated_at: stamp, allocation_updated_at: stamp,
  approved_count: 1, approval_log_count: 2, pending_approval: false, blocked: false };
const coreTables = { rm_celulas: [{ id: cell, updated_at: stamp, nome: root.cell_name }], rm_projetos: [{ id: project, updated_at: stamp }],
  rm_celulas_projeto: [{ id: allocation, updated_at: stamp, celula_id: cell, projeto_id: project }],
  rm_equipamentos: [], rm_clientes: [], rm_tipos_equipamento: [], rm_users: [] };
const projectSnapshot = { ...root, mode: 'project', project_id: project, revision, unchanged: false,
  tables: { ...coreTables, rm_aprovacoes_etapas: [], rm_logs_aprovacao: [] } };

test('browser catalog accepts the Android filters and only canonical project labels', () => {
  assert.deepEqual(browserProjectFilters.parse({ page: '2', q: '  Motor  ', status: 'waiting', workshopId: office }),
    { page: 2, q: 'Motor', status: 'waiting' });
  for (const invalid of [{ page: '0' }, { page: '10001' }, { page: ['1', '2'] }, { q: 'a'.repeat(121) },
    { status: 'pendente,waiting' }, { qr: '<script>' }]) {
    assert.equal(browserProjectFilters.safeParse(invalid).success, false);
  }
  assert.equal(browserProjectCode.parse({ cellId: cell, code: project.toUpperCase() }).code, project);
  for (const code of [`https://example.test/${project}`, 'OS-177', ['first', 'second']]) {
    assert.equal(browserProjectCode.safeParse({ cellId: cell, code }).success, false);
  }
});

test('web cell projection drops full catalog records and preserves the Android code and order fields', () => {
  const result = operationCellCatalogPage.parse({ workshop_id: office, table: 'rm_celulas', complete: true,
    rows: [{ id: cell, nome: 'Ensaios', codigo: 'CEL-1', ordem: 3, indice: null, updated_at: stamp, bubble_id: 'legacy', metadata: 'not rendered' }] });
  assert.deepEqual(result.rows, [{ id: cell, nome: 'Ensaios', codigo: 'CEL-1', ordem: 3, indice: null, updated_at: stamp }]);
  assert.equal(operationCellCatalogPage.safeParse({ ...result, table: 'rm_users' }).success, false);
});

function request(input: unknown, options: { token?: string; enabled?: boolean; result?: unknown; error?: string; denied?: boolean } = {}) {
  const calls: NativeProjectSelection[] = [];
  const bearer = options.token ?? token;
  const response = readNativeProjectCache(new Request('https://workshop.example/api/mobile/projetos', {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }), { enabled: options.enabled ?? true, load: async (receivedToken, delegation, selection) => {
    calls.push(selection);
    assert.equal(receivedToken, token);
    assert.equal(delegation, operatorToken);
    if (options.denied) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    return { data: options.result ?? null, error: options.error ? { code: options.error } : null };
  } });
  return { response, calls };
}

test('qualified device requests return one exact paginated projection with safe cache headers', async () => {
  const f = request({ operatorToken, mode: 'list', cellId: cell, search: ' OS-177 ', status: 'em_dia', page: 2 }, {
    result: { ...root, mode: 'list', page: 2, total: 26, items: [summary] },
  });
  const response = await f.response;
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('X-EM-Project-Cache'), 'v1');
  assert.deepEqual(f.calls, [{ mode: 'list', cellId: cell, page: 2, search: 'OS-177', status: 'em_dia' }]);
  assert.deepEqual(await response.json(), { ...root, mode: 'list', page: 2, total: 26, items: [summary] });
});

test('untrusted selectors or disabled capability do not reach the authorization and project readers', async () => {
  const base = { operatorToken, cellId: cell };
  for (const invalid of [
    { ...base, mode: 'offline' }, { ...base, mode: 'list', workshopId: office }, { ...base, mode: 'list', revision },
    { ...base, mode: 'list', projectId: project, page: 2 }, { ...base, mode: 'list', search: 'q'.repeat(121) },
    { ...base, mode: 'forms', projectId: project, page: 1 }, { ...base, mode: 'forms', projectId: project, revision: 'wrong' },
  ]) {
    const f = request(invalid);
    assert.equal((await f.response).status, 400);
    assert.equal(f.calls.length, 0);
  }
  const disabled = request({ ...base, mode: 'list' }, { enabled: false });
  assert.equal((await disabled.response).status, 503);
  assert.equal(disabled.calls.length, 0);
  const anonymous = request({ ...base, mode: 'list' }, { token: '' });
  assert.equal((await anonymous.response).status, 401);
  assert.equal(anonymous.calls.length, 0);
});

test('cover changes accept only project and photo identities and reject divergent receipts', async () => {
  const photo = id(9);
  const input = { operatorToken, cellId: cell, projectId: project, photoId: photo };
  const receipt = { workshop_id: office, operator_id: operator, cell_id: cell, project_id: project, photo_id: photo };
  const call = (body: object, bearer = token, data = receipt) => saveNativeProjectCover(new Request('https://workshop.example/api/mobile/projetos/capa', {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), async (jwt, delegation, selection) => {
    assert.equal(jwt, token);
    assert.equal(delegation, operatorToken);
    assert.deepEqual(selection, { cellId: cell, projectId: project, photoId: photo });
    return { data, error: null };
  });
  assert.equal((await call(input, '')).status, 401);
  assert.equal((await call({ ...input, photoUrl: 'https://example.test/photo.jpg' })).status, 400);
  assert.equal((await call(input, token, { ...receipt, project_id: id(10) })).status, 503);
  assert.deepEqual(await (await call(input)).json(), receipt);
});

test('snapshot variants preserve an authoritative empty table and reject incomplete or mismatched responses', async () => {
  const input = { operatorToken, mode: 'project', cellId: cell, projectId: project };
  assert.equal((await request(input, { result: projectSnapshot }).response).status, 200);
  const unchanged = { ...projectSnapshot, unchanged: true, tables: {} };
  assert.deepEqual(await (await request({ ...input, revision }, { result: unchanged }).response).json(), unchanged);
  for (const result of [
    unchanged, { ...projectSnapshot, project_id: id(11) }, { ...projectSnapshot, cell_name: 'Outra célula' },
    { ...projectSnapshot, tables: coreTables }, { ...projectSnapshot, tables: { ...projectSnapshot.tables, rm_docs: [] } },
    { ...projectSnapshot, tables: { ...projectSnapshot.tables, rm_celulas_projeto: [{ id: allocation, updated_at: stamp,
      projeto_id: project, celula_id: id(11) }] } },
  ]) assert.equal((await request(input, { result }).response).status, 503);
  const exact = { operatorToken, mode: 'list', cellId: cell, projectId: project };
  assert.equal((await request(exact, { result: { ...root, mode: 'list', page: 1, total: 1,
    items: [{ ...summary, project_id: id(11) }] } }).response).status, 503);
});

test('the client can distinguish a genuine authorization refusal from unsupported or transient responses', async () => {
  const input = { operatorToken, mode: 'offline', cellId: cell, projectId: project };
  for (const [flags, status] of [[{}, 404], [{ denied: true }, 403], [{ error: '28000' }, 401],
    [{ error: 'PT413' }, 413], [{ error: 'PT503' }, 503]] as const) {
    const response = await request(input, flags).response;
    assert.equal(response.status, status);
    assert.equal(response.headers.get('X-EM-Project-Cache'), 'v1');
    assert.deepEqual(Object.keys(await response.json()), ['error']);
  }
});

test('card thumbnails sign only a transformed scoped photo and never return its original', async () => {
  const origin = 'https://test.supabase.co';
  const path = `mobile-oficina/${office}/${project}/${allocation}.jpg`;
  const photo = `${origin}/storage/v1/object/authenticated/rm-documentos/${path}`;
  const signed = `${origin}/storage/v1/render/image/sign/rm-documentos/${path}?token=preview`;
  assert.equal(await resolveWorkshopMedia(photo, origin, 'project_photo', async (bucket, object) => {
    assert.equal(bucket, 'rm-documentos'); assert.equal(object, path);return signed;
  }, true), signed);
  assert.equal(await resolveWorkshopMedia(photo, origin, 'document', async () => assert.fail('wrong source must not sign'), true), null);
  assert.equal(await resolveWorkshopMedia(photo, origin, 'project_photo', async () => signed.replace('/render/image/', '/object/'), true), null);
  assert.equal(await resolveWorkshopArchive(`acervo-oficina/${office}/${revision}.pdf`, origin,
    async () => assert.fail('document must not sign'), office, true), null);
  assert.equal(await resolveWorkshopArchive(`acervo-oficina/${id(9)}/${revision}.jpg`, origin,
    async () => assert.fail('wrong office must not sign'), office, true), null);
});
