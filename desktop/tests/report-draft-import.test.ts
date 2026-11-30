import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportCatalogCommandSchema, reportDraftImportSchema } from '../src/server/reports/authoring';
import { starterReport } from '../src/server/reports/starter-templates';

const imported = {
  formatVersion: 1,
  id: '274048cb-c7d7-5eb1-acb5-4e39a2dbc55e',
  workshop: 'BMA',
  title: '  Anexo fotográfico   ',
  category: 'fotos',
  draft: {
    definition: starterReport('fotos'),
    bindings: [{ kind: 'gallery', field: 'fotos', required: true, selectedOnly: true }],
  },
};

test('o arquivo de importação preserva o identificador, a oficina e o filtro de fotos', () => {
  const file = reportDraftImportSchema.parse(imported);
  const command = reportCatalogCommandSchema.parse({ operation: 'import', ...file });
  assert.equal(command.operation, 'import');
  assert.equal(command.id, imported.id);
  assert.equal(command.workshop, 'BMA');
  assert.equal(command.title, 'Anexo fotográfico');
  assert.deepEqual(command.draft.bindings, imported.draft.bindings);
});

test('o importador recusa versão desconhecida, fontes inválidas e dados de emissão no arquivo', () => {
  const badFiles = [
    { ...imported, formatVersion: 2 },
    { ...imported, workshop: 'bma' },
    { ...imported, id: 'sem-identificador-estavel' },
    { ...imported, assignment: { typeId: imported.id } },
    { ...imported, values: { foto: 'origem indevida' } },
    { ...imported, draft: { ...imported.draft, bindings: [{ ...imported.draft.bindings[0], field: 'campo-inexistente' }] } },
  ];
  for (const file of badFiles) {
    assert.equal(reportDraftImportSchema.safeParse(file).success, false);
    assert.equal(reportCatalogCommandSchema.safeParse({ operation: 'import', ...file }).success, false);
  }
});
