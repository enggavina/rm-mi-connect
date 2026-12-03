import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultProjectCellStatuses, encodeProjectCellStatuses, matchesProjectCellStatuses } from '../../desktop/src/shared/project-cell-status-filter';
import { projectPageKey } from '../src/core/project-cache';

test('the default includes open allocations and works with cached and multi-status queries', () => {
  const filter = encodeProjectCellStatuses(defaultProjectCellStatuses);
  assert.equal(filter, 'em_dia,para_execu__o,pendente');
  for (const status of defaultProjectCellStatuses) assert.equal(matchesProjectCellStatuses(filter, status, false), true);
  for (const status of ['finalizado', 'atrasado', 'retornado', 'coletado', 'n_a']) {
    assert.equal(matchesProjectCellStatuses(filter, status, true), false);
    assert.equal(matchesProjectCellStatuses('', status, false), true);
  }
  assert.equal(matchesProjectCellStatuses('atrasado,waiting', 'finalizado', true), true);
  assert.equal(matchesProjectCellStatuses('atrasado,waiting', 'finalizado', false), false);
  const query = { cellId: 'cell', page: 1 };
  assert.equal(projectPageKey({ ...query, status: 'atrasado,finalizado' }), projectPageKey({ ...query, status: 'finalizado,atrasado' }));
  assert.notEqual(projectPageKey({ ...query, status: filter }), projectPageKey({ ...query, status: '' }));
});
