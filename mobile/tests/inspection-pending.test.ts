import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectionIssue, inspectionQueueKey, nextInspectionQueueStep } from '../src/core/inspection-pending';

test('a deferred form cannot block a different form in the same project or another cell', () => {
  const scoped = (project: string, cell: string, form: string) => inspectionQueueKey({
    rpc_name: 'rm_submit_form_inspection_v1', params_json: JSON.stringify({ p_projeto_id: project, p_celula_id: cell, p_form_id: form }),
  });
  const a = scoped('project-a', 'cell', 'form-a')!;
  const deferred = new Set([a]);
  assert.equal(nextInspectionQueueStep(deferred, a), 'skip');
  assert.equal(nextInspectionQueueStep(deferred, scoped('project-a', 'cell', 'form-b')), 'send');
  assert.equal(nextInspectionQueueStep(deferred, scoped('project-b', 'cell', 'form-a')), 'send');
  assert.equal(nextInspectionQueueStep(deferred, scoped('project-a', 'another-cell', 'form-a')), 'send');
  assert.equal(nextInspectionQueueStep(deferred, null), 'stop');
  assert.equal(nextInspectionQueueStep(new Set(), null), 'send');
  assert.equal(inspectionQueueKey({ rpc_name: 'rm_submit_form_inspection_v1', params_json: '{}' }), null);
  assert.equal(inspectionIssue('cell_work_locked'), 'cell_work_locked');
  assert.equal(inspectionIssue('constructor'), undefined);
});
