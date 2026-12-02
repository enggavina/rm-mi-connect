import { z } from 'zod';
import type { Schema } from '@pdfme/common';
import { maxReportTableColumns, maxReportTableRows, reportDefinitionSchema, reportTableValue } from './definition';

export const reportProjectFields = {
  ordem_servico: 'Número da OS', cliente: 'Cliente', equipamento: 'Equipamento',
  fabricante_modelo: 'Fabricante e modelo', fabricante: 'Fabricante', modelo: 'Modelo', numero_serie: 'Número de série',
  tensao_v: 'Tensão nominal', potencia_kw: 'Potência nominal', rotacao: 'Rotação', grau_ip: 'Grau de proteção (IP)',
  escopo: 'Escopo',
} as const;

const uuid = z.string().uuid();
const field = z.string().min(1).max(100);
const optionalLabel = z.string().trim().min(1).max(140).optional();
const answerSource = { cellId: uuid, formId: uuid };
const base = { field, required: z.boolean() };
const measurementQuestions = z.array(uuid.toLowerCase()).min(1).refine(ids => new Set(ids).size === ids.length);
const checklistRow = z.object({
  label: z.string().trim().min(1).max(8000),
  answerQuestionId: uuid.toLowerCase(),
  noteQuestionId: uuid.toLowerCase(),
}).strict().refine(row => row.answerQuestionId !== row.noteQuestionId);

export type ReportChecklistRow = z.infer<typeof checklistRow>;

const equipmentTemperature = { label: 'Temperatura do equipamento', unit: 'ceusus' } as const;
export const reportFormCalculations = {
  insulationAt40C: { label: 'Resistência de isolamento a 40 °C', inputs: [
    equipmentTemperature, { label: 'Leitura de isolamento', unit: 'mega_ohms' },
  ] },
  insulationTimeRatio: { label: 'Índice de isolamento a 40 °C (IA ou IP)', inputs: [
    equipmentTemperature, { label: 'Leitura no primeiro tempo', unit: 'mega_ohms' },
    { label: 'Leitura no segundo tempo', unit: 'mega_ohms' },
  ] },
  copperAt25C: { label: 'Resistência ôhmica do cobre a 25 °C', inputs: [
    equipmentTemperature, { label: 'Leitura de resistência', unit: 'mili_ohms' },
  ] },
  copperImbalanceAt25C: { label: 'Desequilíbrio ôhmico do cobre a 25 °C', inputs: [
    equipmentTemperature, { label: 'Primeira leitura de resistência', unit: 'mili_ohms' },
    { label: 'Segunda leitura de resistência', unit: 'mili_ohms' },
    { label: 'Terceira leitura de resistência', unit: 'mili_ohms' },
  ] },
} as const;

const calculatedCell = z.object({
  calculation: z.enum(['insulationAt40C', 'insulationTimeRatio', 'copperAt25C', 'copperImbalanceAt25C']),
  questionIds: measurementQuestions.max(4),
  required: z.boolean().optional(),
}).strict().refine(cell => cell.questionIds.length === reportFormCalculations[cell.calculation].inputs.length);
export type ReportCalculatedTableCell = z.infer<typeof calculatedCell>;

export const reportLegacyAnswerTag = z.string().trim().toLowerCase().regex(/^[a-z0-9_][a-z0-9_-]{0,99}$/u);
export const maxReportApplicabilityTags = 20;
const reportApplicabilityTags = z.array(reportLegacyAnswerTag).min(1).max(maxReportApplicabilityTags)
  .refine(tags => new Set(tags).size === tags.length);
const historicalTableCell = z.object({
  legacyTag: reportLegacyAnswerTag,
  legacyAliases: z.array(reportLegacyAnswerTag).min(1).max(4).optional(),
  required: z.boolean().optional(),
  optionalWhenAllNotApplicable: reportApplicabilityTags.optional(),
}).strict().refine(cell => !cell.legacyAliases || new Set([cell.legacyTag, ...cell.legacyAliases]).size === cell.legacyAliases.length + 1)
  .refine(cell => !cell.optionalWhenAllNotApplicable || (cell.required !== false
    && !cell.optionalWhenAllNotApplicable.some(tag => tag === cell.legacyTag || cell.legacyAliases?.includes(tag))));
const formTableCell = z.union([z.string().max(8000), z.object({
  questionId: uuid.toLowerCase(),
  required: z.boolean().optional(),
}).strict(), historicalTableCell, calculatedCell]);
const formTableRows = z.array(z.array(formTableCell).min(1).max(maxReportTableColumns)).min(1).max(maxReportTableRows)
  .refine(rows => rows.every(row => row.length === rows[0].length)
    && rows.some(row => row.some(cell => typeof cell !== 'string')))
  .refine(rows => {
    const historical = rows.flat().filter(cell => typeof cell === 'object' && 'legacyTag' in cell);
    const tags = new Set(historical.map(cell => cell.legacyTag));
    return historical.every(cell => cell.optionalWhenAllNotApplicable?.every(tag => tags.has(tag)) ?? true);
  }, 'A condição N/A deve usar respostas históricas vinculadas à mesma tabela.');
export type ReportFormTableCell = z.infer<typeof formTableCell>;

export function isReportAnswerType(type: string | null) {
  return type !== 'subt_tulo' && type !== 'assinatura' && type !== 'foto' && type !== 'foto_antes_depois';
}

export const reportBindingSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('project'), key: z.enum(Object.keys(reportProjectFields) as [keyof typeof reportProjectFields, ...(keyof typeof reportProjectFields)[]]) }).strict(),
  z.object({ ...base, kind: z.literal('stageApproval'), cellId: uuid.toLowerCase(), destinationCellId: uuid.toLowerCase() })
    .strict().refine(binding => binding.cellId !== binding.destinationCellId),
  z.object({ ...base, kind: z.literal('answer'), ...answerSource, questionId: uuid.optional(),
    valueFormat: z.literal('ratio').optional(), formField: z.literal('reviewer').optional(),
  }).strict().refine(binding => binding.formField ? !binding.questionId && !binding.valueFormat : Boolean(binding.questionId)),
  z.object({ ...base, kind: z.literal('measurements'), ...answerSource, questionIds: measurementQuestions.optional(),
    checklistRows: z.array(checklistRow).min(1).max(maxReportTableRows).optional(),
    formRows: formTableRows.optional(),
  }).strict().refine(binding => [binding.questionIds, binding.checklistRows, binding.formRows].filter(Boolean).length <= 1),
  z.object({ ...base, kind: z.literal('photo'), cellId: uuid.optional(), title: optionalLabel, stage: optionalLabel }).strict(),
  z.object({ ...base, kind: z.literal('gallery'), cellId: uuid.optional(), title: optionalLabel, stage: optionalLabel,
    selectedOnly: z.boolean().optional() }).strict(),
  z.object({ ...base, kind: z.literal('comparison'), cellId: uuid.optional(), title: optionalLabel,
    beforeStage: z.string().trim().min(1).max(140), afterStage: z.string().trim().min(1).max(140) }).strict(),
]);

export const reportAuthoringSchema = z.object({
  definition: reportDefinitionSchema,
  bindings: z.array(reportBindingSchema).max(120),
}).strict().superRefine(({ definition, bindings }, context) => {
  const byName = new Map(definition.layout.schemas.flat().map(block => [block.name, block]));
  const seen = new Set<string>();
  for (const binding of bindings) {
    const block = byName.get(binding.field);
    const expectedType = binding.kind === 'photo' ? 'image'
      : binding.kind === 'project' || binding.kind === 'answer' || binding.kind === 'stageApproval' ? 'text' : 'table';
    if (!block || block.readOnly || block.type !== expectedType || seen.has(binding.field)) {
      context.addIssue({ code: 'custom', path: ['bindings'], message: 'Confira o bloco e a origem de cada campo vinculado.' });
    } else if (binding.kind === 'measurements' && binding.checklistRows) {
      try { reportTableValue(block as Schema, [['Item', 'Resposta', 'Observação']]); }
      catch {
        context.addIssue({ code: 'custom', path: ['bindings'], message: 'Use três colunas de texto para o checklist.' });
      }
    } else if (binding.kind === 'measurements' && binding.formRows) {
      try { reportTableValue(block as Schema, [binding.formRows[0].map(() => 'Texto')]); }
      catch {
        context.addIssue({ code: 'custom', path: ['bindings'], message: 'Confira as colunas de texto da tabela de itens.' });
      }
    }
    if (binding.kind === 'comparison' && binding.beforeStage === binding.afterStage) {
      context.addIssue({ code: 'custom', path: ['bindings'], message: 'Escolha etapas diferentes para a comparação.' });
    }
    seen.add(binding.field);
  }
  const galleryFields = new Set(bindings.filter(binding => binding.kind === 'gallery').map(binding => binding.field));
  if ([...byName.values()].some(block => block.photoGrid && !galleryFields.has(block.name))) {
    context.addIssue({ code: 'custom', path: ['bindings'], message: 'Vincule a galeria de duas colunas às fotos do projeto.' });
  }
});

export type ReportAuthoring = z.infer<typeof reportAuthoringSchema>;
export type ReportBinding = z.infer<typeof reportBindingSchema>;

export const reportCategories = {
  peritagem: 'Relatório de peritagem', fotos: 'Anexo fotográfico', comparativo: 'Antes e depois',
  ensaios: 'Relatório de ensaios', outro: 'Outro relatório',
} as const;
export const reportCategorySchema = z.enum(['peritagem', 'fotos', 'comparativo', 'ensaios', 'outro']);
const title = z.string().trim().min(1).max(160);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const version = z.number().int().positive().max(2147483647);

export const reportDraftImportSchema = z.object({
  formatVersion: z.literal(1),
  id: uuid,
  workshop: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
  title,
  category: reportCategorySchema,
  draft: reportAuthoringSchema,
}).strict();

export const reportCatalogCommandSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('create'), id: uuid, title, category: reportCategorySchema, useStarter: z.boolean() }).strict(),
  reportDraftImportSchema.extend({ operation: z.literal('import') }),
  z.object({ operation: z.literal('duplicate'), id: uuid, sourceId: uuid, title }).strict(),
  z.object({ operation: z.literal('save'), id: uuid, title, revision, draft: reportAuthoringSchema }).strict(),
  z.object({ operation: z.literal('publish'), id: uuid, revision }).strict(),
  z.object({ operation: z.literal('assign'), id: uuid, typeId: uuid, version }).strict(),
  z.object({ operation: z.literal('unassign'), id: uuid, typeId: uuid, version }).strict(),
]);

const item = z.object({ id: uuid, name: z.string() });
export const reportSourcesSchema = z.object({
  types: z.array(item), cells: z.array(item),
  forms: z.array(z.object({ cell_id: uuid, cell_name: z.string(), form_id: uuid, form_title: z.string(), version, created_at: z.string() })),
});
export const reportQuestionsSchema = z.array(item.extend({ type: z.string(), unit: z.string().nullable().optional() }));
export const reportTemplateSummarySchema = z.object({ id: uuid, title, category: reportCategorySchema,
  updated_at: z.string(), revision, latest_version: version.nullable() });
export const reportTemplateDetailSchema = reportTemplateSummarySchema.omit({ latest_version: true }).extend({
  draft: reportAuthoringSchema,
  versions: z.array(z.object({ version, title, draft_revision: revision, published_at: z.string() })),
  assignments: z.array(z.object({ type_id: uuid, name: z.string(), version })),
});

export type ReportSources = z.infer<typeof reportSourcesSchema>;
export type ReportQuestions = z.infer<typeof reportQuestionsSchema>;
export type ReportTemplateDetail = z.infer<typeof reportTemplateDetailSchema>;
export type ReportTemplateSummary = z.infer<typeof reportTemplateSummarySchema>;
export type ReportCatalogCommand = z.infer<typeof reportCatalogCommandSchema>;
