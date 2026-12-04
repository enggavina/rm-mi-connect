import assert from 'node:assert/strict';
import test from 'node:test';
import { listAdvancedProjects, projectListRequest } from '../src/server/web/project-list-data';
import { emptyProjectView, nextProjectSort, projectListHref, projectSortColumns, projectViewCommandSchema,
  projectViewSchema, type ProjectCondition, type ProjectSortColumn } from '../src/shared/project-list-view';

const id = (n: number) => `23000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const deadline: ProjectCondition = { field: 'deadline', op: 'between', value: '2026-12-01', end: '2026-12-31' };
const view = { ...emptyProjectView, q: 'OS 001 / A #2', conditions: [deadline] };

test('filters validate field types, real calendar dates, and the operator value shape', () => {
  assert.equal(projectViewSchema.safeParse(view).success, true);
  for (const patch of [{ value: '2026-02-30' }, { end: '2026-11-30' }, { op: 'contains' }, { extra: true }]) {
    assert.equal(projectViewSchema.safeParse({ ...view, conditions: [{ ...deadline, ...patch }] }).success, false);
  }
  assert.equal(projectViewSchema.safeParse({ ...view, conditions: [{ field: 'responsible', op: 'eq', value: 'me', end: '' }] }).success, true);
  assert.equal(projectViewSchema.safeParse({ ...view, conditions: [{ field: 'cell', op: 'eq', value: 'all', end: '' }] }).success, false);
  assert.equal(projectViewSchema.safeParse({ ...view, conditions: Array(17).fill(deadline) }).success, false);
  assert.equal(projectViewCommandSchema.safeParse({ action: 'delete', id: id(1), revision: 1, actor_id: id(2) }).success, false);
  assert.equal(projectViewCommandSchema.safeParse({ action: 'default', id: id(1), revision: 1, enabled: true }).success, true);
});

test('sorting cycles for every data header without losing the applied search and rules', () => {
  for (const column of Object.keys(projectSortColumns) as ProjectSortColumn[]) {
    const ascending = nextProjectSort(view, column);
    const descending = nextProjectSort(ascending, column);
    assert.deepEqual(ascending.sort, { column, direction: 'asc' });
    assert.deepEqual(descending.sort, { column, direction: 'desc' });
    assert.deepEqual(nextProjectSort(descending, column), view);
    const location = new URL(projectListHref(descending, id(5), 2), 'https://example.invalid');
    assert.deepEqual(projectListRequest(Object.fromEntries(location.searchParams)), { advanced: true, page: 2, saved: id(5), view: descending });
  }
});

test('an initial visit requests the saved default while clearing sends explicit empty filters', () => {
  assert.equal(projectListRequest({}).view, null);
  const cleared = new URL(projectListHref(emptyProjectView), 'https://example.invalid');
  assert.deepEqual(projectListRequest(Object.fromEntries(cleared.searchParams)).view, emptyProjectView);
  const old = projectListRequest({ q: 'motor', status: 'executando', client: id(20), cell: id(21) }).view;
  assert.deepEqual(old?.conditions.map(rule => rule.field), ['status', 'client', 'cell']);
  const operational = projectListRequest({ equipment_type: id(22), mobile_visibility: 'visible',
    from: '2026-12-01', until: '2026-12-04', due: '2026-12-31', sort: 'deadline' }).view;
  assert.deepEqual(operational?.conditions.map(({ field, op }) => [field, op]),
    [['equipmentType', 'eq'], ['mobileVisibility', 'eq'], ['received', 'gte'], ['received', 'lte'], ['planned', 'lte']]);
  assert.deepEqual(operational?.sort, { column: 'planned', direction: 'asc' });
  for (const query of [{ view: 'not json' }, { saved: 'none' }, { page: '0' }, { view: ['{}', '{}'] }]) {
    assert.throws(() => projectListRequest(query), /filtros/);
  }
});

test('the portal requests only a validated scoped page and refuses foreign or malformed receipts', async () => {
  const row = { id: id(1), numero: '001', equipamento: 'Motor', cliente_nome: 'Cliente', status_pcp: 'executando',
    data_prevista_final: null, data_contratual: null, data_real_de_entrega: null, updated_at: null, mobile_visibility: 'visible' };
  const value = { view, selected: id(3), defaultBlocked: false,
    saved: [{ id: id(3), name: 'Minha consulta', view, is_default: true, revision: 1 }],
    rows: [row], total: 26, page: 2, pageSize: 25,
    choices: { cell: [], client: [], status: [], equipmentType: [], responsible: [] } };
  const data = await listAdvancedProjects(async (resource, args) => {
    assert.equal(resource, 'project_list');
    assert.deepEqual(args, { advanced: true, page: 2, saved: null, view, planning: true });
    return value;
  }, { page: '2', view: JSON.stringify(view) }, true);
  assert.deepEqual(data.rows, [row]);
  for (const patch of [{ page: 1 }, { selected: id(99) }, { rows: [row, row] }]) {
    await assert.rejects(listAdvancedProjects(async () => ({ ...value, ...patch }), { page: '2' }, false), /validar/);
  }
  const cellView = { ...view, conditions: [{ field: 'cell', op: 'eq', value: id(8), end: '' }] };
  await assert.rejects(listAdvancedProjects(async () => assert.fail('consulta não autorizada'),
    { view: JSON.stringify(cellView) }, false), /célula/);
});
