import test from 'node:test';
import assert from 'node:assert/strict';
import { cellStatusRequirements, cellStatusSubmission, confirmsCellStatus, issueStatusProof,
  readStatusProof } from '../src/server/operation/cell-status';
import { issueCommentProof } from '../src/server/operation/project-activity';

const id = (number: number) => `97000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const selection = { device: id(1), operator: id(2), workshop: id(3), cell: id(4), project: id(5) };
const allocation = id(6);

test('a status action binds the device, operator, office and selected project and cell', context => {
  const prior = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 78).toString('base64url');
  context.after(() => {
    if (prior === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = prior;
  });
  const binding = { ...selection, allocation };
  const proof = issueStatusProof(binding, 'pendente');
  assert.deepEqual(readStatusProof(proof, selection), { ...binding, current: 'pendente' });
  for (const key of Object.keys(selection)) {
    assert.equal(readStatusProof(proof, { ...selection, [key]: id(80) }), null);
  }
  assert.equal(readStatusProof(issueCommentProof(binding), selection), null);
  assert.equal(readStatusProof(`${proof}x`, selection), null);
  const action = { proof, protocol: id(7), status: 'em_dia' };
  assert.deepEqual(cellStatusSubmission.parse(action), action);
  assert.equal(cellStatusSubmission.safeParse({ ...action, status: 'executando' }).success, false);
  assert.equal(cellStatusSubmission.safeParse({ ...action, allocation }).success, false);
});

test('finalization counts only linked completed forms and active required photos in the same project and cell', () => {
  const row = { id: allocation, projeto_id: selection.project, celula_id: selection.cell,
    forms_ids: [id(12), id(13), id(13)], updated_at: '2026-11-30T09:30:00.000Z' };
  const form = { projeto_id: selection.project, celula_id: selection.cell, form_id: id(12), preenchido: true };
  const photo = { projeto_id: selection.project, celula_id: selection.cell, categoria_foto: 'obrigat_ria', lixeira: false, foto_url: null };
  const forms = { rm_celulas_projeto: [row], rm_registros_formulario: [
    form, { ...form, form_id: id(13), preenchido: false },
    { ...form, form_id: id(13), celula_id: id(10) }, { ...form, form_id: id(13), projeto_id: id(11) },
  ] };
  const gallery = { rm_celulas_projeto: [row], rm_fotos: [photo, { ...photo, foto_url: 'https://example.invalid/photo.jpg' },
    { ...photo, foto_url: '   ' }, { ...photo, categoria_foto: 'complementar' },
    { ...photo, lixeira: true }, { ...photo, celula_id: id(10) }] };
  assert.deepEqual(cellStatusRequirements(forms, gallery, selection.cell, selection.project), { missingForms: 1, missingPhotos: 2 });
  assert.deepEqual(cellStatusRequirements({ ...forms, rm_registros_formulario: [form, { ...form, form_id: id(13) }] },
    { ...gallery, rm_fotos: [] }, selection.cell, selection.project), { missingForms: 0, missingPhotos: 0 });
  assert.throws(() => cellStatusRequirements(forms,
    { ...gallery, rm_celulas_projeto: [{ ...row, updated_at: '2026-11-30T10:00:00.000Z' }] }, selection.cell, selection.project));
});

test('a status receipt must confirm the exact allocation, project and chosen status', () => {
  const receipt = { celula_projeto_id: allocation, projeto_id: selection.project, status: 'finalizado' };
  const expected = { allocation, project: selection.project, status: 'finalizado' as const };
  assert.equal(confirmsCellStatus(receipt, expected), true);
  assert.equal(confirmsCellStatus(receipt, { ...expected, status: 'em_dia' }), false);
  assert.equal(confirmsCellStatus(receipt, { ...expected, project: id(80) }), false);
  assert.equal(confirmsCellStatus(receipt, { ...expected, allocation: id(80) }), false);
});
