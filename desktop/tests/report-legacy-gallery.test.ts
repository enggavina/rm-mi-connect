import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyGalleryEligible, legacyGalleryRows, legacyGalleryUrl, stableReportId } from '../src/server/reports/legacy-report-gallery';

const project = 'c9a65846-3102-44d5-a246-d5f8b20f08af';
const legacy = '1234567890123x123456789012345678';
const host = '5dd428bcc7becd1b94f9a1fac504e910.cdn.bubble.io';
const original = `//${host}/f1234/photo.jpg`;
const row = (id: string, order: number) => ({
  _id: id, ProjetoRM: legacy, Lixeira: false, Seleçao_relatorio: true, foto: original,
  Numero: order, 'Modified Date': '2026-06-10T09:15:00.000Z',
});
const selection = { field: 'fotos', kind: 'gallery', required: true, selectedOnly: true } as const;

test('usa o Bubble somente como fonte de uma galeria vazia com seleção integral', () => {
  assert.equal(legacyGalleryEligible('fotos', 0, [selection]), true);
  assert.equal(legacyGalleryEligible('fotos', 1, [selection]), false);
  assert.equal(legacyGalleryEligible('outro', 0, [selection]), false);
  for (const extra of [{ cellId: project }, { title: 'Porta' }, { stage: 'Teste' }, { required: false }, { selectedOnly: false }]) {
    assert.equal(legacyGalleryEligible('fotos', 0, [{ ...selection, ...extra }]), false);
  }
});

test('valida o projeto, preserva seleção e lixeira e ordena os registros legados', () => {
  const one = row('110x1001', 1), two = row('110x1002', 2);
  const input = [two, { ...row('110x1003', 3), Lixeira: true }, one];
  const mapped = legacyGalleryRows(input, project, legacy);
  assert.deepEqual(mapped.map(item => item.bubbleId), [one._id, two._id]);
  assert.ok(mapped.every(item => item.photo.projeto_id === project && item.photo.selecao_relatorio));
  assert.equal(mapped[0].photo.id, stableReportId(['bubble-photo', project, one._id]));
  assert.throws(() => legacyGalleryRows([one, one], project, legacy), /vínculos/);
  assert.throws(() => legacyGalleryRows([{ ...one, ProjetoRM: '111x2020' }], project, legacy), /vínculos/);
  assert.throws(() => legacyGalleryRows([{ ...one, Seleçao_relatorio: false }], project, legacy), /vínculos/);
});

test('encaminha exclusivamente imagens HTTPS do CDN validado do RM', () => {
  assert.equal(legacyGalleryUrl(original), `https:${original}`);
  for (const value of [`http://${host}/photo.jpg`, `https://user@${host}/photo.jpg`,
    `https://${host}.example.test/photo.jpg`, `https://${host}/photo.docx`, 'https://127.0.0.1/image.jpg']) {
    assert.equal(legacyGalleryUrl(value), null);
  }
  assert.equal(legacyGalleryRows([{ ...row('110x1001', 1), foto: null }], project, legacy)[0].url, null);
});
