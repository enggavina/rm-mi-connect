import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { formExamplePath, validateFormWorkbook } from '../src/server/reports/form-template-workbook';
import { reportMcpCommand } from '../src/server/reports/mcp';

const title = 'Inspeção elétrica de teste';
const draftId = '21000000-0000-4000-8000-000000000001';
const example = () => readFile(`public${formExamplePath}`);

test('the downloadable workbook imports its questions, tags, units and choice order', async () => {
  const { content, result } = await validateFormWorkbook(await example(), title, draftId);
  assert.deepEqual(result, { status: 'valido', perguntas: 5, subtitulos: 1, tags: 5 });
  assert.equal(content?.titulo, title);
  assert.equal(content?.questions[1].dimensoes, 'volts');
  assert.equal(content?.questions[2].dimensoes, 'mega_ohms');
  assert.equal(content?.questions[2].tag, 'resistencia_isolamento');
  assert.deepEqual(content?.questions[3].items.map(item => item.descricao), ['Conforme', 'Requer avaliação', 'Não se aplica']);
});

test('validation reports exact rows and recognizes milliohms separately from megaohms', async () => {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(await example()).buffer);
  const sheet = book.getWorksheet('Perguntas')!;
  sheet.getCell('D4').value = 'mΩ';
  const updated = await validateFormWorkbook(Buffer.from(await book.xlsx.writeBuffer()), title, draftId);
  assert.equal(updated.content?.questions[2].dimensoes, 'mili_ohms');
  sheet.getCell('D6').value = 'V';
  sheet.getCell('F7').value = 'TENSAO_APLICADA';
  sheet.getCell('B3').value = { formula: '1+1', result: 2 };
  const { result, content } = await validateFormWorkbook(Buffer.from(await book.xlsx.writeBuffer()), title, draftId);
  assert.equal(content, undefined);
  assert.equal(result.status, 'pendente');
  if (result.status !== 'pendente') return;
  assert.deepEqual(result.pendencias.map(({ linha, coluna }) => [linha, coluna]),
    [[3, 'Pergunta'], [6, 'Unidade'], [7, 'Tag']]);
});

test('MCP refuses import for a user without catalog management and validates without a database write', async () => {
  const signal = new AbortController().signal;
  const session = { access: { profile: { perfil: 'padr_o' }, sso: { capabilities: [], subject: draftId } },
    context: { workshop: { id: draftId } } } as unknown as Parameters<typeof reportMcpCommand>[0];
  const content = (await example()).toString('base64');
  await assert.rejects(reportMcpCommand(session, { action: 'form_import', titulo: title, content }, signal), { status: 403 });
  session.access.profile.perfil = 'administrador';
  session.access.sso.capabilities.push('em.form_templates.manage');
  assert.deepEqual(await reportMcpCommand(session, { action: 'form_validate', titulo: title, content }, signal),
    { status: 'valido', perguntas: 5, subtitulos: 1, tags: 5 });
});
