import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportDefinitionSchema } from '../src/server/reports/definition';
import { prepareReport, renderReportPdf } from '../src/server/reports/pdf';
import { starterReport } from '../src/server/reports/starter-templates';

test('peritagem recolhe o parecer quando a condição não se aplica', () => {
  const definition = starterReport('peritagem');
  const rejected = prepareReport(definition, { resultado: 'Reprovado', parecer: 'Repetir medição' });
  const approved = prepareReport(definition, { resultado: 'Aprovado', parecer: 'Repetir medição' });
  const blocks = approved.template.schemas[0];
  assert.equal(rejected.inputs[0].parecer, 'Repetir medição');
  assert.equal(blocks.some(block => block.name === 'parecer' || block.name === 'rotulo_parecer'), false);
  assert.equal(blocks.find(block => block.name === 'encerramento')?.position.y, 215);
  assert.equal(definition.layout.schemas[0].find(block => block.name === 'encerramento')?.position.y, 234);
});

test('a tabela admite marcação de foto pendente e recusa URLs externas', () => {
  const definition = starterReport('fotos');
  const gallery = definition.layout.schemas[0].find(block => block.name === 'fotos');
  assert.ok(gallery);
  gallery.content = JSON.stringify([['Imagem de outra origem', 'https://example.test/foto.jpg']]);
  assert.equal(reportDefinitionSchema.safeParse(definition).success, false);
  gallery.content = JSON.stringify([['Imagem ainda pendente', '']]);
  assert.ok(reportDefinitionSchema.safeParse(definition).success);
});

test('pdfme gera PDF a partir dos três layouts iniciais', async () => {
  for (const kind of ['peritagem', 'fotos', 'comparativo'] as const) {
    const bytes = await renderReportPdf(starterReport(kind));
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString(), '%PDF-');
  }
});
