import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyFormAnswers } from '../src/server/reports/legacy-report-forms';

test('accepted legacy form answers come from the exact linked occurrence and preserve source IDs', () => {
  const project = '7a96cf91-a776-4fb8-97b0-9d8fc9cb376d';
  const question = { id: 'c39746aa-a822-409d-973d-580cc357c7fd', bubbleId: '102x102', tag: '{{resistencia}}',
    type: 'numero', unit: 'mili_ohms', label: 'Resistência', items: {} };
  const model = { form: '101x101', cell: '104x104', questions: [question] };
  const occurrence = '105x105';
  const answer = { _id: '103x103', Registro_Formulario: occurrence, Questao: question.bubbleId,
    Resposta: '0', Tipo: 'Número', 'Dimensões': 'Mili ohms', 'Modified Date': '2026-06-09T16:15:12.508Z' };
  const options = new Map([['tipo_quest_o:Número', 'numero'], ['dimensoes:Mili ohms', 'mili_ohms']]);
  const read = (raw: unknown[], expected = [answer._id]) => legacyFormAnswers(project, model, occurrence, raw, expected, new Set(), options);
  const [result] = read([answer]);
  assert.equal(result.bubbleId, answer._id);
  assert.equal(result.question_id, question.id);
  assert.equal(result.unit, 'mili_ohms');
  assert.equal(result.answer, '0');
  assert.deepEqual(read([{ ...answer, Questao: '122x122', Tag: question.tag }]), []);
  assert.throws(() => read([{ ...answer, Registro_Formulario: '106x106' }]), /ocorrência/);
  assert.throws(() => read([]), /ocorrência/);
  assert.throws(() => read([answer, { ...answer, _id: '106x106' }], [answer._id, '106x106']), /ocorrência/);
});
