import test from 'node:test';
import assert from 'node:assert/strict';
import type { OperationProjectDetail } from '../src/server/operation/project-cache';
import { operationProjectInformation, operationProjectSummary } from '../src/server/operation/project-information';
import { documentKey, projectDocuments, projectGallery } from '../src/server/operation/project-library';

const id = (number: number) => `96000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const updated = '2026-11-30T13:15:00Z';
const row = (number: number, fields: object = {}) => ({ id: id(number), updated_at: updated, ...fields });
const invoice = 'https://example.invalid/invoice.pdf';
const raw = { cell_id: id(3), cell_name: 'Inspeção', project_id: id(4), workshop_id: id(1),
  operator_id: id(2), revision: 'a'.repeat(64), unchanged: false, tables: {
    rm_projetos: [row(4, { numero: '1212', cliente_id: id(7), equipamento_id: id(8), nota_fiscal: '12',
      arquivo_nota_fiscal_url: invoice, descricao_equipamento: 'Descrição histórica', data_contratual: '2026-11-30' })],
    rm_celulas_projeto: [row(5, { celula_id: id(3), projeto_id: id(4), status: 'em_dia', hours: 12, horas_previstas: 0,
      forms_ids: [id(6), id(6)], responsavel_id: id(2), status_historico: ['pendente', 'em_dia'] })],
    rm_equipamentos: [row(8, { projeto_id: id(4), descricao: 'Outra descrição', potencia: '42 kW' }),
      row(10, { projeto_id: id(4), descricao: 'Série indevida', potencia: '95 kW' })],
    rm_clientes: [row(7, { nome: 'Cliente A' })], rm_users: [row(2, { nome: 'Operadora A', chave: 'secret' })],
  } };

test('project information uses the equipment linked in both directions and preserves zero, dates and legacy descriptions', () => {
  const detail: OperationProjectDetail = { ...raw, mode: 'project' };
  const summary = operationProjectSummary(detail);
  assert.equal(summary.equipment, 'Descrição histórica');
  assert.equal(summary.formCount, 1);
  assert.equal(summary.status, 'Executando');
  const info = operationProjectInformation(detail);
  const flat = Object.fromEntries(info.sections.flatMap(section => section.fields.map(field => [field.label, field.value])));
  assert.equal(info.sections.length, 6);
  assert.equal(flat['Potência'], '42 kW');
  assert.equal(flat['Horas previstas'], '0');
  assert.equal(flat['Bloqueada'], 'Não');
  assert.equal(flat['Responsável'], 'Operadora A');
  assert.equal(flat['Histórico de status'], 'Pendente → Executando');
  assert.equal(flat['Data contratual'], '30/11/2026');
  assert.equal(flat['Descrição do equipamento'], 'Descrição histórica');
  assert.ok(!JSON.stringify(info).includes('secret'));
  detail.tables = { ...detail.tables, rm_equipamentos: [row(8, { projeto_id: id(14), potencia: 'Indevida' })] };
  assert.deepEqual(operationProjectInformation(detail).sections[3]?.fields, []);
});

test('the gallery shows only registered photos of the project and counts required slots in the current allocation', () => {
  const photo = { projeto_id: id(4), celula_id: id(3), lixeira: false, categoria_foto: 'obrigat_ria', foto_url: 'https://example.invalid/photo.png' };
  const detail: OperationProjectDetail = { ...raw, mode: 'gallery', tables: { ...raw.tables, rm_fotos: [
    row(21, { ...photo, foto_url: null }), row(22, { ...photo, created_by_user_id: id(2) }),
    row(23, { ...photo, tipo_recebimento: 'frente', celula_id: null }), row(24, { ...photo, projeto_id: id(15) }),
    row(25, { ...photo, lixeira: true }), row(26, { ...photo, celula_id: id(13), celula_nome: 'Outra célula' }),
  ] } };
  const gallery = projectGallery(detail);
  assert.deepEqual(gallery.photos.map(item => item.id), [id(22), id(23), id(26)]);
  assert.equal(gallery.required, 2);
  assert.equal(gallery.confirmed, 1);
  assert.equal(gallery.photos[0]?.author, 'Operadora A');
  assert.equal(gallery.photos[1]?.title, 'Vista frontal');
  assert.equal(gallery.photos[2]?.cell, 'Outra célula');
});

test('documents deduplicate the same invoice or file while preserving no-file records and scoped identifiers', () => {
  const detail: OperationProjectDetail = { ...raw, mode: 'documents', tables: { ...raw.tables,
    rm_docs: [row(21, { projeto_id: id(4), arquivo_url: invoice }), row(22, { projeto_id: id(4), nome: 'Anexo sem arquivo' }),
      row(23, { projeto_id: id(77), arquivo_url: 'https://example.invalid/other-office.pdf' })],
    rm_documentos: [row(22, { projeto_id: id(4), nome: 'Relatório sem arquivo' })],
  } };
  const { documents } = projectDocuments(detail);
  assert.deepEqual(documents.map(item => item.id), ['nota-fiscal', `anexo-${id(22)}`, `relatorio-${id(22)}`]);
  assert.equal(documents[0]?.title, 'Nota fiscal 12');
  assert.equal(documents[2]?.reference, undefined);
  for (const item of documents) assert.equal(documentKey.safeParse(item.id).success, true);
  assert.equal(documentKey.safeParse('https://example.invalid/invoice.pdf').success, false);
});
