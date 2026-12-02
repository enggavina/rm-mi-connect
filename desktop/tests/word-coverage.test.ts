import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordCoverage } from '../src/server/reports/word-coverage';

test('conta tags únicas, aplica a obrigatoriedade da tabela e distingue as fontes de formulário', () => {
  const spec = {
    fields: ['os', 'os', 'tag_a', 'tag_b', 'nota', 'inaplicavel', 'dispensada', 'placa', 'pendente'],
    mapping: { os: { field: 'os' }, tag_a: { field: 'tabela', cell: { row: 0, column: 1 } },
      tag_b: { field: 'tabela', cell: { row: 1, column: 1 } }, nota: { field: 'tabela', cell: { row: 1, column: 2 } },
      inaplicavel: { field: 'condicional' }, dispensada: null, placa: { field: 'placa' } },
  };
  const result = wordCoverage(spec, {
    bindings: [{ kind: 'measurements', field: 'tabela', required: true, cellId: 'celula', formId: 'formulario' }],
    requirements: { os: { requiredCells: undefined }, tabela: { requiredCells: ['0:1', '1:1'] }, placa: { requiredCells: undefined } },
    checks: [{ field: 'tabela', label: 'Tabela', href: '/formularios/1', state: 'blocked', message: 'Sem leitura na segunda linha.' }],
    missingInputs: { tabela: [{ row: 1, column: 1, questionIds: ['pergunta'] }] },
  }, { os: 'OS-1', tag_a: 0, tag_b: '', nota: null, placa: null });
  assert.deepEqual(result, { total: { validados: 2, obrigatorios: 5, percentual: 40 },
    formularios: { validados: 1, obrigatorios: 2, percentual: 50 },
    por_formulario: [{ celula: 'celula', formulario: 'formulario', validados: 1, obrigatorios: 2, percentual: 50 }] });
});

test('mantém a validação da coluna e diferencia zero campos de uma cobertura completa', () => {
  const spec = { fields: ['leitura'], mapping: { leitura: { field: 'tabela', column: 1 } } };
  const result = wordCoverage(spec, {
    bindings: [], requirements: { tabela: { requiredCells: ['0:1', '0:2'] } },
    checks: [{ field: 'tabela', label: 'Tabela', href: '/formularios/1', state: 'blocked', message: 'Outra coluna pendente.' }],
    missingInputs: { tabela: [{ row: 0, column: 2 }] },
  }, { leitura: [['0']] });
  assert.deepEqual(result.total, { obrigatorios: 1, validados: 1, percentual: 100 });
  assert.equal(result.formularios.percentual, null);
});
