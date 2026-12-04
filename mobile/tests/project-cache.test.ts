import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import { fetchProjectPage, fetchProjectSnapshot, saveProjectCover, tablesInSection, type ProjectPage, type ProjectSection, type ProjectSnapshot } from '../src/core/project-cache';
import { PROJECT_CACHE_DDL, cellIsDenied, denyCell, denyProject, loadProjectPage, loadStoredSection, projectIsPinned, pruneProjectCache, setProjectPin,
  storeProjectPage, storeSection, unpreparedPins, type ProjectCacheSql } from '../src/core/project-cache-store';
import { displayProjectNumber } from '../src/domain/project-number';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const office = id(1), actor = id(2), cell = id(3), project = id(4), allocation = id(5);
const scope = { workshop: office, actor };
const session = { deviceToken: 'device-token', operatorToken: 'operator-token', workshopId: office, operatorId: actor };
const changedAt = '2026-11-29T21:00:00Z';
const identity = { workshop_id: office, operator_id: actor, cell_id: cell, cell_name: 'Rebobinamento' };
const summary: ProjectPage['items'][number] = { project_id: project, allocation_id: allocation, allocation_updated_at: changedAt,
  updated_at: changedAt, number: 'OS-29', name: 'Motor', client: 'Cliente', equipment: 'Motor de indução', status: 'em_dia', deadline: null,
  front_photo_url: null, approved_count: 1, approval_log_count: 2, pending_approval: false, blocked: false };
const list: ProjectPage = { ...identity, mode: 'list', page: 1, total: 1, items: [summary] };
const query = { cellId: cell, page: 1 };

function snapshot(mode: ProjectSection, projectId = project, revision = 'a'.repeat(64)): ProjectSnapshot {
  return { ...identity, project_id: projectId, mode, revision, tables: {
    ...Object.fromEntries(tablesInSection(mode).map(table => [table, []])),
    rm_celulas: [{ id: cell, nome: identity.cell_name }], rm_projetos: [{ id: projectId, numero: 'OS-29', nome: 'Motor', updated_at: changedAt }],
    rm_celulas_projeto: [{ id: allocation, projeto_id: projectId, celula_id: cell, visibilidade: true, updated_at: changedAt }],
  } };
}

function json(value: unknown, status = 200, capability = true): Response {
  return Response.json(value, { status, headers: capability ? { 'X-EM-Project-Cache': 'v1' } : {} });
}

test('project cards remain a separate paged projection and the exact QR never accepts a foreign project', async () => {
  const result = await fetchProjectPage(session, { ...query, search: '  motor  ', status: 'em_dia' }, async (url, init) => {
    assert.match(String(url), /\/api\/mobile\/projetos$/);
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer device-token');
    assert.deepEqual(JSON.parse(String(init?.body)), { ...query, search: 'motor', status: 'em_dia', mode: 'list', includeCover: true, operatorToken: 'operator-token' });
    return json(list);
  });
  assert.deepEqual(result, list);
  await assert.rejects(fetchProjectPage(session, { ...query, projectId: project }, async () => json({ ...list,
    items: [{ ...summary, project_id: id(18) }] })), { status: 503 });
  await assert.rejects(fetchProjectPage(session, query, async () => json({ ...list, workshop_id: id(19) })), { status: 503 });
});

test('a saved cover requires the matching workshop, operator, cell, project and photo receipt', async () => {
  const photo = id(30);
  const receipt = { ...identity, project_id: project, photo_id: photo };
  await saveProjectCover(session, cell, project, photo, async (url, init) => {
    assert.match(String(url), /\/api\/mobile\/projetos\/capa$/);
    assert.deepEqual(JSON.parse(String(init?.body)), { cellId: cell, projectId: project, photoId: photo, operatorToken: 'operator-token' });
    return json(receipt);
  });
  for (const key of ['workshop_id', 'operator_id', 'cell_id', 'project_id', 'photo_id'] as const) {
    await assert.rejects(saveProjectCover(session, cell, project, photo, async () => json({ ...receipt, [key]: id(39) })), { status: 503 });
  }
  await assert.rejects(saveProjectCover(session, cell, project, photo, async () => json({}, 409)), { status: 409 });
});

test('a section version is reusable only after a full authorized snapshot and explicit matching revision', async () => {
  const ready = snapshot('offline');
  const loaded = await fetchProjectSnapshot(session, cell, project, 'offline', undefined, async () => json({ ...ready, unchanged: false }));
  assert.deepEqual(loaded, ready);
  const unchanged = { ...ready, unchanged: true, tables: {} };
  assert.equal(await fetchProjectSnapshot(session, cell, project, 'offline', ready, async (_url, init) => {
    assert.equal(JSON.parse(String(init?.body)).revision, ready.revision);
    return json(unchanged);
  }), ready);
  await assert.rejects(fetchProjectSnapshot(session, cell, project, 'offline', null, async () => json(unchanged)), { status: 503 });
  const { rm_fotos: omitted, ...incomplete } = ready.tables;
  assert.ok(omitted);
  await assert.rejects(fetchProjectSnapshot(session, cell, project, 'offline', ready, async () => json({ ...ready, tables: incomplete, unchanged: false })), { status: 503 });
  await assert.rejects(fetchProjectSnapshot(session, cell, project, 'offline', ready, async () => json({}, 404, false)), { status: 503 });
  await assert.rejects(fetchProjectSnapshot(session, cell, project, 'offline', ready, async () => json({}, 404)), { status: 404 });
});

function database() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(PROJECT_CACHE_DDL + `CREATE TABLE local_form_drafts (operador_id TEXT,status TEXT);
    CREATE TABLE local_rpc_outbox(id TEXT,status TEXT); CREATE TABLE local_queue_meta(id TEXT,actor_id TEXT);
    CREATE TABLE local_meta(key TEXT,value TEXT);`);
  const db: ProjectCacheSql = {
    async getFirstAsync<T>(sql: string, ...values: SQLInputValue[]) { return sqlite.prepare(sql).get(...values) as T ?? null; },
    async getAllAsync<T>(sql: string, ...values: SQLInputValue[]) { return sqlite.prepare(sql).all(...values) as T[]; },
    async runAsync(sql, ...values) { return sqlite.prepare(sql).run(...values); },
  };
  return { db, sqlite };
}

test('the old prefix works online and offline while the cached identifier keeps its original characters', async () => {
  const number = '001-02 #3 / A';
  const legacyNumber = 'OS ' + number;
  assert.equal(displayProjectNumber(legacyNumber), number);
  assert.equal(displayProjectNumber('  os \t' + number + ' '), '  ' + number + ' ');
  assert.equal(displayProjectNumber('OS-29'), 'OS-29');
  const page = { ...list, items: [{ ...summary, number: legacyNumber }] };
  const { db, sqlite } = database();
  try {
    await storeProjectPage(db, scope, query, page, 2);
    for (const search of [number, legacyNumber]) {
      const online = await fetchProjectPage(session, { ...query, search }, async (_url, init) => {
        assert.equal(JSON.parse(String(init?.body)).search, number);
        return json(page);
      });
      assert.equal(online.items[0].number, legacyNumber);
      const offline = await loadProjectPage(db, scope, { ...query, search }, true);
      assert.equal(offline?.items[0].project_id, project);
      assert.equal(offline?.items[0].number, legacyNumber);
    }
  } finally {
    sqlite.close();
  }
});

test('scoped snapshots are atomic, pins survive partial downloads, and stale responses never restore a refused project', async () => {
  const { db, sqlite } = database();
  try {
    await setProjectPin(db, scope, cell, project, true, 1);
    await storeSection(db, scope, snapshot('project'), 2);
    await storeProjectPage(db, scope, query, list, 2);
    assert.deepEqual((await unpreparedPins(db, scope)).map(row => ({ ...row })), [{ cell, project }]);
    assert.equal(await loadStoredSection(db, scope, cell, project, 'forms'), null);
    const offline = snapshot('offline');
    const photo = id(30);
    const coverUrl = 'https://example.invalid/cover.jpg';
    offline.tables.rm_projetos![0].foto_capa_id = photo;
    offline.tables.rm_fotos = [
      { id: id(29), projeto_id: project, tipo_recebimento: 'frente', foto_url: 'https://example.invalid/front.jpg' },
      { id: photo, projeto_id: project, foto_url: coverUrl },
    ];
    await storeSection(db, scope, offline, 3);
    assert.equal((await loadProjectPage(db, scope, query, true))?.items[0].cover_photo_url, coverUrl);
    assert.deepEqual(await unpreparedPins(db, scope), []);
    const forms = await loadStoredSection(db, scope, cell, project, 'forms');
    assert.equal(forms?.snapshot.mode, 'forms');
    assert.equal(forms?.snapshot.tables.rm_fotos, undefined);
    assert.deepEqual(forms?.snapshot.tables.rm_questoes, []);
    assert.equal(await loadStoredSection(db, scope, cell, project, 'forms', true), null);
    assert.equal(await loadStoredSection(db, { ...scope, actor: id(11) }, cell, project, 'offline'), null);
    assert.equal(await loadProjectPage(db, { ...scope, workshop: id(12) }, query, true), null);
    assert.deepEqual((await loadProjectPage(db, scope, { ...query, search: 'motor' }, true))?.items.map(item => item.project_id), [project]);
    await denyProject(db, scope, cell, project, 6);
    await storeSection(db, scope, snapshot('offline', project, 'b'.repeat(64)), 5);
    assert.equal(await loadStoredSection(db, scope, cell, project, 'offline'), null);
    assert.deepEqual((await loadProjectPage(db, scope, query, true))?.items, []);
    assert.equal(await projectIsPinned(db, scope, cell, project), true);
    await storeSection(db, scope, snapshot('offline', project, 'c'.repeat(64)), 7);
    await storeSection(db, scope, snapshot('offline', project, 'a'.repeat(64)), 4);
    assert.equal((await loadStoredSection(db, scope, cell, project, 'offline'))?.snapshot.revision, 'c'.repeat(64));
  } finally { sqlite.close(); }
});

test('cache cleanup drops only older unpinned packages, preserving pending originals and explicit pins', async () => {
  const { db, sqlite } = database();
  try {
    await setProjectPin(db, scope, cell, project, true, 1);
    await storeSection(db, scope, snapshot('offline'), 1);
    for (let index = 20; index < 46; index++) await storeSection(db, scope, snapshot('offline', id(index)), index);
    sqlite.prepare('INSERT INTO local_form_drafts VALUES(?,?)').run(actor, 'in_progress');
    await pruneProjectCache(db, scope, cell, id(45));
    assert.ok(await loadStoredSection(db, scope, cell, id(20), 'offline'));
    sqlite.prepare('UPDATE local_form_drafts SET status=?').run('synced');
    await pruneProjectCache(db, scope, cell, id(45));
    assert.equal(await loadStoredSection(db, scope, cell, id(20), 'offline'), null);
    assert.ok(await loadStoredSection(db, scope, cell, project, 'offline'));
    assert.ok(await loadStoredSection(db, scope, cell, id(45), 'offline'));
    assert.equal(sqlite.prepare('SELECT count(*) n FROM local_form_drafts').get()?.n, 1);
  } finally { sqlite.close(); }
});

test('a confirmed cell refusal hides its saved data across remount while a newer verified read can restore access', async () => {
  const { db, sqlite } = database();
  try {
    await storeProjectPage(db, scope, query, list, 10);
    await storeSection(db, scope, snapshot('offline'), 10);
    await denyCell(db, scope, cell, 20);
    assert.equal(await cellIsDenied(db, scope, cell), true);
    assert.equal(await cellIsDenied(db, { ...scope, actor: id(12) }, cell), false);
    await storeProjectPage(db, scope, query, list, 15);
    assert.equal(await loadProjectPage(db, scope, query, true), null);
    assert.equal(await loadStoredSection(db, scope, cell, project, 'offline'), null);
    await storeProjectPage(db, scope, query, list, 21);
    assert.equal(await cellIsDenied(db, scope, cell), false);
    assert.deepEqual((await loadProjectPage(db, scope, query, true))?.items, [summary]);
  } finally { sqlite.close(); }
});
