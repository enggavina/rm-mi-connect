import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sendFormDraft } from '../src/core/form-draft-network';
import type { FormDraftSave } from '../src/core/form-draft-store';

const id = (n: number) => '26900000-0000-4000-8000-' + String(n).padStart(12, '0');
const session = { device: 'device-token', operator: 'operator-token', workshop: id(1), actor: id(2) };
const context = { projeto_id: id(3), celula_id: id(4), form_id: id(5) };
const at = '2026-12-01T13:00:00.000Z';
const save: FormDraftSave = { action: 'save', draftId: id(6), submissionId: id(7), expectedRevision: 4,
  saveId: id(8), startedAt: at, equipmentId: null, answers: [], modelStamp: { form: at, questions: {}, items: {} } };
const ack = { id: save.draftId, submission_id: save.submissionId, revision: 5, updated_at: at };

test('an ambiguous network failure preserves the exact autosave command on retry', async () => {
  const bodies: string[] = [];
  const request = async (_input: unknown, init?: RequestInit) => {
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer device-token');
    bodies.push(String(init?.body));
    if (bodies.length === 1) throw new TypeError('Network request failed');
    return Response.json(ack);
  };
  await assert.rejects(sendFormDraft(session, context, save, request), /Network/);
  assert.deepEqual(await sendFormDraft(session, context, save, request), ack);
  assert.equal(bodies[0], bodies[1]);
  assert.equal(JSON.parse(bodies[1]).command.saveId, save.saveId);
});

test('stale revisions and wrong acknowledgements cannot become synced', async () => {
  await assert.rejects(sendFormDraft(session, context, save, async () => Response.json({}, { status: 409 })), { code: 'PT409' });
  await assert.rejects(sendFormDraft(session, context, save, async () => Response.json({ ...ack, revision: 6 })), /confirmou/);
  await assert.rejects(sendFormDraft(session, context, save, async () => Response.json({ ...ack, submission_id: id(99) })), /confirmou/);
});

test('remote resume requires the expected workshop, operator and form', async () => {
  const snapshot = { ...ack, workshop_id: session.workshop, operator_id: session.actor, form_id: context.form_id,
    started_at: at, answers: [], model_snapshot: { model: context.form_id, modelVersion: at, equipment: null, questions: [], items: [] } };
  assert.deepEqual(await sendFormDraft(session, context, { action: 'read' }, async () => Response.json(snapshot)), snapshot);
  assert.equal(await sendFormDraft(session, context, { action: 'read' }, async () => Response.json(null)), null);
  for (const key of ['workshop_id', 'operator_id', 'form_id'] as const) {
    await assert.rejects(sendFormDraft(session, context, { action: 'read' }, async () => Response.json({ ...snapshot, [key]: id(99) })), /não corresponde/);
  }
});
