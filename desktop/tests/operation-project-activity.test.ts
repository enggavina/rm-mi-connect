import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalsTimeline, commentSubmission, commentTarget, commentTimeline, confirmedComment, issueCommentProof,
  matchesCommentProof } from '../src/server/operation/project-activity';

const id = (n: number) => `98000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sample = { device: id(1), operator: id(2), workshop: id(3), cell: id(4), project: id(5), allocation: id(6) };
const earlier = '2026-11-30T10:00:00.000-03:00';
const later = '2026-11-30T14:00:00.000+00:00';

test('comment scope proof binds the same device, actor, office, project, cell and allocation', context => {
  const prior = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 76).toString('base64url');
  context.after(() => {
    if (prior === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = prior;
  });
  const proof = issueCommentProof(sample);
  assert.equal(matchesCommentProof(proof, sample), true);
  assert.equal(matchesCommentProof(`${proof}xyz`, sample), false);
  for (const key of Object.keys(sample)) assert.equal(matchesCommentProof(proof, { ...sample, [key]: id(80) }), false);
  assert.deepEqual(commentSubmission.parse({ proof, protocol: id(7), text: ' Revisar medida. ' }),
    { proof, protocol: id(7), text: 'Revisar medida.' });
  for (const text of ['    ', 'a'.repeat(10001), 'a\u0000b']) {
    assert.equal(commentSubmission.safeParse({ proof, protocol: id(7), text }).success, false);
  }
  assert.equal(commentSubmission.safeParse({ proof, protocol: id(7), text: 'válido', operador: id(80) }).success, false);
});

test('each timeline enforces the cell and project, exposing only the selected fields and names', () => {
  const row = { id: id(7), projeto_id: sample.project, celula_id: sample.cell, created_at: earlier, secret: 'internal' };
  const tables = { rm_users: [{ id: sample.operator, nome: 'Rita', senha: 'internal' }],
    rm_comentarios: [{ ...row, evento: 'Primeiro', cadastrado_por_id: sample.operator },
      { ...row, id: id(8), created_at: later, evento: 'Último' }],
    rm_logs_aprovacao: [{ ...row, aprovador_id: sample.operator, status_aprovacao: 'aprovado', data_aprovacao: later }],
    rm_projetos: [{ id: sample.project, numero: null }], rm_celulas_projeto: [{ id: sample.allocation, numero_projeto: '9' }],
  };
  assert.deepEqual(commentTarget(tables), { allocation: sample.allocation, title: 'OS 9' });
  assert.deepEqual(commentTimeline(tables, sample.cell, sample.project), [
    { id: id(8), text: 'Último', at: later, author: 'Autor registrado' },
    { id: id(7), text: 'Primeiro', at: earlier, author: 'Rita' },
  ]);
  assert.deepEqual(approvalsTimeline(tables, sample.cell, sample.project),
    [{ id: id(7), status: 'aprovado', at: later, author: 'Rita' }]);
  assert.throws(() => commentTimeline(tables, id(80), sample.project));
  assert.throws(() => approvalsTimeline(tables, sample.cell, id(80)));
});

test('a comment receipt must identify a real comment and the exact selected project and cell', () => {
  const receipt = { comentario_id: id(7), projeto_id: sample.project, celula_id: sample.cell };
  assert.equal(confirmedComment(receipt, sample.cell, sample.project), id(7));
  assert.equal(confirmedComment(receipt, id(80), sample.project), null);
  assert.equal(confirmedComment(receipt, sample.cell, id(80)), null);
  assert.equal(confirmedComment({ ...receipt, comentario_id: undefined }, sample.cell, sample.project), null);
});
