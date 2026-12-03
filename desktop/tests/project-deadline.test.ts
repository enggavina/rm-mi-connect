import test from 'node:test';
import assert from 'node:assert/strict';
import { projectBusinessDayStart, projectDeadline } from '../src/shared/project-deadline';

const now = new Date('2026-12-03T03:00:00Z');

test('only active projects from an earlier São Paulo day have an overdue deadline', () => {
  assert.deepEqual(projectDeadline({ data_prevista_final: '2026-12-02T23:59:59-03:00' }, now),
    { text: '02/12/2026', overdue: true });
  for (const value of ['2026-12-03', '2026-12-03T03:00:00Z', '2026-12-05', null, 'invalid', '2026-02-30']) {
    assert.equal(projectDeadline({ data_prevista_final: value }, now).overdue, false);
  }
  for (const project of [{ status_pcp: 'cancelado' }, { status_pcp: 'finalizando_para_faturar' },
    { status_pcp: 'atrasado', data_real_de_entrega: '2026-12-02' }]) {
    assert.equal(projectDeadline({ ...project, data_prevista_final: '2026-12-01' }, now).overdue, false);
  }
  assert.equal(projectDeadline({ status_pcp: 'executando', data_prevista_final: '2026-12-01' }, now).overdue, true);
  assert.equal(projectDeadline({ status_pcp: 'atrasado', data_prevista_final: '2026-12-03' }, now).overdue, false);
});

test('business day changes at midnight in São Paulo', () => {
  const project = { data_prevista_final: '2026-12-02' };
  assert.equal(projectDeadline(project, new Date('2026-12-03T02:59:59Z')).overdue, false);
  assert.equal(projectDeadline(project, now).overdue, true);
  assert.equal(projectBusinessDayStart(now), '2026-12-03T00:00:00-03:00');
});
