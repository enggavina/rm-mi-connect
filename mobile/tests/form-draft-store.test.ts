import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { assertFormDraftDefinition, assertFormDraftReservation, FORM_DRAFT_STATE_DDL, PRIOR_FORM_SUBMISSION_SQL, formDraftDefinition, inheritedAnswersMatch, sameFormDraftContent, removeConfirmedInspectionDraft } from '../src/core/form-draft-store';
import { RM_MOBILE_SQLITE_DDL } from '../src/core/schema';

const model = { id: 'model', updated_at: '2026-12-01T10:00:00Z' };
const question = { id: 'question', form_id: model.id, tipo: 'escolha__nica', enunciado: 'Condição', indice: 1 };
const option = { id: 'option', questao_id: question.id, descricao: 'Aprovado' };
const definition = formDraftDefinition(model, [question, { ...question, id: 'foreign', form_id: 'another' }], [option], 'engine');

test('only a parked submission with its matching preserved conflict stops blocking the adopted draft', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(RM_MOBILE_SQLITE_DDL + FORM_DRAFT_STATE_DDL);
    db.exec('CREATE TABLE local_queue_meta (id TEXT PRIMARY KEY, actor_id TEXT, token_key TEXT, draft_id TEXT, workshop_id TEXT)');
    const params = JSON.stringify({ p_projeto_id: 'p', p_celula_id: 'c', p_form_id: 'f' });
    db.prepare('insert into local_rpc_outbox(id,rpc_name,params_json,created_at) values (?,?,?,?)')
      .run('old', 'rm_submit_form_inspection_v1', params, model.updated_at);
    db.prepare('insert into local_queue_meta(id,actor_id,token_key,draft_id,workshop_id) values (?,?,?,?,?)')
      .run('old', 'operator', 'key', 'draft', 'BMA');
    const prior = db.prepare(PRIOR_FORM_SUBMISSION_SQL);
    assert.equal(prior.get('new', 'new', 'p', 'c', 'f')?.id, 'old');
    db.prepare('insert into local_form_draft_outbox_reviews(protocol,reason,recorded_at) values (?,?,?)')
      .run('old', 'PT409', model.updated_at);
    assert.equal(prior.get('new', 'new', 'p', 'c', 'f')?.id, 'old');
    const archive = db.prepare(`insert into local_form_draft_conflicts
      (id,draft_id,revision,workshop_id,actor_id,project_id,cell_id,form_id,saved_at,snapshot) values (?,?,?,?,?,?,?,?,?,?)`);
    archive.run('unrelated', 'draft', 1, 'BRJ', 'operator', 'p', 'c', 'f', model.updated_at, '{}');
    assert.equal(prior.get('new', 'new', 'p', 'c', 'f')?.id, 'old');
    archive.run('preserved', 'draft', 1, 'BMA', 'operator', 'p', 'c', 'f', model.updated_at, '{}');
    assert.equal(prior.get('new', 'new', 'p', 'c', 'f'), undefined);
    db.prepare('delete from local_form_draft_outbox_reviews where protocol=?').run('old');
    assert.equal(prior.get('new', 'new', 'p', 'c', 'f')?.id, 'old');
  } finally { db.close(); }
});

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

test('catalog timestamps may change during an app upgrade while answers and media retain their meaning', () => {
  const newer = formDraftDefinition({ ...model, updated_at: '2026-12-04T00:00:00Z' },
    [{ ...question, updated_at: '2026-12-04T00:00:00Z' }], [option], 'engine');
  assert.equal(sameFormDraftContent(definition, newer), true);
  assert.throws(() => assertFormDraftDefinition(definition, newer));
  assert.equal(sameFormDraftContent(definition, { ...newer, equipment: 'another-engine' }), false);
  assert.equal(sameFormDraftContent(definition, { ...newer, questions: [{ ...question, obrigatorio: true }] }), false);
  assert.equal(sameFormDraftContent(definition, { ...newer, items: [{ ...option, descricao: 'Reprovado' }] }), false);
});
