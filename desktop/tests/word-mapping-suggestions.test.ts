import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FormTemplateQuestion } from '../src/server/web/form-template-policy';
import type { ReportBinding } from '../src/server/reports/authoring';
import { compareWordFormVersion, suggestWordBindings } from '../src/server/reports/word-mapping-suggestions';

const question = (id: string, tag: string, values?: Partial<FormTemplateQuestion>): FormTemplateQuestion => ({
  id, tag, tipo: 'numero', dimensoes: 'mega_ohms', obrigatorio: true, enunciado: tag, indice: '1', items: [],
  title: null, subtitulo: null, subtipo: null, colaborador_filtro_perfil: null, ...values,
});
const reading = question('question-A', 'Isolação');
const temperature = question('question-B', 'temp', { dimensoes: 'ceusus' });
const sources: ReportBinding[] = [
  { kind: 'project', field: 'tag_equip', key: 'ordem_servico', required: true },
  { kind: 'answer', field: 'resistencia', cellId: 'cell-A', formId: 'form-A', questionId: reading.id, required: true },
  { kind: 'measurements', field: 'leituras', cellId: 'cell-A', formId: 'form-A', required: true, formRows: [
    ['TA', { questionId: temperature.id }, { legacyTag: 'medida', legacyAliases: ['medida_legada'] }],
  ] },
  { kind: 'photo', field: 'imagem', required: false },
];

test('sugere tags inequívocas preservando o vínculo existente, a dispensa e a representação Word', () => {
  const result = suggestWordBindings({
    fields: ['tag_equip', 'ISOLAÇÃO', 'temp', 'medida_legada', 'imagem', 'descartada', 'desconhecida', 'imagem_invalida'],
    mapping: { tag_equip: { field: 'tag_equip' }, descartada: null, imagem_invalida: { field: 'resistencia', as: 'image' } },
  }, sources, new Map([['form-A', [reading, temperature]]]));
  assert.deepEqual(result.vinculos_sugeridos, {
    'ISOLAÇÃO': { field: 'resistencia' }, temp: { field: 'leituras', cell: { row: 0, column: 1 } },
    medida_legada: { field: 'leituras', cell: { row: 0, column: 2 } }, imagem: { field: 'imagem', as: 'image' },
  });
  assert.deepEqual(result.tags.map(tag => tag.status), [
    'vinculado', 'sugerido', 'sugerido', 'sugerido', 'sugerido', 'dispensado', 'sem_vinculo', 'revisar',
  ]);
  const isolation = result.tags[1];
  assert.ok('fonte' in isolation);
  assert.equal(isolation.fonte?.unidade, 'mega_ohms');
});

test('tags iguais em duas fontes ou um campo de tabela inteiro exigem seleção humana', () => {
  const result = suggestWordBindings({ fields: ['temp', 'leituras'], mapping: {} }, [
    ...sources, { kind: 'answer', field: 'temperatura_outra', cellId: 'cell-B', formId: 'form-B',
      questionId: 'question-C', required: true },
  ], new Map([['form-A', [reading, temperature]], ['form-B', [question('question-C', 'TEMP')]]]));
  assert.equal(result.tags[0].status, 'ambiguo');
  assert.equal(result.tags[0].total_candidatos, 2);
  assert.equal(result.tags[1].status, 'sem_vinculo');
  assert.deepEqual(result.vinculos_sugeridos, {});
});

test('revisão de formulário identifica troca de unidade e tags ausentes ou ambíguas', () => {
  const impact = compareWordFormVersion(sources, {
    fields: ['isolamento'], mapping: { isolamento: { field: 'resistencia' } },
  }, 'form-A', [reading, temperature], [
    question('new-A', 'Isolação', { dimensoes: 'mili_ohms' }),
    question('new-B', 'TEMP'), question('new-C', 'temp'),
  ]);
  assert.deepEqual(impact.map(item => item.perguntas.map(question => question.status)), [['revisar'], ['tag_ambigua', 'tag_ausente']]);
  assert.deepEqual(impact[0].tags_word, ['isolamento']);
  const changed = impact[0].perguntas[0];
  assert.ok('alteracoes' in changed);
  assert.deepEqual(changed.alteracoes, ['unidade']);
});
