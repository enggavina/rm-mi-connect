import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectionConflictReason } from '../src/server/operation/inspection-conflict';

test('inspection conflicts preserve known reasons and keep arbitrary server text private', () => {
  assert.equal(inspectionConflictReason({ code: 'PT409', message: 'Catálogo ou equipamento mudou. Rascunho preservado.' }), 'form_catalog_changed');
  assert.equal(inspectionConflictReason({ code: 'PT409', message: 'O rascunho foi atualizado em outro dispositivo.' }), 'form_draft_changed');
  assert.equal(inspectionConflictReason({ code: 'PT409', details: 'cell_work_locked' }), 'cell_work_locked');
  assert.equal(inspectionConflictReason({ code: 'PT409', details: 'form_already_submitted' }), 'form_already_submitted');
  assert.equal(inspectionConflictReason({ code: '42501', details: 'cell_work_locked' }), undefined);
  assert.equal(inspectionConflictReason({ code: 'PT409', details: 'private text', message: 'private error' }), undefined);
});
