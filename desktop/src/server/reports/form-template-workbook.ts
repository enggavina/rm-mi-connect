import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { z } from 'zod';
import { choiceTypes, dimensionTypes, templateWarnings } from '@/components/web/form-template-model';
import { formTemplateContentSchema, questionDimensions, questionTypes, type FormTemplateQuestion } from '@/server/web/form-template-policy';
import { ReportCatalogError } from './catalog';
import { stableReportId } from './legacy-report-gallery';

export const formExamplePath = '/modelos/modelo-importacao-formulario.xlsx';
export const maxFormWorkbook = 1024 * 1024;
export const formWorkbookFields = { titulo: z.string().trim().min(1).max(200),
  content: z.string().min(4).max(Math.ceil(maxFormWorkbook / 3) * 4) };
const headers = ['Ordem', 'Pergunta', 'Tipo de entrada', 'Unidade', 'Obrigatória', 'Tag', 'Opções'];
const label = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const typeByLabel = new Map<string, FormTemplateQuestion['tipo']>([
  ...questionTypes.map(code => [code, code] as const),
  ['texto curto', 'texto_curto'], ['texto longo', 'texto_longo'], ['escolha unica', 'escolha__nica'],
  ['caixas de selecao', 'caixas_de_sele__o'], ['lista suspensa', 'lista_suspensa'], ['lista multipla', 'lista_multi_sele__o'],
  ['foto antes e depois', 'foto_antes_depois'], ['subtitulo', 'subt_tulo'],
]);
const unitByLabel = new Map<string, NonNullable<FormTemplateQuestion['dimensoes']>>([
  ...questionDimensions.map(code => [code, code] as const), ['Ω', '_hmico'], ['MΩ', 'mega_ohms'], ['mΩ', 'mili_ohms'], ['kΩ', 'kilo_ohms'],
  ['V', 'volts'], ['A', 'amperes'], ['mA', 'mili_amperes'], ['kW', 'kilowatts'], ['W', 'watts'], ['Hz', 'hertz'],
  ['°C', 'ceusus'], ['rpm', 'rota__es_por_minuto'], ['%', 'porcentagem'], ['mm', 'mil_metro'], ['cm', 'cent_metro'],
  ['dm', 'dec_metro'], ['m', 'metro'], ['µm', 'micr_metros'], ['μm', 'micr_metros'], ['mm/s', 'milimetros_por_segundo'], ['cm³', 'centimetros_c_bicos'],
]);
type Issue = { linha: number | null; coluna: string; motivo: string };

async function readQuestions(bytes: Buffer) {
  try {
    if (bytes.length > maxFormWorkbook || bytes.subarray(0, 4).toString('hex') !== '504b0304') throw new Error();
    const archive = await JSZip.loadAsync(bytes);
    const entries = Object.values(archive.files).filter(entry => !entry.dir);
    if (entries.length > 256 || !archive.file('xl/workbook.xml') || entries.some(entry => /^xl\/(?:vbaProject|externalLinks\/|embeddings\/)/i.test(entry.name))) throw new Error();
    let expandedSize = 0;
    for (const entry of entries) {
      await new Promise<void>((resolve, reject) => {
        const stream = entry.nodeStream();
        stream.on('data', (chunk: Buffer) => {
          expandedSize += chunk.length;
          if (expandedSize > 8 * 1024 * 1024) {
            stream.pause();
            reject(new Error('Workbook expansion exceeds limit'));
          }
        }).on('error', reject).on('end', resolve);
      });
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
    const sheet = workbook.getWorksheet('Perguntas');
    if (!sheet) throw new ReportCatalogError(400, 'Inclua a aba Perguntas do arquivo de exemplo.');
    return sheet;
  } catch (error) {
    if (error instanceof ReportCatalogError) throw error;
    throw new ReportCatalogError(400, 'Use um XLSX válido de até 1 MiB, com até 8 MiB descompactados.');
  }
}

function issuesResult(issues: Issue[]) {
  return { status: 'pendente' as const, total_pendencias: issues.length, pendencias: issues.slice(0, 100) };
}

export async function validateFormWorkbook(bytes: Buffer, titulo: string, draftId: string) {
  const sheet = await readQuestions(bytes);
  const issues: Issue[] = [];
  const issue = (linha: number | null, coluna: string, motivo: string) => issues.push({ linha, coluna, motivo });
  const header = sheet.getRow(1);
  if (header.cellCount !== headers.length || headers.some((field, index) => header.getCell(index + 1).value !== field)) {
    issue(1, 'Cabeçalho', 'Copie os nomes e a ordem das colunas do arquivo de exemplo.');
    return { result: issuesResult(issues) };
  }
  if (sheet.actualRowCount > 1001) {
    issue(null, 'Perguntas', 'O EM aceita até 1.000 questões por formulário.');
    return { result: issuesResult(issues) };
  }
  const questions: FormTemplateQuestion[] = [], orders = new Set<number>(), tags = new Set<string>();
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const before = issues.length;
    const values = headers.map((field, index) => {
      const value = row.getCell(index + 1).value;
      if (value == null) return '';
      if (typeof value === 'string' || (index === 0 && typeof value === 'number')) return String(value).trim();
      issue(line, field, 'Use um valor simples na célula.');
      return null;
    });
    row.eachCell((_, index) => {
      if (index > headers.length) issue(line, 'Colunas extras', 'Mantenha os dados nas colunas do exemplo.');
    });
    if (!values.some(Boolean)) return;
    const [order, enunciado, input, unit, required, tag, optionText] = values;
    const position = Number(order);
    if (order !== null) {
      if (!/^\d+$/.test(order) || !Number.isSafeInteger(position) || position < 1 || position > 1_000_000_000) {
        issue(line, 'Ordem', 'Informe um inteiro positivo de até 1.000.000.000.');
      } else if (orders.has(position)) issue(line, 'Ordem', 'Esta posição já foi usada.');
      else orders.add(position);
    }
    if (enunciado === '') issue(line, 'Pergunta', 'Informe o enunciado.');
    const tipo = input !== null ? typeByLabel.get(label(input)) : undefined;
    if (input !== null && !tipo) issue(line, 'Tipo de entrada', 'Informe um tipo de pergunta do EM.');
    const dimensoes = unit ? unitByLabel.get(unit.normalize('NFC')) : null;
    if (unit && !dimensoes) issue(line, 'Unidade', 'Use uma unidade do EM e confira maiúsculas e minúsculas.');
    else if (unit && tipo && !dimensionTypes.has(tipo)) issue(line, 'Unidade', 'Este tipo de pergunta não aceita unidade.');
    const mandatory = label(required ?? '');
    if (!['', 'sim', 'nao'].includes(mandatory) || (tipo === 'subt_tulo' && mandatory === 'sim')) {
      issue(line, 'Obrigatória', tipo === 'subt_tulo' ? 'Use Não para subtítulos.' : 'Use Sim ou Não.');
    }
    if (tag) {
      const key = tag.normalize('NFC').toLowerCase();
      if (tags.has(key)) issue(line, 'Tag', 'Esta tag já foi usada.');
      tags.add(key);
    }
    const options = (optionText ?? '').split(/\r?\n/).map(option => option.trim()).filter(Boolean);
    if (tipo && optionText !== null && choiceTypes.has(tipo) !== (options.length > 0)) {
      issue(line, 'Opções', choiceTypes.has(tipo) ? 'Informe ao menos uma opção, uma por linha na célula.' : 'Este tipo de pergunta não usa opções.');
    }
    if (!tipo || !enunciado || issues.length !== before) return;
    const id = stableReportId([draftId, 'question', String(position)]);
    questions.push({ id, indice: String(position), enunciado, title: null, subtitulo: null, tag: tag || null, tipo, subtipo: null,
      dimensoes: dimensoes ?? null, obrigatorio: mandatory === 'sim', colaborador_filtro_perfil: null,
      items: options.map((descricao, index) => ({ id: stableReportId([id, 'option', String(index)]), indice: String(index + 1), descricao, description: null })) });
  });
  if (issues.length) return { result: issuesResult(issues) };
  const content = formTemplateContentSchema.safeParse({ titulo, descricao: null, title: null, description: null, tipo: null, questions });
  if (!content.success) return { result: issuesResult(content.error.issues.map(error => ({ linha: null, coluna: 'Formulário', motivo: error.message }))) };
  for (const warning of templateWarnings(content.data)) issue(null, 'Formulário', warning);
  if (issues.length) return { result: issuesResult(issues) };
  return { content: content.data, result: { status: 'valido' as const, perguntas: questions.filter(question => question.tipo !== 'subt_tulo').length,
    subtitulos: questions.filter(question => question.tipo === 'subt_tulo').length, tags: tags.size } };
}
