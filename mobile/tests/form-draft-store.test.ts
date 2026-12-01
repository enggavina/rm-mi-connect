import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { assertFormDraftDefinition, assertFormDraftReservation, FORM_DRAFT_STATE_DDL, formDraftDefinition, inheritedAnswersMatch, removeConfirmedInspectionDraft } from '../src/core/form-draft-store';
import { RM_MOBILE_SQLITE_DDL } from '../src/core/schema';

const model = { id: 'model', updated_at: '2026-12-01T10:00:00Z' };
const question = { id: 'question', form_id: model.id, tipo: 'escolha__nica', enunciado: 'Condição', indice: 1 };
const option = { id: 'option', questao_id: question.id, descricao: 'Aprovado' };
const definition = formDraftDefinition(model, [question, { ...question, id: 'foreign', form_id: 'another' }], [option], 'engine');

test('the frozen version includes options and the linked equipment and refuses changes before sending', () => {
  assert.deepEqual(definition.questions, [question]);
  assert.doesNotThrow(() => assertFormDraftDefinition(definition, formDraftDefinition(model, [question], [option], 'engine')));
  assert.throws(() => assertFormDraftDefinition(definition, formDraftDefinition(model, [question], [{ ...option, descricao: 'Outro texto' }], 'engine')));
  assert.throws(() => assertFormDraftDefinition(definition, formDraftDefinition(model, [question], [option], 'another-engine')));
  const original = { questao_id: question.id, enunciado: question.enunciado, indice: 1, tipo: question.tipo, itens_questoes_ids: [option.id] };
  assert.equal(inheritedAnswersMatch([original], definition), true);
  assert.equal(inheritedAnswersMatch([{ ...original, enunciado: 'Pergunta antiga' }], definition), false);
  assert.equal(inheritedAnswersMatch([{ ...original, itens_questoes_ids: ['other'] }], definition), false);
});

test('the outbox reservation refuses a concurrent edit or a different operator', () => {
  const expected = { draftId: 'draft', actor: 'original', revision: 7 };
  const row = { operador_id: 'original', status: 'in_progress', local_revision: 7 };
  assert.doesNotThrow(() => assertFormDraftReservation(expected, row));
  assert.throws(() => assertFormDraftReservation(expected, { ...row, local_revision: 8 }));
  assert.throws(() => assertFormDraftReservation(expected, { ...row, operador_id: 'other' }));
  assert.throws(() => assertFormDraftReservation(expected, { ...row, status: 'ready_to_sync' }));
});

test('opening SQLite again preserves draft data and exact acknowledgement only clears its own scope', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'em-form-draft-'));
  const file = join(dir, 'drafts.sqlite');
  let db = new DatabaseSync(file);
  try {
    db.exec(RM_MOBILE_SQLITE_DDL + FORM_DRAFT_STATE_DDL);
    for (const [draft, owner, status] of [['draft', 'actor', 'ready_to_sync'], ['other', 'other', 'in_progress']]) {
      db.prepare(`INSERT INTO local_form_drafts(draft_id,client_submission_id,projeto_id,celula_id,form_id,operador_id,started_at,status)
        VALUES (?,?,?,?,?,?,?,?)`).run(draft, draft + '-protocol', 'project', 'cell', model.id, owner, model.updated_at, status);
      db.prepare('INSERT INTO local_form_draft_state(draft_id,workshop_id,definition,updated_at) VALUES (?,?,?,?)')
        .run(draft, 'BMA', JSON.stringify(definition), model.updated_at);
      db.prepare(`INSERT INTO local_respostas_draft(id,draft_id,questao_id,indice,enunciado,tipo,resposta,local_fotos_uris_json,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?)`).run(`${draft}-answer`, draft, question.id, 1, question.enunciado, question.tipo,
        'Rascunho', '["file:///assets/photo.jpg"]', model.updated_at);
    }
    db.close(); db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON');
    assert.equal(db.prepare('SELECT local_fotos_uris_json FROM local_respostas_draft WHERE draft_id=?').get('draft')?.local_fotos_uris_json,
      '["file:///assets/photo.jpg"]');
    const adapter = { runAsync: async (sql: string, ...values: string[]) => db.prepare(sql).run(...values) };
    await removeConfirmedInspectionDraft(adapter, 'draft', 'wrong-protocol', 'actor');
    await removeConfirmedInspectionDraft(adapter, 'draft', 'draft-protocol', 'other');
    assert.equal(db.prepare('SELECT count(*) AS n FROM local_respostas_draft').get()?.n, 2);
    await removeConfirmedInspectionDraft(adapter, 'draft', 'draft-protocol', 'actor');
    await removeConfirmedInspectionDraft(adapter, 'draft', 'draft-protocol', 'actor');
    assert.deepEqual(db.prepare('SELECT draft_id FROM local_form_draft_state').all().map(row => row.draft_id), ['other']);
    assert.deepEqual(db.prepare('SELECT draft_id FROM local_respostas_draft').all().map(row => row.draft_id), ['other']);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
