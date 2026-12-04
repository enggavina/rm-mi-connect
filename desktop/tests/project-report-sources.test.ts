import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument } from '@pdfme/pdf-lib';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { prepareReport, renderReportPdf } from '../src/server/reports/pdf';
import { layOutReportPhotoGrids } from '../src/server/reports/photo-grid';
import { collectReportPhotos, maxReportSourceBytes, projectReportSourcesSchema, ReportSourceLimitError, resolveProjectReport } from '../src/server/reports/project-sources';
import { maxReportPhotoBytes, maxReportPhotoSourceBytes, prepareReportPhoto, reportPhotoByteBudget } from '../src/server/reports/photo-content';
import { starterReport } from '../src/server/reports/starter-templates';

const id = (value: number) => `14000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const updated = '2026-01-01T12:00:00Z';
const project = { id: id(1), numero: 'LOCAL-01', updated_at: updated, equipmentUpdatedAt: null, clientUpdatedAt: null,
  fields: { ordem_servico: 'LOCAL-01', equipamento: 'Motor', cliente: 'Oficina de teste' } };

test('a emissão pelo MCP resolve cada formulário preenchido e bloqueia uma resposta obrigatória ausente', () => {
  const definition = starterReport('peritagem');
  definition.conditions = [];
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Peritagem', form_name: 'Ensaio',
    latest: { id: id(5), status: 'em_an_lise', updated_at: updated }, approved: null, questions: [],
    answers: [{ id: id(6), question_id: id(7), label: 'Leitura', type: 'numero', answer: '0',
      items: [], date: null, end_date: null, time: null, unit: null, updated_at: updated }] };
  const binding = { kind: 'answer', field: 'parecer', cellId: id(3), formId: id(4), questionId: id(7), required: true };
  const snapshot = (occurrence: typeof record.latest | null | undefined, answer: string | null) => resolveProjectReport(
    projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Ensaio', category: 'ensaios', version: 1 },
      blueprint: { definition, bindings: [binding] }, photos: [],
      records: [{ ...record, submitted: occurrence, answers: [{ ...record.answers[0], answer }] }] }), new Map());

  for (const status of ['em_an_lise', 'aprovado', 'reprovado']) {
    const ready = snapshot({ ...record.latest, status }, '0');
    assert.equal(ready.values.parecer, 0);
    assert.equal(ready.checks[0].state, 'ready');
    assert.equal(ready.references.parecer[0].kind, 'form');
  }
  assert.equal(snapshot(record.latest, null).checks[0].state, 'blocked');
  assert.equal(snapshot(null, '0').checks[0].state, 'blocked');
  assert.equal(snapshot(undefined, '0').checks[0].state, 'blocked');
});

test('campos obrigatórios da OS rejeitam traços de preenchimento e mantêm códigos com hífen', () => {
  const definition = starterReport('peritagem');
  const required = { kind: 'project', field: 'ordem_servico', key: 'ordem_servico', required: true } as const;
  const optional = { kind: 'project', field: 'equipamento', key: 'equipamento', required: false } as const;
  const sources = projectReportSourcesSchema.parse({ project: { ...project, fields: { ...project.fields, equipamento: '—' } },
    model: { id: id(2), title: 'Peritagem', version: 1, category: 'peritagem' },
    blueprint: { definition, bindings: [required, optional] }, records: [], photos: [] });
  for (const placeholder of ['-', ' — ', '–', '−', '---']) {
    const result = resolveProjectReport({ ...sources, project: { ...sources.project,
      fields: { ...sources.project.fields, ordem_servico: placeholder } } }, new Map());
    assert.equal(result.values.ordem_servico, null);
    assert.equal(result.checks.find(check => check.field === 'ordem_servico')?.state, 'blocked');
    assert.equal(result.values.equipamento, '—');
  }
  const result = resolveProjectReport(sources, new Map());
  assert.equal(result.values.ordem_servico, 'LOCAL-01');
  assert.equal(result.checks.find(check => check.field === 'ordem_servico')?.state, 'ready');
  const withLegacyLabel = { ...sources.project, numero: 'OS 0001-02 #3',
    fields: { ...sources.project.fields, ordem_servico: 'OS 0001-02 #3', equipamento: 'OS Motores' } };
  const formatted = resolveProjectReport({ ...sources, project: withLegacyLabel }, new Map());
  assert.equal(formatted.values.ordem_servico, '0001-02 #3');
  assert.equal(formatted.values.equipamento, 'OS Motores');
  assert.equal(withLegacyLabel.numero, 'OS 0001-02 #3');
});

test('uma aprovação de etapa obrigatória usa a transição exata e bloqueia a emissão mesmo com o bloco oculto', () => {
  const definition = starterReport('peritagem');
  const binding = { kind: 'stageApproval', field: 'parecer', required: true, cellId: id(4), destinationCellId: id(5) } as const;
  const reference = { kind: 'stageApproval', id: id(6), cellId: id(4), destinationCellId: id(5),
    allocationId: id(7), approverId: id(8), approvedAt: updated, updatedAt: updated } as const;
  const decision = { origin: 'Rebobinamento', destination: 'Ensaio Parcial', reference };
  const wrong = { ...decision, reference: { ...reference, id: id(9), destinationCellId: id(10) } };
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Rebobinamento', version: 1, category: 'outro' },
    blueprint: { definition, bindings: [binding] }, records: [], photos: [], stageApprovals: [wrong] });
  const blocked = resolveProjectReport(sources, new Map());
  assert.equal(blocked.checks.find(check => check.field === 'parecer')?.state, 'blocked');
  assert.deepEqual(blocked.references.parecer, []);
  const ready = resolveProjectReport({ ...sources, stageApprovals: [wrong, decision] }, new Map());
  assert.equal(ready.checks.find(check => check.field === 'parecer')?.href, `/aprovacoes/${reference.id}`);
  assert.equal(ready.values.parecer, 'Rebobinamento - Ensaio Parcial · Aprovado em 01/01/2026');
  assert.deepEqual(ready.references.parecer, [reference]);
  assert.notEqual(ready.digest, blocked.digest);
});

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

test('a relação Ip/In preserva respostas inequívocas e bloqueia correntes e valores ambíguos', () => {
  const definition = starterReport('peritagem');
  definition.conditions = [];
  const approved = { id: id(31), status: 'aprovado', updated_at: updated };
  const binding = { kind: 'answer' as const, field: 'parecer', cellId: id(3), formId: id(4), questionId: id(20),
    valueFormat: 'ratio' as const, required: false };
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Placa', version: 1, category: 'outro' },
    blueprint: { definition, bindings: [binding] }, photos: [],
    records: [{ cell_id: id(3), form_id: id(4), cell_name: 'Placa', form_name: 'Dados', latest: approved, approved, questions: [],
      answers: [{ id: id(51), question_id: id(20), label: 'Ip/In', type: 'texto_curto', answer: '6,4', items: [],
        date: null, end_date: null, time: null, unit: 'amperes', updated_at: updated }] }] });
  const [record] = sources.records;
  const [answer] = record.answers;
  const render = (value: string, unit: string | null) => resolveProjectReport({ ...sources,
    records: [{ ...record, answers: [{ ...answer, answer: value, unit }] }] }, new Map());

  for (const [value, unit] of [['6,4 x', 'amperes'], ['6.4:1', 'amperes'], ['6,4', null], ['N/A', 'amperes']] as const) {
    const result = render(value, unit);
    assert.equal(result.values.parecer, value);
    assert.equal(result.checks[0].state, 'ready');
  }
  for (const [value, unit] of [['6,4', 'amperes'], ['65 A', null], ['0 x', null], ['-6', null]] as const) {
    const result = render(value, unit);
    assert.equal(result.values.parecer, null);
    assert.equal(result.checks[0].state, 'blocked');
    assert.match(result.checks[0].message, /confi|relaç/i);
    const [source] = result.references.parecer;
    assert.ok(source.kind === 'form');
    assert.equal(source.id, approved.id);
    assert.deepEqual(source.answers.map(item => item.id), [answer.id]);
  }
  assert.equal(render('', 'amperes').checks[0].state, 'warning');
  const previous = resolveProjectReport({ ...sources, blueprint: { definition, bindings: [{ ...binding, valueFormat: undefined }] } }, new Map());
  assert.equal(previous.values.parecer, '6,4');
  assert.equal(previous.checks[0].state, 'ready');
});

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

test('o comparativo deixa de fora fotos repetidas e títulos ambíguos sem ocultar os pares confirmados', async () => {
  const definition = starterReport('comparativo');
  const binding = { kind: 'comparison', field: 'comparativo', required: true, beforeStage: 'Recebimento', afterStage: 'Expedição' } as const;
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Antes e depois', version: 2, category: 'comparativo' },
    blueprint: { definition, bindings: [binding] }, records: [], photos: [
      photo(20, 'Vista frontal', 'Recebimento'), photo(21, 'Vista frontal', 'Expedição'),
      photo(22, 'Vista traseira', 'Recebimento'), photo(23, 'Vista traseira', 'Expedição'),
      photo(24, 'Carcaça', 'Recebimento'), photo(25, 'Carcaça', 'Expedição'),
      photo(26, 'Tampa', 'Recebimento'), photo(27, 'Tampa', 'Recebimento'), photo(28, 'Tampa', 'Expedição'),
    ] });
  const original = await photoAssets(sources.photos);
  const assets = new Map<string, { image: string; sha256: string; renderedSha256?: string }>(original);
  assets.set(id(23), original.get(id(22))!);
  const shell = original.get(id(24))!;
  assets.set(id(25), { ...original.get(id(25))!, image: shell.image, renderedSha256: shell.sha256 });

  const report = resolveProjectReport(sources, assets);
  assert.equal(report.checks[0].state, 'blocked');
  assert.match(report.checks[0].message, /mesma imagem/);
  assert.match(report.checks[0].message, /mais de uma foto/);
  const rows = report.values.comparativo;
  assert.ok(Array.isArray(rows));
  assert.deepEqual(rows.map(row => row.slice(1)), [[original.get(id(20))!.image, original.get(id(21))!.image]]);
  assert.deepEqual(report.references.comparativo.map(ref => 'id' in ref && ref.id), [id(20), id(21)]);

  const optional = resolveProjectReport({ ...sources, blueprint: { definition, bindings: [{ ...binding, required: false }] } }, assets);
  assert.equal(optional.checks[0].state, 'warning');
  assert.deepEqual(optional.values.comparativo, rows);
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

test('a seleção de dezenove JPEG grandes cabe no PDF preservando a seleção e os hashes das fontes', async () => {
  const width = 1600;
  const height = 1200;
  const raw = Buffer.alloc(width * height * 3);
  let random = 0x39ce2f97;
  for (let i = 0; i < raw.length; i++) {
    random ^= random << 13;
    random ^= random >>> 17;
    random ^= random << 5;
    raw[i] = random & 0xff;
  }
  const original = await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 94 }).withMetadata({ orientation: 6 }).toBuffer();
  const count = 19;
  assert.ok(original.length <= maxReportPhotoBytes && original.length * count * 4 / 3 > maxReportSourceBytes);
  const asset = await prepareReportPhoto(original, 'image/jpeg', reportPhotoByteBudget(count));
  assert.ok(asset);
  const rendered = Buffer.from(asset.image.split(',')[1], 'base64');
  const metadata = await sharp(rendered).metadata();
  assert.ok(metadata.width && metadata.height && metadata.width < metadata.height);
  assert.equal(asset.sha256, createHash('sha256').update(original).digest('hex'));
  assert.equal(asset.renderedSha256, createHash('sha256').update(rendered).digest('hex'));
  assert.notEqual(asset.renderedSha256, asset.sha256);
  assert.ok(asset.image.length * count < maxReportSourceBytes);

  const selected = Array.from({ length: count }, (_, index) => ({ ...photo(100 + index, `Vista ${index + 1}`, 'Ensaios'), selecao_relatorio: true }));
  const excluded = photo(130, 'Fora do anexo', 'Ensaios');
  const definition = starterReport('fotos');
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Anexo fotográfico', version: 1, category: 'fotos' },
    blueprint: { definition, bindings: [{ kind: 'gallery', field: 'fotos', required: true, selectedOnly: true }] },
    records: [], photos: [...selected, excluded] });
  const report = resolveProjectReport(sources, new Map([...selected, excluded].map(photo => [photo.id, asset])));
  assert.equal(report.checks[0].state, 'ready');
  assert.deepEqual(report.references.fotos.map(reference => 'id' in reference && reference.id), selected.map(photo => photo.id));
  assert.ok(report.references.fotos.every(ref => ref.kind === 'photo' && ref.sha256 === asset.sha256 && ref.renderedSha256 === asset.renderedSha256));
  assert.ok((await PDFDocument.load(await renderReportPdf(definition, report.values))).getPageCount() > 1);
});

test('a galeria em duas colunas conserva a ordem, as legendas e a seleção em páginas de quatro fotos', async () => {
  const definition = starterReport('fotos');
  const gallery = definition.layout.schemas[0].find(block => block.name === 'fotos');
  assert.ok(gallery);
  gallery.photoGrid = true;
  gallery.height = 70;
  const selected = Array.from({ length: 7 }, (_, index) => ({ ...photo(100 + index, `Vista ${index + 1}`, 'Ensaios'), selecao_relatorio: true }));
  const photos = [photo(130, 'Fora da seleção', 'Ensaios'), ...selected,
    { ...photo(140, 'Outra OS', 'Ensaios', id(33)), selecao_relatorio: true }];
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Galeria', version: 1, category: 'fotos' },
    blueprint: { definition, bindings: [{ kind: 'gallery', field: 'fotos', required: true, selectedOnly: true }] }, records: [], photos });
  const assets = await photoAssets(photos);
  const report = resolveProjectReport(sources, assets);
  assert.deepEqual(report.references.fotos.map(ref => ref.kind === 'photo' && ref.id), selected.map(photo => photo.id));
  const prepared = prepareReport(definition, report.values);
  const layout = await layOutReportPhotoGrids(prepared.template, prepared.inputs[0]);
  const images = layout.template.schemas.map(page => page.filter(block => block.type === 'image'));
  assert.deepEqual(images.map(page => page.length), [4, 3]);
  assert.deepEqual(images.flat().map(block => layout.inputs[0][block.name]), selected.map(photo => assets.get(photo.id)?.image));
  for (const [pageIndex, blocks] of images.entries()) {
    assert.equal(blocks[0].position.y, blocks[1].position.y);
    assert.ok(blocks[0].position.x < blocks[1].position.x);
    const captions = layout.template.schemas[pageIndex].filter(block => block.type === 'text' && block.name.startsWith('Foto do anexo'));
    assert.deepEqual(captions.map(block => block.position.y), blocks.map(block => block.position.y + block.height + 2));
    assert.deepEqual(captions.map(block => layout.inputs[0][block.name]), selected.slice(pageIndex * 4, pageIndex * 4 + 4)
      .map(photo => [photo.titulo, photo.cell_name, photo.legenda].join('\n')));
  }
  assert.equal((await PDFDocument.load(await renderReportPdf(definition, report.values))).getPageCount(), 2);
  assert.equal(projectReportSourcesSchema.safeParse({ ...sources, blueprint: { definition, bindings: [] } }).success, false);
});

test('uma legenda maior que a coluna continua em outras páginas sem repetir a foto', async () => {
  const definition = starterReport('fotos');
  const gallery = definition.layout.schemas[0].find(block => block.name === 'fotos');
  assert.ok(gallery);
  gallery.photoGrid = true;
  gallery.height = 65;
  const asset = (await photoAssets([{ id: id(1) }])).get(id(1));
  assert.ok(asset);
  const caption = Array.from({ length: 105 }, (_, index) => `Linha ${index}: descrição da evidência fotográfica`).join('\n');
  const values = { fotos: [[caption, asset.image]] };
  const prepared = prepareReport(definition, values);
  const layout = await layOutReportPhotoGrids(prepared.template, prepared.inputs[0]);
  const blocks = layout.template.schemas.flat();
  const text = blocks.find(block => block.type === 'text' && block.name.startsWith('Foto do anexo'));
  assert.ok(text);
  assert.equal(text.width, gallery.width);
  assert.equal(text.overflow, 'expand');
  assert.equal(layout.inputs[0][text.name], caption);
  assert.equal(blocks.filter(block => block.type === 'image').length, 1);
  assert.ok((await PDFDocument.load(await renderReportPdf(definition, values))).getPageCount() > 2);
});

test('uma foto que já cabe conserva os bytes e o limite de renderização continua explícito', async () => {
  const input = await sharp({ create: { width: 32, height: 32, channels: 4, background: { r: 175, g: 47, b: 49, alpha: 0.35 } } }).png().toBuffer();
  const hash = createHash('sha256').update(input).digest('hex');
  assert.deepEqual(await prepareReportPhoto(input, 'image/png', reportPhotoByteBudget(1)), {
    sha256: hash, image: `data:image/png;base64,${input.toString('base64')}`,
  });
  await assert.rejects(prepareReportPhoto(input, 'image/png', 32), ReportSourceLimitError);
  assert.equal(await prepareReportPhoto(Buffer.from('texto'), 'image/png'), null);
});

test('o JPEG de origem acima de 2 MiB entra no orçamento do PDF sem perder o hash do original', async () => {
  const width = 2400;
  const height = 1600;
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 0x16b96a53;
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels[i] = seed & 0xff;
  }
  const original = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 94 }).toBuffer();
  assert.ok(original.length > maxReportPhotoBytes && original.length <= maxReportPhotoSourceBytes);
  const budget = reportPhotoByteBudget(16);
  const photo = await prepareReportPhoto(original, 'image/jpeg', budget);
  assert.ok(photo?.renderedSha256);
  const rendered = Buffer.from(photo.image.split(',')[1], 'base64');
  assert.ok(rendered.length <= budget && rendered.length < original.length);
  assert.equal(photo.sha256, createHash('sha256').update(original).digest('hex'));
  assert.equal(photo.renderedSha256, createHash('sha256').update(rendered).digest('hex'));
  assert.equal(await prepareReportPhoto(Buffer.alloc(maxReportPhotoSourceBytes + 1), 'image/jpeg'), null);
});

test('um JPEG legado com bytes após o fim da imagem retém a origem e gera um JPEG limpo para o PDF', async () => {
  const jpeg = await sharp({ create: { width: 48, height: 24, channels: 3, background: '#2162a3' } }).jpeg().toBuffer();
  const original = Buffer.concat([jpeg, Buffer.from('dados de câmera após a imagem')]);
  const asset = await prepareReportPhoto(original, 'image/jpeg', reportPhotoByteBudget(1));
  assert.ok(asset?.renderedSha256);
  const rendered = Buffer.from(asset.image.split(',')[1], 'base64');
  assert.equal(asset.sha256, createHash('sha256').update(original).digest('hex'));
  assert.equal(asset.renderedSha256, createHash('sha256').update(rendered).digest('hex'));
  assert.notEqual(asset.renderedSha256, asset.sha256);
  assert.equal(rendered.readUInt16BE(rendered.length - 2), 0xffd9);
  const metadata = await sharp(rendered).metadata();
  assert.equal(metadata.width, 48);
  assert.equal(metadata.height, 24);
  assert.equal(await prepareReportPhoto(jpeg.subarray(0, -2), 'image/jpeg'), null);
  assert.equal((await prepareReportPhoto(jpeg, 'image/jpeg'))?.renderedSha256, undefined);
});

test('o checklist mantém a observação na linha do item e usa respostas de uma única ocorrência aprovada', async () => {
  const definition = starterReport('peritagem');
  const table = definition.layout.schemas[0].find(block => block.name === 'ensaios')!;
  table.head = ['Item', 'Resposta', 'Observação'];
  const entry = (index: number, question: number, text: string, type = 'texto_longo') => ({
    id: id(index), question_id: id(question), label: 'Pergunta', type, answer: text, items: [],
    date: null, end_date: null, time: null, unit: null, updated_at: updated,
  });
  const record = {
    cell_id: id(3), form_id: id(4), cell_name: 'Desmontagem', form_name: 'Ordem de Serviço', questions: [],
    latest: { id: id(30), status: 'aprovado', updated_at: updated },
    approved: { id: id(30), status: 'aprovado', updated_at: updated }, answers: [
      entry(42, 22, 'Revisar fixação'), entry(45, 98, 'Fora do checklist'),
      entry(44, 24, '  '), entry(41, 21, '0', 'numero'), entry(43, 23, 'N/A'),
    ],
  };
  const binding = { field: 'ensaios', kind: 'measurements', required: true, cellId: id(3), formId: id(4), checklistRows: [
    { label: 'Tampa', answerQuestionId: id(23), noteQuestionId: id(24) },
    { label: 'Anel de fixação', answerQuestionId: id(21), noteQuestionId: id(22) },
  ] };
  const original = { project, model: { id: id(2), title: 'Ordem de Serviço', version: 1, category: 'outro' },
    blueprint: { definition, bindings: [binding] },
    records: [{ ...record, form_id: id(5), answers: [entry(49, 22, 'Outra versão')] }, record], photos: [] };
  const sources = projectReportSourcesSchema.parse(original);
  const report = resolveProjectReport(sources, new Map());
  assert.deepEqual(report.values.ensaios, [['Tampa', 'N/A', ''], ['Anel de fixação', '0', 'Revisar fixação']]);
  assert.equal(report.checks[0].state, 'ready');
  const [reference] = report.references.ensaios;
  assert.ok(reference.kind === 'form');
  assert.equal(reference.id, id(30));
  assert.deepEqual(reference.answers.map(item => item.id), [id(43), id(41), id(42)]);
  assert.ok((await PDFDocument.load(await renderReportPdf(definition, report.values))).getPageCount() > 0);

  const incomplete = resolveProjectReport({ ...sources, records: [{ ...record, answers: [entry(42, 22, 'Revisar fixação')] }] }, new Map());
  assert.equal(incomplete.checks[0].state, 'blocked');
  assert.match(incomplete.checks[0].message, /2 de 2 itens/);
  assert.deepEqual(incomplete.values.ensaios, [['Tampa', '', ''], ['Anel de fixação', '', 'Revisar fixação']]);
  for (const invalid of [
    { ...binding, questionIds: [id(21)] },
    { ...binding, checklistRows: [{ label: 'Tampa', answerQuestionId: id(21), noteQuestionId: id(21) }] },
    { ...binding, checklistRows: [] },
  ]) assert.equal(projectReportSourcesSchema.safeParse({ ...original, blueprint: { definition, bindings: [invalid] } }).success, false);
});

test('a lista de materiais mantém cada resposta opcional ou obrigatória em sua coluna de origem', () => {
  const definition = starterReport('peritagem');
  const block = definition.layout.schemas[0].find(item => item.name === 'ensaios')!;
  block.head = ['Item', 'Quantidade', 'Unidade', 'Descrição', 'Código'];
  block.headWidthPercentages = [10, 15, 15, 40, 20];
  const entry = (index: number, text: string, type: string, unit: string | null = null) => ({
    id: id(index + 40), question_id: id(index), label: 'Questão', type, answer: text, items: [],
    date: null, end_date: null, time: null, unit, updated_at: updated,
  });
  const record = {
    cell_id: id(3), form_id: id(4), cell_name: 'Peritagem', form_name: 'Lista de materiais', questions: [],
    latest: { id: id(31), status: 'aprovado', updated_at: updated },
    approved: { id: id(31), status: 'aprovado', updated_at: updated },
    answers: [entry(23, 'Placa', 'texto_curto'), entry(22, 'un', 'texto_curto'),
      entry(21, '0', 'numero', 'un'), entry(24, '00142', 'texto_curto')],
  };
  const formRows = [
    ['1', { questionId: id(21) }, { questionId: id(22) }, { questionId: id(23) }, { questionId: id(24) }],
    ['2', '', '', { questionId: id(25), required: false }, ''],
  ];
  const binding = { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4), formRows };
  const payload = { project, model: { id: id(2), title: 'Materiais', version: 1, category: 'outro' },
    blueprint: { definition, bindings: [binding] }, records: [record], photos: [] };
  const sources = projectReportSourcesSchema.parse(payload);
  const result = resolveProjectReport(sources, new Map());
  assert.deepEqual(result.values.ensaios, [['1', '0', 'un', 'Placa', '00142'], ['2', '', '', '', '']]);
  assert.equal(result.checks[0].state, 'ready');
  const [reference] = result.references.ensaios;
  assert.ok(reference.kind === 'form');
  assert.deepEqual(reference.answers.map(answer => answer.questionId), [id(21), id(22), id(23), id(24)]);
  const pending = resolveProjectReport({ ...sources, records: [{ ...record, answers: record.answers.slice(0, 2) }] }, new Map());
  assert.equal(pending.checks[0].state, 'blocked');
  assert.match(pending.checks[0].message, /2 de 4 campos/);
  assert.deepEqual(pending.missingInputs.ensaios, [
    { row: 0, column: 1, questionIds: [id(21)] }, { row: 0, column: 4, questionIds: [id(24)] },
  ]);
  for (const invalid of [
    [['1', { questionId: id(21) }]],
    [['1', 'texto fixo', '', '', '']],
    [formRows[0], ['2']],
  ]) assert.equal(projectReportSourcesSchema.safeParse({ ...payload,
    blueprint: { definition, bindings: [{ ...binding, formRows: invalid }] },
  }).success, false);
});

test('vincula a resposta histórica apenas pela tag dentro do envio aprovado', () => {
  const definition = starterReport('peritagem');
  const block = definition.layout.schemas[0].find(item => item.name === 'ensaios')!;
  block.head = ['Medição', 'Valor', 'Unidade'];
  const approved = { id: id(31), status: 'aprovado', updated_at: updated };
  const historical = { id: id(60), question_id: null, legacy_tag: 'ohmica_desequilibrio',
    label: 'Desequilíbrio encontrado', type: 'texto_curto', answer: '0,14', items: [],
    date: null, end_date: null, time: null, unit: 'porcentagem', updated_at: updated };
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Peritagem', form_name: 'Ensaio inicial',
    questions: [], latest: approved, approved, answers: [historical] };
  const binding = { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4) };
  const formRows = [['Desequilíbrio encontrado', { legacyTag: historical.legacy_tag }, '%']];
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Peritagem', version: 1, category: 'peritagem' },
    blueprint: { definition, bindings: [{ ...binding, formRows }] }, records: [record], photos: [] });
  const result = resolveProjectReport(sources, new Map());
  assert.deepEqual(result.values.ensaios, [['Desequilíbrio encontrado', '0,14', '%']]);
  assert.equal(result.checks[0].state, 'ready');
  const [reference] = result.references.ensaios;
  assert.ok(reference.kind === 'form');
  assert.equal(reference.id, approved.id);
  assert.deepEqual(reference.answers, [{ id: historical.id, questionId: null, legacyTag: historical.legacy_tag, updatedAt: updated }]);
  const duplicate = resolveProjectReport({ ...sources, records: [{ ...record, answers: [historical, { ...historical, id: id(61) }] }] }, new Map());
  assert.equal(duplicate.checks[0].state, 'blocked');
  const alias = 'ohmica_desiquilibrio';
  const alternative = { ...historical, id: id(62), legacy_tag: alias };
  const withAliases = projectReportSourcesSchema.parse({ ...sources,
    blueprint: { definition, bindings: [{ ...binding, formRows: [['Desequilíbrio encontrado', {
      legacyTag: historical.legacy_tag, legacyAliases: [alias],
    }, '%']] }] } });
  const resolve = (answers: (typeof record.answers)[number][]) => resolveProjectReport({ ...withAliases,
    records: [{ ...record, answers }] }, new Map());
  const viaAlias = resolve([alternative]);
  assert.deepEqual(viaAlias.values.ensaios, result.values.ensaios);
  const [aliasReference] = viaAlias.references.ensaios;
  assert.ok(aliasReference.kind === 'form');
  assert.equal(aliasReference.answers[0].legacyTag, alias);
  assert.equal(resolve([historical, alternative]).checks[0].state, 'ready');
  assert.equal(resolve([historical, { ...alternative, answer: 'N/A' }]).checks[0].state, 'blocked');
  const pending = resolveProjectReport({ ...sources, records: [{ ...record, approved: null }] }, new Map());
  assert.equal(pending.checks[0].state, 'blocked');
  const implicit = projectReportSourcesSchema.parse({ ...sources, blueprint: { definition, bindings: [binding] } });
  assert.deepEqual(resolveProjectReport(implicit, new Map()).values.ensaios, []);
});

test('a calibração só deixa de ser exigida com todas as respostas históricas explicitamente N/A', () => {
  const definition = starterReport('peritagem');
  const block = definition.layout.schemas[0].find(item => item.name === 'ensaios')!;
  block.head = ['Medição', 'Valor'];
  block.headWidthPercentages = [60, 40];
  const approved = { id: id(31), status: 'aprovado', updated_at: updated };
  const answer = (key: string, index: number, value: string) => ({
    id: id(index), question_id: null, legacy_tag: key, label: key, type: 'texto_curto',
    answer: value, items: [], date: null, end_date: null, time: null, unit: null, updated_at: updated,
  });
  const reading = answer('hipot_u1', 62, 'N/A');
  const outcome = answer('conclusion_volt_hipot', 63, 'N/A - Não se aplica');
  const calibration = answer('hipot_data', 64, '01/10/2025');
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Peritagem', form_name: 'Ensaio inicial',
    questions: [], latest: approved, approved, answers: [reading, outcome] };
  const conditionalDate = { legacyTag: calibration.legacy_tag,
    optionalWhenAllNotApplicable: [reading.legacy_tag, outcome.legacy_tag] };
  const formRows = [
    ['Hipot U1', { legacyTag: reading.legacy_tag }],
    ['Avaliação registrada', { legacyTag: outcome.legacy_tag }],
    ['Data de calibração', conditionalDate],
  ];
  const binding = { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4), formRows };
  const sources = projectReportSourcesSchema.parse({ project, model: { id: id(2), title: 'Peritagem', version: 1, category: 'peritagem' },
    blueprint: { definition, bindings: [binding] }, records: [record], photos: [] });
  const result = resolveProjectReport(sources, new Map());
  assert.equal(result.checks[0].state, 'ready');
  assert.deepEqual(result.values.ensaios, [
    ['Hipot U1', 'N/A'], ['Avaliação registrada', 'N/A - Não se aplica'], ['Data de calibração', ''],
  ]);
  const [used] = result.references.ensaios;
  assert.ok(used.kind === 'form');
  assert.deepEqual(used.answers.map(a => a.id), [reading.id, outcome.id]);
  const alias = 'hipot_alternativo_u1';
  const aliased = projectReportSourcesSchema.parse({ ...sources, blueprint: { definition, bindings: [{ ...binding,
    formRows: [['Hipot U1', { legacyTag: reading.legacy_tag, legacyAliases: [alias] }], ...formRows.slice(1)],
  }] }, records: [{ ...record, answers: [{ ...reading, legacy_tag: alias }, outcome] }] });
  assert.equal(resolveProjectReport(aliased, new Map()).checks[0].state, 'ready');

  const resolve = (answers: (typeof record.answers)[number][]) =>
    resolveProjectReport({ ...sources, records: [{ ...record, answers }] }, new Map());
  assert.equal(resolve([{ ...reading, answer: '1000' }, outcome]).checks[0].state, 'blocked');
  assert.equal(resolve([{ ...reading, answer: '' }, outcome]).checks[0].state, 'blocked');
  assert.equal(resolve([reading]).checks[0].state, 'blocked');
  assert.equal(resolve([reading, { ...outcome, answer: 'Aprovado' }]).checks[0].state, 'blocked');
  assert.equal(resolve([reading, outcome, { ...outcome, id: id(65) }]).checks[0].state, 'blocked');
  assert.equal(resolve([{ ...reading, answer: '1000' }, { ...outcome, answer: 'Aprovado' }, calibration]).checks[0].state, 'ready');
  const pending = resolveProjectReport({ ...sources, records: [{ ...record, approved: null }] }, new Map());
  assert.equal(pending.checks[0].state, 'blocked');

  const unsupported = [...formRows.slice(0, 2), ['Data de calibração', { ...conditionalDate, optionalWhenAllNotApplicable: ['outro_envio'] }]];
  assert.equal(projectReportSourcesSchema.safeParse({ ...sources,
    blueprint: { definition, bindings: [{ ...binding, formRows: unsupported }] } }).success, false);
});

test('o nome do revisor vem do envio aprovado indicado e a referência preserva a identidade', () => {
  const approved = { id: id(31), status: 'aprovado', updated_at: updated, reviewed_at: updated,
    reviewer: { id: id(32), name: 'Revisor do envio', updated_at: updated } };
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Delineamento', form_name: 'Ficha elétrica',
    latest: { id: id(33), status: 'em_an_lise', updated_at: updated }, approved, questions: [], answers: [] };
  const binding = { field: 'parecer', kind: 'answer', required: true, cellId: id(3), formId: id(4), formField: 'reviewer' };
  const payload = { project, model: { id: id(2), title: 'Delineamento', category: 'outro', version: 1 },
    records: [record], photos: [], blueprint: { definition: { ...starterReport('peritagem'), conditions: [] }, bindings: [binding] } };
  const sources = projectReportSourcesSchema.parse(payload);
  const found = resolveProjectReport(sources, new Map());
  assert.equal(found.values.parecer, 'Revisor do envio');
  assert.deepEqual(found.references.parecer, [{ kind: 'form', id: approved.id, formId: record.form_id, cellId: record.cell_id,
    updatedAt: updated, reviewedAt: updated, answers: [], reviewer: { id: id(32), updatedAt: updated } }]);
  const noReviewer = resolveProjectReport({ ...sources, records: [{ ...record, approved: { ...approved, reviewer: undefined } }] }, new Map());
  const noApproval = resolveProjectReport({ ...sources, records: [{ ...record, approved: null }] }, new Map());
  assert.equal(noReviewer.checks[0].state, 'blocked');
  assert.equal(noApproval.checks[0].state, 'blocked');
  assert.equal(projectReportSourcesSchema.safeParse({ ...payload, blueprint: { ...payload.blueprint,
    bindings: [{ ...binding, questionId: id(41) }] } }).success, false);
});

test('a tabela calcula correções com as medições do envio aprovado e conserva todas as fontes', () => {
  const definition = starterReport('peritagem');
  const block = definition.layout.schemas[0].find(item => item.name === 'ensaios')!;
  block.head = ['Isolamento', 'Resistência', 'Desequilíbrio'];
  const entry = (index: number, text: string, unit: string) => ({
    id: id(index + 300), question_id: id(index), label: 'Questão', type: 'texto_curto', answer: text, items: [],
    date: null, end_date: null, time: null, unit, updated_at: updated,
  });
  const answers = [entry(51, '20 °C', 'ceusus'), entry(52, '200,0 MΩ', 'mega_ohms'),
    entry(53, '100', 'mili_ohms'), entry(54, '110', 'mili_ohms'), entry(55, '105', 'mili_ohms')];
  const approved = { id: id(31), status: 'aprovado', updated_at: updated };
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Testes Finais', form_name: 'Motores AC-BT',
    questions: [], latest: approved, approved, answers };
  const formRows = [[{ calculation: 'insulationAt40C', questionIds: [id(51), id(52)] },
    { calculation: 'copperAt25C', questionIds: [id(51), id(53)] },
    { calculation: 'copperImbalanceAt25C', questionIds: [id(51), id(53), id(54), id(55)] }]];
  const binding = { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4), formRows };
  const payload = { project, model: { id: id(2), title: 'Ensaios', version: 1, category: 'ensaios' },
    blueprint: { definition, bindings: [binding] }, records: [record], photos: [] };
  const sources = projectReportSourcesSchema.parse(payload);
  const result = resolveProjectReport(sources, new Map());
  assert.deepEqual(result.values.ensaios, [['50.00 MΩ', '102.0 mΩ', '10.00 %']]);
  assert.equal(result.checks[0].state, 'ready');
  const [reference] = result.references.ensaios;
  assert.ok(reference.kind === 'form');
  assert.equal(reference.id, approved.id);
  assert.deepEqual(new Set(reference.answers.map(answer => answer.questionId)), new Set([51, 52, 53, 54, 55].map(id)));

  const invalidInputs = resolveProjectReport({ ...sources, records: [{ ...record, answers: [answers[0],
    entry(52, '200 mΩ', 'mega_ohms'), entry(53, '0', 'mili_ohms'), answers[3], answers[4]] }] }, new Map());
  assert.deepEqual(invalidInputs.values.ensaios, [['', '0.0 mΩ', '']]);
  assert.equal(invalidInputs.checks[0].state, 'blocked');
  assert.match(invalidInputs.checks[0].message, /2 de 3 campos/);

  const optional = projectReportSourcesSchema.parse({ ...payload, blueprint: { definition, bindings: [{ ...binding,
    formRows: [formRows[0].map(cell => ({ ...cell, required: false }))] }] } });
  const explicitlyInapplicable = [entry(52, 'N/A', 'mega_ohms'), entry(53, 'Não se aplica', 'mili_ohms'),
    entry(54, 'N/A', 'mili_ohms'), entry(55, 'N/A', 'mili_ohms')];
  const inapplicable = resolveProjectReport({ ...optional, records: [{ ...record, answers: explicitlyInapplicable }] }, new Map());
  assert.deepEqual(inapplicable.values.ensaios, [['N/A', 'N/A', 'N/A']]);
  assert.equal(inapplicable.checks[0].state, 'ready');
  const [inapplicableSource] = inapplicable.references.ensaios;
  assert.ok(inapplicableSource.kind === 'form' && inapplicableSource.id === approved.id);
  assert.deepEqual(inapplicableSource.answers.map(answer => answer.id), explicitlyInapplicable.map(answer => answer.id));

  const partial = resolveProjectReport({ ...optional, records: [{ ...record, answers: [answers[0],
    entry(52, 'N/A', 'mili_ohms'), explicitlyInapplicable[1], answers[3]] }] }, new Map());
  assert.deepEqual(partial.values.ensaios, [['', 'N/A', '']]);
  const mandatory = resolveProjectReport({ ...sources, records: [{ ...record, answers: explicitlyInapplicable }] }, new Map());
  assert.deepEqual(mandatory.values.ensaios, [['', '', '']]);
  assert.equal(mandatory.checks[0].state, 'blocked');

  const equal = resolveProjectReport({ ...sources, records: [{ ...record, answers: [entry(51, '25', 'ceusus'), answers[1],
    ...[53, 54, 55].map(index => entry(index, '2.25', 'mili_ohms'))] }] }, new Map());
  assert.deepEqual(equal.values.ensaios, [['70.71 MΩ', '2.2 mΩ', '0.00 %']]);
  assert.notEqual(equal.digest, result.digest);
  const withoutApproval = resolveProjectReport({ ...sources, records: [{ ...record, approved: null }] }, new Map());
  assert.deepEqual(withoutApproval.values.ensaios, []);
  assert.equal(withoutApproval.checks[0].state, 'blocked');
  for (const questionIds of [[id(51)], [id(51), id(51)]]) {
    const malformed = [[{ calculation: 'insulationAt40C', questionIds }, ...formRows[0].slice(1)]];
    assert.equal(projectReportSourcesSchema.safeParse({ ...payload,
      blueprint: { definition, bindings: [{ ...binding, formRows: malformed }] } }).success, false);
  }
});

test('IA e IP usam as leituras corrigidas do mesmo envio e distinguem N/A de fonte ausente', () => {
  const definition = starterReport('peritagem');
  definition.layout.schemas[0].find(item => item.name === 'ensaios')!.head = ['IA', 'IP'];
  const reading = (index: number, answer: string, unit = 'mega_ohms') => ({
    id: id(index + 400), question_id: id(index), label: 'Leitura', type: 'numero', answer,
    unit, items: [], date: null, end_date: null, time: null, updated_at: updated,
  });
  const temperature = reading(51, '40', 'ceusus');
  const r30 = reading(52, '0.0044');
  const r60 = reading(53, '0.0064');
  const r600 = reading(54, '0.0124');
  const approved = { id: id(31), status: 'aprovado', updated_at: updated };
  const record = { cell_id: id(3), form_id: id(4), cell_name: 'Testes finais', form_name: 'Motores AC-BT',
    latest: approved, approved, questions: [], answers: [temperature, r30, r60, r600] };
  const ratio = (early: number, late: number, required?: boolean) => ({
    calculation: 'insulationTimeRatio', questionIds: [id(51), id(early), id(late)], required,
  });
  const binding = { kind: 'measurements', field: 'ensaios', required: true, cellId: id(3), formId: id(4),
    formRows: [[ratio(52, 53), ratio(53, 54, false)]] };
  const sources = projectReportSourcesSchema.parse({ project,
    model: { id: id(2), title: 'Índices', version: 1, category: 'ensaios' },
    blueprint: { definition, bindings: [binding] }, records: [record], photos: [],
  });

  const resolveReadings = (...answers: typeof record.answers) => resolveProjectReport({ ...sources,
    records: [{ ...record, answers }] }, new Map());
  const result = resolveReadings(temperature, r30, r60, r600);
  assert.deepEqual(result.values.ensaios, [['1.50', '2.00']]);
  const [reference] = result.references.ensaios;
  assert.ok(reference.kind === 'form' && reference.id === approved.id);
  assert.deepEqual(reference.answers.map(answer => answer.id), record.answers.map(answer => answer.id));

  assert.deepEqual(resolveReadings(temperature, r30, r60, reading(54, 'N/A')).values.ensaios, [['1.50', 'N/A']]);
  assert.deepEqual(resolveReadings(temperature, r30, r60).values.ensaios, [['1.50', '']]);
  assert.deepEqual(resolveReadings(temperature, reading(52, '0'), r60, r600).values.ensaios, [['', '2.00']]);
  assert.equal(resolveReadings(temperature, reading(52, '4.4', 'mili_ohms'), r60, r600).checks[0].state, 'blocked');
  assert.deepEqual(resolveProjectReport({ ...sources, records: [{ ...record, approved: null }] }, new Map())
    .values.ensaios, []);
});
