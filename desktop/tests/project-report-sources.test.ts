import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from '@pdfme/pdf-lib';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { renderReportPdf } from '../src/server/reports/pdf';
import { collectReportPhotos, projectReportSourcesSchema, resolveProjectReport } from '../src/server/reports/project-sources';
import { starterReport } from '../src/server/reports/starter-templates';

const id = (value: number) => `14000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const updated = '2026-01-01T12:00:00Z';
const project = { id: id(1), numero: 'LOCAL-01', updated_at: updated, equipmentUpdatedAt: null, clientUpdatedAt: null,
  fields: { ordem_servico: 'LOCAL-01', equipamento: 'Motor', cliente: 'Oficina de teste' } };

function photo(index: number, title: string, stage: string, owner = project.id) {
  return { id: id(index), projeto_id: owner, celula_id: id(3), titulo: title, legenda: `Registro ${index}`,
    descricao: null, etapa: null, tipo_recebimento: null, identificador_foto_key: null,
    numero: index, selecao_relatorio: false, updated_at: updated, cell_name: stage };
}

async function photoAssets(photos: readonly { id: string }[]) {
  const pairs = await Promise.all(photos.map(async ({ id }, index) => {
    const width = index % 2 ? 24 : 12;
    const image = await sharp({ create: { width, height: 36 - width, channels: 3,
      background: { r: index * 9, g: 50, b: 220 - index * 8 } } }).png().toBuffer();
    return [id, { image: `data:image/png;base64,${image.toString('base64')}`,
      sha256: createHash('sha256').update(image).digest('hex') }] as const;
  }));
  return new Map(pairs);
}

test('o comparativo usa pares distintos e recusa completar pares com fotos de outra OS', async () => {
  const definition = starterReport('comparativo');
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Antes e depois', version: 2, category: 'comparativo' },
    blueprint: { definition, bindings: [{ kind: 'comparison', field: 'comparativo', required: true, beforeStage: 'Recebimento', afterStage: 'Expedição' }] },
    records: [], photos: [
      photo(10, 'Vista Frontal', 'Recebimento'), photo(11, 'vista frontal', 'Expedicao'),
      photo(12, 'Placa', 'Recebimento'), photo(13, 'Placa', 'Expedição', id(999)),
    ] });
  const assets = await photoAssets(sources.photos);
  assert.deepEqual(collectReportPhotos(sources).map(item => item.id), [id(10), id(11), id(12)]);
  const report = resolveProjectReport(sources, assets);
  assert.equal(report.checks[0].state, 'blocked');
  assert.match(report.checks[0].message, /uma imagem ausente/);
  const rows = report.values.comparativo;
  assert.ok(Array.isArray(rows));
  assert.notEqual(rows[0][1], rows[0][2]);
  assert.equal(rows[1][2], '');
  assert.deepEqual(report.references.comparativo.map(ref => 'id' in ref && ref.id), [id(10), id(11), id(12)]);
  assert.notEqual(resolveProjectReport(sources, new Map()).digest, report.digest);
  const pdf = await PDFDocument.load(await renderReportPdf(definition, report.values));
  assert.ok(pdf.getPageCount() >= 1);
});

test('a peritagem usa as respostas aprovadas da versão exata e omite pendência de bloco oculto', () => {
  const definition = starterReport('peritagem');
  const answer = (index: number, question: number, value: string, type: string, unit: string | null = null) => ({
    id: id(index), question_id: id(question), label: 'Pergunta', type, answer: value, items: [],
    date: null, end_date: null, time: null, unit, updated_at: updated,
  });
  const versions = (form: number, index: number) => ({
    cell_id: id(3), form_id: id(form), cell_name: 'Ensaios', form_name: `Ensaio ${form}`, questions: [],
    latest: { id: id(index + 1), status: 'em_an_lise', updated_at: updated },
    approved: { id: id(index), status: 'aprovado', updated_at: updated }, answers: [
      answer(index + 2, 20, form === 4 ? '0' : '99', 'numero', 'mili_ohms'),
      answer(index + 3, 21, 'Aprovado', 'escolha__nica'),
      answer(index + 4, 24, '2,5', 'numero', 'mega_ohms'),
      answer(index + 5, 25, '20', 'numero', 'ceusus'),
      answer(index + 6, 26, '3', 'numero', ' mΩ '),
      answer(index + 7, 27, '100', 'numero', ' rpm interno '),
    ],
  });
  const binding = (field: string, question: number) => ({
    kind: 'answer', field, required: true, cellId: id(3), formId: id(4), questionId: id(question),
  });
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Peritagem', version: 1, category: 'peritagem' },
    blueprint: { definition, bindings: [binding('instrumento', 20), binding('resultado', 21), binding('parecer', 22),
      { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4) }] },
    records: [versions(5, 40), versions(4, 30)], photos: [] });
  const report = resolveProjectReport(sources, new Map());
  assert.equal(report.values.instrumento, 0);
  assert.equal(report.checks.length, 3);
  assert.equal(report.checks[0].state, 'warning');
  assert.match(report.checks[0].href, /formularios\/14000000-0000-4000-8000-000000000030\?resposta=.*000032/);
  assert.equal(report.checks.some(check => check.field === 'parecer'), false);
  assert.deepEqual(report.values.ensaios, [
    ['Pergunta', '0', 'mΩ'], ['Pergunta', 'Aprovado', ''], ['Pergunta', '2.5', 'MΩ'],
    ['Pergunta', '20', '°C'], ['Pergunta', '3', 'mΩ'], ['Pergunta', '100', 'rpm interno'],
  ]);
  assert.deepEqual(definition.layout.schemas[0].find(block => block.name === 'ensaios')?.head, ['Medição', 'Valor', 'Unidade']);

  const selectedBinding = { kind: 'measurements' as const, field: 'ensaios', required: true,
    cellId: id(3), formId: id(4), questionIds: [id(24), id(20), id(22)] };
  const selected = resolveProjectReport({ ...sources, blueprint: { definition, bindings: [selectedBinding] } }, new Map());
  assert.deepEqual(selected.values.ensaios, [['Pergunta', '2.5', 'MΩ'], ['Pergunta', '0', 'mΩ']]);
  const [reference] = selected.references.ensaios;
  assert.ok(reference.kind === 'form');
  assert.deepEqual(reference.answers.map(item => item.questionId), [id(24), id(20)]);
  assert.equal(selected.checks[0].state, 'blocked');
  assert.match(selected.checks[0].message, /1 de 3 perguntas/);
  const optional = resolveProjectReport({ ...sources, blueprint: {
    definition, bindings: [{ ...selectedBinding, required: false }],
  } }, new Map());
  assert.equal(optional.checks[0].state, 'warning');
  assert.equal(projectReportSourcesSchema.safeParse({ ...sources, blueprint: {
    definition, bindings: [{ ...selectedBinding, questionIds: [id(20), id(20)] }],
  } }).success, false);
});

test('o anexo fotográfico pagina vinte fotos com retrato e paisagem sem repetição', async () => {
  const definition = starterReport('fotos');
  const selected = Array.from({ length: 20 }, (_, index) => ({ ...photo(100 + index, `Vista ${index + 1}`, 'Ensaios'), selecao_relatorio: true }));
  const unselected = photo(140, 'Evidência fora da seleção', 'Ensaios');
  const photos = [unselected, ...selected];
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Anexo fotográfico', version: 1, category: 'fotos' },
    blueprint: { definition, bindings: [{ kind: 'gallery', field: 'fotos', required: true, stage: 'Ensaios', selectedOnly: true }] }, records: [], photos });
  const assets = await photoAssets(photos);
  const report = resolveProjectReport(sources, assets);
  assert.deepEqual(collectReportPhotos(sources).map(item => item.id), selected.map(item => item.id));
  const rows = report.values.fotos;
  assert.ok(Array.isArray(rows));
  assert.equal(rows.length, 20);
  assert.equal(new Set(rows.map(row => row[1])).size, 20);
  assert.deepEqual(rows.map(row => row[1]), selected.map(item => assets.get(item.id)?.image));
  assert.deepEqual(report.checks.map(check => check.state), ['ready']);
  const pdf = await PDFDocument.load(await renderReportPdf(definition, report.values));
  assert.ok(pdf.getPageCount() > 1);

  const emptySelection = resolveProjectReport({ ...sources, photos: [unselected] }, assets);
  assert.deepEqual(emptySelection.values.fotos, []);
  assert.equal(emptySelection.checks[0].state, 'blocked');
  assert.match(emptySelection.checks[0].message, /Marque na galeria/);

  const previousBinding = { kind: 'gallery', field: 'fotos', required: true, stage: 'Ensaios' } as const;
  const previousReport = resolveProjectReport({ ...sources, blueprint: { definition, bindings: [previousBinding] } }, assets);
  assert.ok(Array.isArray(previousReport.values.fotos));
  assert.equal(previousReport.values.fotos.length, 21);
});
