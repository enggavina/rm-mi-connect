import test from 'node:test';
import assert from 'node:assert/strict';
import { browserPhotoUpload, confirmedBrowserPhoto, issuePhotoProof, openPhotoProof, readBrowserPhotoRequest } from '../src/server/operation/browser-photo';
import { requiredProjectPhotoSlots } from '../src/server/operation/project-library';
import type { OperationProjectDetail } from '../src/server/operation/project-cache';
import { MAX_OPERATION_PHOTO_BYTES } from '../src/shared/operation-photo';

const id = (number: number) => `97100000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const binding = { device: id(1), operator: id(2), workshop: id(3), cell: id(4), project: id(5), allocation: id(6), slot: id(7) };
const protocol = id(9);
const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const metadata = { proof: 'sealed', protocol, title: '', caption: 'Inspeção visual' };

function upload(input: unknown, bytes = png, mime = 'image/png') {
  const form = new FormData();
  form.set('input', JSON.stringify(input));
  form.set('file', new File([bytes], 'imagem.png', { type: mime }));
  return new Request('https://em.example/registro-fotos/enviar', { method: 'POST', body: form });
}

test('a browser photo proof binds the current operator, device, office, cell, project, allocation and selected slot', context => {
  const prior = process.env.EM_SSO_ENCRYPTION_KEY;
  process.env.EM_SSO_ENCRYPTION_KEY = Buffer.alloc(32, 86).toString('base64url');
  context.after(() => {
    if (prior === undefined) delete process.env.EM_SSO_ENCRYPTION_KEY;
    else process.env.EM_SSO_ENCRYPTION_KEY = prior;
  });
  const proof = issuePhotoProof(binding);
  const { allocation, slot, ...actor } = binding;
  assert.deepEqual(openPhotoProof(proof, actor), binding);
  assert.equal(openPhotoProof(proof + '.bad', actor), null);
  for (const key of Object.keys(actor)) assert.equal(openPhotoProof(proof, { ...actor, [key]: id(99) }), null);
});

test('the server derives the native parameters and asset from the exact protocol and validated photo', async () => {
  const parsed = await readBrowserPhotoRequest(upload(metadata));
  assert.equal(parsed.status, 'ok');
  if (parsed.status !== 'ok') return;
  const required = browserPhotoUpload(binding, parsed);
  assert.equal(required?.asset, protocol);
  assert.equal(required?.submission, protocol);
  assert.deepEqual(required?.payload, {
    p_foto_id: binding.slot, p_projeto_id: binding.project, p_celula_id: binding.cell, p_celula_projeto_id: binding.allocation,
    p_foto_url: `file:///browser-operation/${protocol}.png`, p_legenda: metadata.caption,
    p_titulo: null, p_cadastro_foto_id: null, p_categoria_foto: 'obrigat_ria', p_operador_id: binding.operator,
  });
  assert.deepEqual(browserPhotoUpload(binding, parsed), required);
  assert.equal(browserPhotoUpload({ ...binding, slot: null }, parsed), null);
  const titled = { ...parsed, input: { ...parsed.input, title: 'Outra vista' } };
  assert.equal(browserPhotoUpload(binding, titled), null);
  const extra = browserPhotoUpload({ ...binding, slot: null }, titled);
  assert.equal(extra?.payload.p_categoria_foto, 'complementar');
  assert.equal(extra?.payload.p_foto_id, null);
  assert.equal(extra?.payload.p_titulo, 'Outra vista');
  assert.equal((await readBrowserPhotoRequest(upload({ ...metadata, p_operador_id: id(6) }))).status, 'invalid');
  assert.equal((await readBrowserPhotoRequest(upload(metadata, png, 'application/pdf'))).status, 'format');
  assert.equal((await readBrowserPhotoRequest(upload(metadata, Uint8Array.of(1, 2)))).status, 'format');
  const oversized = new Request('https://em.example/registro-fotos/enviar', { method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data; boundary=probe', 'Content-Length': String(MAX_OPERATION_PHOTO_BYTES * 2) }, body: '' });
  assert.equal((await readBrowserPhotoRequest(oversized)).status, 'tooLarge');
});

test('mandatory slots are scoped to the exact active allocation and the receipt confirms that photo', () => {
  const stamp = '2026-11-30T12:00:00Z';
  const detail: OperationProjectDetail = { mode: 'gallery', cell_id: binding.cell, cell_name: 'Inspeção',
    project_id: binding.project, workshop_id: binding.workshop, operator_id: binding.operator, revision: 'a'.repeat(64), unchanged: false,
    tables: { rm_celulas_projeto: [{ id: binding.allocation, updated_at: stamp }], rm_fotos: [
      { id: binding.slot, updated_at: stamp, projeto_id: binding.project, celula_id: binding.cell, categoria_foto: 'obrigat_ria', lixeira: false },
      { id: id(10), updated_at: stamp, projeto_id: binding.project, celula_id: id(21), categoria_foto: 'obrigat_ria', lixeira: false },
      { id: id(11), updated_at: stamp, projeto_id: binding.project, celula_id: binding.cell, categoria_foto: 'obrigat_ria', lixeira: true },
      { id: id(12), updated_at: stamp, projeto_id: binding.project, celula_id: binding.cell, categoria_foto: 'complementar', lixeira: false },
      { id: id(13), updated_at: stamp, projeto_id: binding.project, celula_id: binding.cell, categoria_foto: 'obrigat_ria', lixeira: false, celula_projeto_id: id(15) },
    ] } };
  assert.deepEqual(requiredProjectPhotoSlots(detail).map(photo => photo.id), [binding.slot]);
  const receipt = { foto_id: binding.slot, categoria_foto: 'obrigat_ria', confirmacao: { projeto_id: binding.project },
    fotos_obrigatorias_pendentes_na_celula: 0 };
  assert.deepEqual(confirmedBrowserPhoto(receipt, binding), { photo: binding.slot, remainingRequired: 0 });
  assert.equal(confirmedBrowserPhoto({ ...receipt, foto_id: id(77) }, binding), null);
  assert.equal(confirmedBrowserPhoto(receipt, { ...binding, project: id(77) }), null);
  assert.equal(confirmedBrowserPhoto(receipt, { ...binding, slot: null }), null);
});
