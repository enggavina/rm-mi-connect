import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { questionDimensions } from '../web/form-template-policy';
import { isReportAnswerType, reportAuthoringSchema, reportCategorySchema, reportFormCalculations, reportLegacyAnswerTag, reportProjectFields,
  type ReportBinding, type ReportCalculatedTableCell, type ReportFormTableCell } from './authoring';
import { prepareReport } from './pdf';
import type { ReportValue } from './definition';

const uuid = z.string().uuid();
const nullableText = z.string().nullable();
const reading = z.union([z.string(), z.number(), z.boolean()]).nullable();
const project = z.object({
  id: uuid, updated_at: z.string(), numero: reading, equipmentUpdatedAt: nullableText, clientUpdatedAt: nullableText,
  fields: z.record(z.string(), reading),
});
export const projectReportModel = z.object({ id: uuid, title: z.string(), category: reportCategorySchema, version: z.number().int().positive() });
const submission = z.object({ id: uuid, status: nullableText, updated_at: z.string(), reviewed_at: nullableText.optional(),
  reviewer: z.object({ id: uuid, name: z.string(), updated_at: z.string() }).optional(),
  bubbleId: z.string().regex(/^\d+x\d+$/).max(64).optional() });
const legacyFormReference = z.object({ form: z.string(), cell: z.string(), questions: z.array(z.object({ id: uuid,
  bubbleId: nullableText, tag: nullableText, type: nullableText, unit: nullableText, label: nullableText,
  items: z.record(z.string(), z.string()),
})) });
const record = z.object({
  cell_id: uuid, form_id: uuid, cell_name: nullableText, form_name: nullableText,
  latest: submission.nullable(), approved: submission.nullable(), submitted: submission.nullable().optional(),
  legacy: legacyFormReference.nullish(),
  questions: z.array(z.object({ id: uuid, label: nullableText })),
  answers: z.array(z.object({
    id: uuid, question_id: uuid.nullable(), legacy_tag: reportLegacyAnswerTag.optional(),
    label: nullableText, type: nullableText, answer: nullableText, items: z.array(z.string()),
    date: nullableText, end_date: nullableText, time: nullableText, unit: nullableText, updated_at: z.string(),
    bubbleId: z.string().regex(/^\d+x\d+$/).max(64).optional(),
  }).refine(answer => (answer.question_id === null) === (answer.legacy_tag !== undefined))),
});
const photo = z.object({
  id: uuid, projeto_id: uuid, celula_id: uuid.nullable(), titulo: nullableText, legenda: nullableText,
  descricao: nullableText, etapa: nullableText, tipo_recebimento: nullableText, identificador_foto_key: nullableText,
  numero: z.number().nullable(), selecao_relatorio: z.boolean().nullable(), updated_at: z.string(), cell_name: nullableText,
  gallery_page: z.number().int().positive().nullish(),
});
const sourceTimestamp = z.string().datetime({ offset: true });
export const reportStageReferenceSchema = z.object({
  kind: z.literal('stageApproval'), id: uuid, cellId: uuid, destinationCellId: uuid,
  allocationId: uuid, approverId: uuid, approvedAt: sourceTimestamp, updatedAt: sourceTimestamp,
});
const stageApproval = z.object({
  reference: reportStageReferenceSchema, origin: z.string(), destination: z.string(),
});
export const projectReportListSchema = z.object({ project, models: z.array(projectReportModel) });
export const projectReportSourcesSchema = z.object({
  project, model: projectReportModel, blueprint: reportAuthoringSchema, records: z.array(record), photos: z.array(photo),
  stageApprovals: z.array(stageApproval).optional(),
});

export type ProjectReportSources = z.infer<typeof projectReportSourcesSchema>;
type Sources = ProjectReportSources;
type FormRecord = z.infer<typeof record>;
type Answer = FormRecord['answers'][number];
type Photo = z.infer<typeof photo>;
type PhotoBinding = Extract<ReportBinding, { kind: 'photo' | 'gallery' | 'comparison' }>;
export type ReportPhotoRequest = { id: string; updated_at: string };
export type ReportPhotoContent = { image: string; sha256: string; renderedSha256?: string; bubbleId?: string };
export const maxReportPhotos = 100;
export const maxReportSourceBytes = 16 * 1024 * 1024;
const valueLength = 8000;
export class ReportSourceLimitError extends Error {}

const measurementSymbols = new Map<string, string>(Object.entries({
  _hmico: 'Ω',
  ceusus: '°C',
  mili_ohms: 'mΩ',
  mega_ohms: 'MΩ',
  volts: 'V',
  kilowatts: 'kW',
  amperes: 'A',
  rota__es_por_minuto: 'RPM',
  hertz: 'Hz',
  porcentagem: '%',
  kilo_ohms: 'kΩ',
  watts: 'W',
  cent_metro: 'cm',
  dec_metro: 'dm',
  metro: 'm',
  mil_metro: 'mm',
  mili_amperes: 'mA',
  centimetros_c_bicos: 'cm³',
  micr_metros: 'μm',
  milimetros_por_segundo: 'mm/s',
} satisfies Record<(typeof questionDimensions)[number], string>));

function humanize(label: string) {
  return label.replace(/_/g, ' ').replace(/^./u, character => character.toLocaleUpperCase('pt-BR'));
}

function key(value: string | null | undefined) {
  return (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR')
    .replace(/[^a-z\d]+/gu, ' ').trim();
}

function photoTitle(item: Photo) {
  return item.titulo?.trim() || item.identificador_foto_key?.trim() || '';
}

function photoCaption(item: Photo) {
  return [photoTitle(item) || 'Foto do projeto', item.cell_name, item.legenda, item.descricao]
    .filter(Boolean).join('\n').slice(0, valueLength);
}

function matchesStage(item: Photo, stage: string) {
  return [item.etapa, item.tipo_recebimento, item.cell_name].some(value => key(value) === key(stage));
}

function galleryPhotos(sources: Sources, binding: PhotoBinding) {
  const photos = sources.photos.filter(item => item.projeto_id === sources.project.id
    && (!binding.cellId || item.celula_id === binding.cellId)
    && (!binding.title || key(photoTitle(item)) === key(binding.title))
    && (binding.kind !== 'gallery' || !binding.selectedOnly || item.selecao_relatorio === true)
    && (binding.kind === 'comparison'
      ? matchesStage(item, binding.beforeStage) !== matchesStage(item, binding.afterStage)
      : !binding.stage || matchesStage(item, binding.stage)));
  if (binding.kind !== 'photo') return photos;
  const primary = photos.find(item => item.selecao_relatorio) ?? photos[0];
  return primary ? [primary] : [];
}

export function collectReportPhotos(sources: Sources): ReportPhotoRequest[] {
  const unique = new Map<string, ReportPhotoRequest>();
  for (const binding of sources.blueprint.bindings) {
    if (binding.kind !== 'photo' && binding.kind !== 'gallery' && binding.kind !== 'comparison') continue;
    for (const { id, updated_at } of galleryPhotos(sources, binding)) unique.set(id, { id, updated_at });
  }
  return [...unique.values()].sort((a, b) => a.id.localeCompare(b.id));
}

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' });
const timeFormatter = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

function formattedDate(value: string, formatter: Intl.DateTimeFormat) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? formatter.format(date) : value;
}

function answerValue(answer: Answer): string | number | null {
  if (!isReportAnswerType(answer.type)) return null;
  if (answer.type === 'data' && answer.date) {
    const dates = [answer.date, ...(answer.end_date ? [answer.end_date] : [])];
    return dates.map(value => formattedDate(value, dateFormatter)).join(' a ');
  }
  if (answer.type === 'hora' && answer.time) return formattedDate(answer.time, timeFormatter);
  const submitted = answer.items.map(item => item.trim()).filter(Boolean);
  const value = (submitted.length ? submitted.join(', ') : answer.answer?.trim()) || '';
  if (answer.type === 'numero' && /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) {
    const numeric = Number(value.replace(',', '.'));
    if (Number.isFinite(numeric)) return numeric;
  }
  return value.slice(0, valueLength) || null;
}

type SourceRef =
  | { kind: 'project'; key: string; updatedAt: string; equipmentUpdatedAt: string | null; clientUpdatedAt: string | null }
  | { kind: 'form'; id: string; formId: string; cellId: string; updatedAt: string; reviewedAt: string | null;
      bubbleId?: string;
      reviewer?: { id: string; updatedAt: string };
      answers: { id: string; questionId: string | null; updatedAt: string; legacyTag?: string; bubbleId?: string }[] }
  | { kind: 'photo'; id: string; updatedAt: string; sha256: string; renderedSha256?: string; bubbleId?: string }
  | z.infer<typeof reportStageReferenceSchema>;

export type ReportCheck = {
  field: string; label: string; state: 'ready' | 'warning' | 'blocked'; message: string; href: string;
};
type MissingInput = {
  row?: number; column?: number; questionIds?: string[]; legacyTags?: string[];
  calculation?: ReportCalculatedTableCell['calculation'];
};
type ResolvedBinding = {
  field: string; label: string; value: ReportValue; notice?: string; warning?: string; href: string; required: boolean; references: SourceRef[];
  missingInputs?: MissingInput[];
  requiredCells?: string[];
};

function measurementUnit(answer: Answer) {
  const unit = (answer.unit ?? '').trim().slice(0, valueLength);
  return measurementSymbols.get(unit) ?? unit;
}

function decimalInUnit(answer: Answer | undefined, unit: string) {
  if (!answer || answer.unit !== unit || !['numero', 'texto_curto'].includes(answer.type ?? '')) return null;
  const value = answerValue(answer);
  const parsed = /^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/u.exec(String(value));
  if (!parsed || (parsed[2] && parsed[2].normalize('NFC') !== measurementUnit(answer))) return null;
  const number = Number(parsed[1].replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

function isNotApplicable(value: string | number | null) {
  return typeof value === 'string' && /^(?:n\s*[/.-]?\s*a\.?(?:\s*-\s*n[aã]o se aplica)?|n[aã]o se aplica)$/iu.test(value);
}

function isDimensionlessRatio(value: string | number, unit: string | null) {
  if (isNotApplicable(value)) return true;
  const text = String(value);
  const match = /^(\d+(?:[.,]\d+)?|[.,]\d+)\s*(x|×|:\s*1)?$/iu.exec(text);
  if (!match || (!match[2] && unit?.trim())) return false;
  const ratio = Number(match[1].replace(',', '.'));
  return Number.isFinite(ratio) && ratio > 0;
}

function formatCalculation(value: number, digits: number, unit?: string) {
  if (!Number.isFinite(value) || value >= 1e21) return null;
  const scale = 10 ** digits;
  const scaled = value * scale;
  const lower = Math.floor(scaled);
  // Python's fixed-point format rounds an exact binary tie to the even digit.
  const roundDown = scaled - lower === 0.5 && lower % 2 === 0 && Number.isInteger(value * 2 ** (digits + 1));
  const result = (roundDown ? lower / scale : value).toFixed(digits);
  return unit ? `${result} ${unit}` : result;
}

function correctedInsulation(temperature: number, reading: number) {
  const value = reading * 2 ** ((temperature - 40) / 10);
  const digits = Math.max(0, 4 - String(Math.trunc(value)).length);
  return formatCalculation(value, digits);
}

function calculateTableValue(cell: ReportCalculatedTableCell, inputs: (Answer | undefined)[]) {
  const { inputs: expected } = reportFormCalculations[cell.calculation];
  // An optional measurement can be explicitly inapplicable. A partial group
  // remains unresolved unless each of its readings was recorded as N/A.
  const inapplicable = inputs.slice(1).map((answer, index) => answer?.unit === expected[index + 1].unit
    && ['numero', 'texto_curto'].includes(answer.type ?? '') && isNotApplicable(answerValue(answer)));
  if (cell.required === false && inapplicable.every(Boolean)) return 'N/A';
  const values = expected.map(({ unit }, index) => decimalInUnit(inputs[index], unit));
  if (cell.calculation === 'insulationTimeRatio') {
    const [temperature, first, second] = values;
    if (temperature === null) return null;
    if (cell.required === false && ((inapplicable[0] && second !== null && second >= 0)
      || (inapplicable[1] && first !== null && first >= 0))) return 'N/A';
    if (first === null || second === null || first <= 0 || second <= 0) return null;

    // The legacy generator rounds the corrected readings before dividing them.
    const base = Number(correctedInsulation(temperature, first));
    const compared = Number(correctedInsulation(temperature, second));
    return base > 0 && compared > 0 ? formatCalculation(compared / base, 2) : null;
  }
  if (values.some(value => value === null)) return null;
  const [temperature, ...readings] = values as number[];
  if (readings.some(reading => reading < 0)) return null;

  if (cell.calculation === 'insulationAt40C') {
    const corrected = correctedInsulation(temperature, readings[0]);
    return corrected === null ? null : `${corrected} MΩ`;
  }
  if (temperature <= -234.5) return null;
  const corrected = readings.map(reading => reading * (234.5 + 25) / (234.5 + temperature));
  if (cell.calculation === 'copperAt25C') return formatCalculation(corrected[0], 1, 'mΩ');
  const minimum = Math.min(...corrected);
  return minimum > 0 ? formatCalculation(100 * (Math.max(...corrected) / minimum - 1), 2, '%') : null;
}

function resolveFormTable(rows: ReportFormTableCell[][], byQuestion: ReadonlyMap<string, Answer>,
  historical: ReadonlyMap<string, Answer | null>, includeUnit: boolean) {
  const answers: Answer[] = [];
  const calculationInputs = new Set<string>();
  const notApplicable = new Map<string, boolean>();
  for (const cell of rows.flat()) {
    if (typeof cell !== 'object' || !('legacyTag' in cell)) continue;
    const source = historicalTableAnswer(cell, historical);
    notApplicable.set(cell.legacyTag, notApplicable.get(cell.legacyTag) !== false && source != null && isNotApplicable(answerValue(source)));
  }
  const missing: MissingInput[] = [];
  const requiredCells: string[] = [];
  const values = rows.map((row, rowIndex) => row.map((cell, column) => {
    if (typeof cell === 'string') return cell;
    const requiredHere = cell.required !== false && !('legacyTag' in cell
      && cell.optionalWhenAllNotApplicable?.every(tag => notApplicable.get(tag) === true));
    if (requiredHere) requiredCells.push(`${rowIndex}:${column}`);
    if ('calculation' in cell) {
      const inputs = cell.questionIds.map(id => byQuestion.get(id));
      for (const answer of inputs) {
        if (!answer || calculationInputs.has(answer.id)) continue;
        calculationInputs.add(answer.id);
        answers.push(answer);
      }
      const value = calculateTableValue(cell, inputs);
      if (value === null && requiredHere) missing.push({ row: rowIndex, column, calculation: cell.calculation, questionIds: cell.questionIds });
      return value ?? '';
    }
    const item = 'legacyTag' in cell ? historicalTableAnswer(cell, historical) : byQuestion.get(cell.questionId);
    const value = item ? answerValue(item) : null;
    if (!item || value === null) {
      if (requiredHere) missing.push({ row: rowIndex, column,
        ...('legacyTag' in cell ? { legacyTags: [cell.legacyTag, ...(cell.legacyAliases ?? [])] } : { questionIds: [cell.questionId] }) });
      return '';
    }
    answers.push(item);
    return includeUnit ? [String(value), measurementUnit(item)].filter(Boolean).join(' ').slice(0, valueLength) : String(value);
  }));
  return { values, answers, missing, requiredCells };
}

function historicalTableAnswer(cell: Extract<ReportFormTableCell, { legacyTag: string }>, historical: ReadonlyMap<string, Answer | null>) {
  if (!cell.legacyAliases) return historical.get(cell.legacyTag);
  const sources = [cell.legacyTag, ...cell.legacyAliases].map(tag => historical.get(tag));
  if (sources.includes(null)) return null;
  const populated = sources.filter((item): item is Answer => !!item && answerValue(item) !== null);
  const [first] = populated;
  return first && populated.every(item => answerValue(item) === answerValue(first) && measurementUnit(item) === measurementUnit(first))
    ? first : null;
}

function readFormBinding(sources: Sources, binding: Extract<ReportBinding, { kind: 'answer' | 'measurements' }>): ResolvedBinding {
  const form = sources.records.find(item => item.cell_id === binding.cellId && item.form_id === binding.formId);
  const questionIds = binding.kind === 'measurements' ? binding.questionIds : undefined;
  const checklistRows = binding.kind === 'measurements' ? binding.checklistRows : undefined;
  const formRows = binding.kind === 'measurements' ? binding.formRows : undefined;
  const answer = binding.kind === 'answer' ? form?.answers.find(item => item.question_id === binding.questionId) : undefined;
  const question = binding.kind === 'answer' ? form?.questions.find(item => item.id === binding.questionId) : undefined;
  const reviewerField = binding.kind === 'answer' && binding.formField === 'reviewer';
  const tableRows = formRows ?? checklistRows?.map(row => [
    row.label, { questionId: row.answerQuestionId }, { questionId: row.noteQuestionId, required: false },
  ]);
  const submitted = form?.submitted !== undefined;
  const occurrence = submitted ? form.submitted : form?.approved;
  const sourceLabel = submitted ? 'envio selecionado' : 'registro aprovado';
  const label = [form?.cell_name, form?.form_name, reviewerField ? 'Revisor do envio'
    : questionIds || checklistRows || formRows ? humanize(binding.field) : question?.label || answer?.label]
    .filter(Boolean).join(' · ') || humanize(binding.field);
  const openRecord = occurrence?.id || form?.latest?.id;
  const destination = openRecord && !occurrence?.bubbleId ? `/formularios/${openRecord}${answer ? `?resposta=${answer.id}#resposta-${answer.id}` : ''}`
    : `/projetos/${sources.project.id}?tab=formularios`;
  const base = { field: binding.field, label, href: destination, required: binding.required, references: [] };
  if (!form || !occurrence) {
    return { ...base, value: binding.kind === 'answer' ? null : [],
      requiredCells: tableRows && resolveFormTable(tableRows, new Map(), new Map(), false).requiredCells,
      notice: !submitted && form?.latest ? 'Formulário enviado e sem registro aprovado nesta versão.'
        : 'Nenhuma ocorrência preenchida nesta versão do formulário.' };
  }
  const warning = !submitted && form.latest && form.latest.id !== occurrence.id ? 'Existe um envio mais recente. A prévia usa o último registro aprovado.' : undefined;
  const reference = (answers: Answer[]): Extract<SourceRef, { kind: 'form' }> => ({
    kind: 'form', id: occurrence.id, formId: form.form_id, cellId: form.cell_id, updatedAt: occurrence.updated_at,
    reviewedAt: occurrence.reviewed_at ?? null,
    ...(occurrence.bubbleId ? { bubbleId: occurrence.bubbleId } : {}),
    answers: answers.map(item => ({ id: item.id, questionId: item.question_id, updatedAt: item.updated_at,
      ...(item.legacy_tag ? { legacyTag: item.legacy_tag } : {}), ...(item.bubbleId ? { bubbleId: item.bubbleId } : {}) })),
  });
  if (reviewerField) {
    const reviewer = occurrence.reviewer;
    return { ...base, warning, value: reviewer?.name.trim().slice(0,valueLength) || null,
      references: reviewer ? [{ ...reference([]), reviewer: { id: reviewer.id, updatedAt: reviewer.updated_at } }] : [],
      notice: reviewer ? undefined : 'O envio selecionado não tem um revisor registrado.' };
  }
  if (binding.kind === 'answer' && binding.valueFormat === 'ratio' && answer) {
    const value = answerValue(answer);
    if (value !== null && !isDimensionlessRatio(value, answer.unit)) {
      return { ...base, warning, value: null, required: true, references: [reference([answer])],
        notice: `A resposta não identifica uma relação sem unidade. Confira o ${sourceLabel} com a placa do equipamento.` };
    }
  }
  const byQuestion = new Map<string, Answer>();
  const historical = new Map<string, Answer | null>();
  if (questionIds || checklistRows || formRows) {
    for (const item of form.answers) {
      if (item.question_id && !byQuestion.has(item.question_id)) byQuestion.set(item.question_id, item);
      if (item.legacy_tag) historical.set(item.legacy_tag, historical.has(item.legacy_tag) ? null : item);
    }
  }
  if (tableRows) {
    const grid = resolveFormTable(tableRows, byQuestion, historical, Boolean(checklistRows));
    const subject = checklistRows ? 'itens do checklist' : 'campos obrigatórios da tabela';
    return { ...base, warning, value: grid.values, references: [reference(grid.answers)],
      missingInputs: grid.missing, requiredCells: grid.requiredCells,
      notice: grid.missing.length ? `${grid.missing.length} de ${grid.requiredCells.length} ${subject} sem resposta no ${sourceLabel}.` : undefined };
  }
  const entries = questionIds
    ? questionIds.flatMap(id => { const item = byQuestion.get(id); return item ? [item] : []; })
    : answer ? [answer] : binding.kind === 'measurements' ? form.answers.filter(item => item.question_id !== null) : [];
  const resolved = entries.flatMap(item => {
    const value = answerValue(item);
    return value === null ? [] : [{ item, value }];
  });
  const value = binding.kind === 'answer' ? resolved[0]?.value ?? null : resolved.map(({ item, value: reading }) =>
    [(item.label || 'Resposta do formulário').slice(0, valueLength), String(reading), measurementUnit(item)]);
  const answered = new Set(resolved.map(({ item }) => item.question_id));
  const missing = questionIds?.filter(id => !answered.has(id)) ?? [];
  return { ...base, value, warning, references: [reference(resolved.map(({ item }) => item))],
    missingInputs: missing.map(id => ({ questionIds: [id] })),
    notice: missing.length ? `Faltam respostas para ${missing.length} de ${questionIds?.length} perguntas selecionadas no ${sourceLabel}.`
      : resolved.length ? undefined : `Resposta ausente no ${sourceLabel}.` };
}

function readStageApproval(sources: Sources, binding: Extract<ReportBinding, { kind: 'stageApproval' }>): ResolvedBinding {
  const selected = sources.stageApprovals?.find(item => item.reference.cellId === binding.cellId
    && item.reference.destinationCellId === binding.destinationCellId);
  const base = { field: binding.field, label: humanize(binding.field), required: binding.required, href: '/aprovacoes' };
  if (!selected) return { ...base, value: null, references: [], notice: 'A transição selecionada aguarda uma aprovação válida nesta OS.' };
  const approved = formattedDate(selected.reference.approvedAt, dateFormatter);
  return { ...base, href: `/aprovacoes/${selected.reference.id}`,
    value: `${selected.origin} - ${selected.destination} · Aprovado em ${approved}`,
    references: [selected.reference] };
}

function readPhotoBinding(sources: Sources, binding: PhotoBinding, assets: ReadonlyMap<string, ReportPhotoContent>): ResolvedBinding {
  const candidates = galleryPhotos(sources, binding);
  const photos = candidates.filter(item => assets.has(item.id));
  const linked = candidates.find(item => item.gallery_page);
  const base = { field: binding.field, required: binding.required,
    label: [humanize(binding.field), binding.title, binding.kind === 'comparison' ? `${binding.beforeStage} e ${binding.afterStage}` : binding.stage]
      .filter(Boolean).join(' · '),
    href: `/projetos/${sources.project.id}?tab=fotos${linked ? `&page=${linked.gallery_page}#foto-${linked.id}` : ''}`,
  };
  const reference = (item: Photo): SourceRef => {
    const asset = assets.get(item.id)!;
    return { kind: 'photo', id: item.id, updatedAt: item.updated_at, sha256: asset.sha256,
      ...(asset.renderedSha256 ? { renderedSha256: asset.renderedSha256 } : {}), ...(asset.bubbleId ? { bubbleId: asset.bubbleId } : {}) };
  };
  const image = (item?: Photo) => item ? assets.get(item.id)?.image ?? '' : '';
  const caption = (item: Photo | undefined) => item ? photoCaption(item) : 'Foto pendente';
  if (binding.kind === 'photo') {
    const item = photos.find(candidate => candidate.selecao_relatorio) ?? photos[0];
    return { ...base, value: image(item), references: item ? [reference(item)] : [],
      notice: item ? undefined : candidates.length ? 'A foto vinculada está indisponível ou excede os limites de formato ou tamanho.' : 'Nenhuma foto encontrada para este vínculo.' };
  }
  if (binding.kind === 'gallery') {
    return { ...base, value: photos.map(item => [photoCaption(item), image(item)]), references: photos.map(reference),
      notice: !candidates.length ? binding.selectedOnly ? 'Marque na galeria as fotos que devem entrar neste relatório.'
        : 'Nenhuma foto encontrada para este vínculo.'
        : photos.length !== candidates.length ? 'Há fotos indisponíveis ou em formato ilegível nesta seleção.' : undefined };
  }
  const titles = new Map<string, { before: Photo[]; after: Photo[] }>();
  for (const item of candidates) {
    const title = key(photoTitle(item)) || item.id;
    const pair = titles.get(title) ?? { before: [], after: [] };
    (matchesStage(item, binding.beforeStage) ? pair.before : pair.after).push(item);
    titles.set(title, pair);
  }
  const rows: string[][] = [];
  const included = new Set<string>();
  let incomplete = !titles.size;
  let ambiguous = false;
  let repeatedImage = false;
  for (const { before, after } of titles.values()) {
    if (before.length > 1 || after.length > 1) {
      ambiguous = true;
      continue;
    }
    const [early] = before;
    const [late] = after;
    const earlyAsset = early && assets.get(early.id);
    const lateAsset = late && assets.get(late.id);
    if (earlyAsset && lateAsset && (earlyAsset.sha256 === lateAsset.sha256
      || (earlyAsset.renderedSha256 ?? earlyAsset.sha256) === (lateAsset.renderedSha256 ?? lateAsset.sha256))) {
      repeatedImage = true;
      continue;
    }
    incomplete ||= !earlyAsset || !lateAsset;
    if (early && earlyAsset) included.add(early.id);
    if (late && lateAsset) included.add(late.id);
    rows.push([`Antes: ${caption(early)}\nDepois: ${caption(late)}`.slice(0, valueLength), earlyAsset?.image ?? '', lateAsset?.image ?? '']);
  }
  const notice = [
    incomplete && 'Há pares antes e depois com uma imagem ausente ou indisponível. Confira o título e as etapas.',
    ambiguous && 'Há mais de uma foto com o mesmo título na mesma etapa. Identifique o ponto de inspeção em cada foto.',
    repeatedImage && 'Há pares com a mesma imagem nas duas etapas. Confira as fotos originais.',
  ].filter(Boolean).join(' ');
  return { ...base, value: rows, references: photos.filter(item => included.has(item.id)).map(reference), notice: notice || undefined };
}

export function resolveProjectReport(sources: Sources, assets: ReadonlyMap<string, ReportPhotoContent>) {
  const { definition, bindings } = sources.blueprint;
  const resolved = bindings.map((binding): ResolvedBinding => {
    if (binding.kind === 'stageApproval') return readStageApproval(sources, binding);
    if (binding.kind === 'answer' || binding.kind === 'measurements') return readFormBinding(sources, binding);
    if (binding.kind !== 'project') return readPhotoBinding(sources, binding, assets);
    const raw = sources.project.fields[binding.key];
    const storedValue = typeof raw === 'string' ? raw.trim().slice(0, valueLength) || null : raw ?? null;
    const isPlaceholder = binding.required && typeof storedValue === 'string' && /^[-–—−]+$/u.test(storedValue);
    const value = isPlaceholder ? null : storedValue;
    return { field: binding.field, label: reportProjectFields[binding.key], value, required: binding.required,
      href: `/projetos/${sources.project.id}?tab=informacoes`, notice: value === null ? 'Campo da OS não informado.' : undefined,
      references: [{ kind: 'project', key: binding.key, updatedAt: sources.project.updated_at,
        equipmentUpdatedAt: sources.project.equipmentUpdatedAt, clientUpdatedAt: sources.project.clientUpdatedAt }] };
  });
  const values: Record<string, ReportValue> = Object.fromEntries(resolved.map(item => [item.field, item.value]));
  let size = 0;
  for (const value of Object.values(values)) {
    if (typeof value === 'string') size += Buffer.byteLength(value);
    if (Array.isArray(value)) for (const row of value) for (const cell of row) size += Buffer.byteLength(cell);
    if (size > maxReportSourceBytes) throw new ReportSourceLimitError();
  }
  const visible = new Set(prepareReport(definition, values).template.schemas.flat().map(block => block.name));
  const requiredApprovals = new Set(bindings.filter(binding => binding.kind === 'stageApproval' && binding.required).map(binding => binding.field));
  const checks: ReportCheck[] = resolved.filter(item => visible.has(item.field) || requiredApprovals.has(item.field)).map(item => ({
    field: item.field, label: item.label, href: item.href,
    state: item.notice ? item.required ? 'blocked' : 'warning' : item.warning ? 'warning' : 'ready',
    message: item.notice ?? item.warning ?? 'Origem conferida.',
  }));
  const references = Object.fromEntries(resolved.map(item => [item.field, item.references]));
  const digest = createHash('sha256').update(JSON.stringify({ project: sources.project.id, model: sources.model, values, references, checks })).digest('hex');
  const missingInputs = Object.fromEntries(resolved.flatMap(item => item.missingInputs?.length ? [[item.field, item.missingInputs] as const] : []));
  const requirements = Object.fromEntries(resolved.filter(item => item.required && (visible.has(item.field) || requiredApprovals.has(item.field)))
    .map(item => [item.field, { requiredCells: item.requiredCells }]));
  return { values, checks, references, digest, missingInputs, requirements };
}
