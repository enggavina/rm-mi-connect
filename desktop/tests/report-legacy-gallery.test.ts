import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyGalleryEligible, legacyGalleryRows, legacyGalleryUrl, stableReportId } from '../src/server/reports/legacy-report-gallery';
import type { ProjectReportSources } from '../src/server/reports/project-sources';

const project = '5a5a14af-7795-5d34-a24b-32b00755e57b';
const legacy = '1780942609013x461283154813255700';
const host = '5dd428bcc7becd1b94f9a1fac504e910.cdn.bubble.io';
const original = `//${host}/f1234/photo.jpg`;
const row = (id: string, order: number) => ({
  _id: id, ProjetoRM: legacy, Lixeira: false, Seleçao_relatorio: true, foto: original,
  Numero: order, 'Modified Date': '2026-06-10T09:15:00.000Z',
});
const selection = { field: 'fotos', kind: 'gallery', required: true, selectedOnly: true } as const;
const source = (patch: Record<string, unknown> = {}) => ({
  model: { category: 'fotos' }, photos: [], blueprint: { bindings: [selection] }, ...patch,
} as ProjectReportSources);

test('usa o Bubble somente como fonte de uma galeria vazia com seleção integral', () => {
  assert.equal(legacyGalleryEligible(source()), true);
  assert.equal(legacyGalleryEligible(source({ photos: [{}] })), false);
  assert.equal(legacyGalleryEligible(source({ model: { category: 'outro' } })), false);
  for (const extra of [{ cellId: project }, { title: 'Porta' }, { stage: 'Teste' }, { selectedOnly: false }, { kind: 'comparison' }]) {
    assert.equal(legacyGalleryEligible(source({ blueprint: { bindings: [{ ...selection, ...extra }] } })), false);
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
