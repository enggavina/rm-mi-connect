import { z } from 'zod';
import type { Schema, Template } from '@pdfme/common';

export const maxReportDefinitionBytes = 3 * 1024 * 1024;
export const maxReportTableRows = 250;
export const maxReportTableColumns = 12;
export const reportFont = 'Roboto';
const name = z.string().min(1).max(100).refine(value => !/[\u0000-\u001f\u007f]/.test(value));
const blockSchema = z.object({
  name,
  position: z.object({ x: z.number().min(0).max(450), y: z.number().min(0).max(450) }),
  width: z.number().positive().max(450),
  height: z.number().positive().max(450),
  readOnly: z.boolean().optional(),
  photoGrid: z.literal(true).optional(),
}).passthrough();

const textContent = z.string().max(8000);
export const reportImageContent = z.string().max(maxReportDefinitionBytes)
  .refine(value => value === '' || /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value));

export function reportTableValue(block: Schema, value: unknown): string[][] {
  const columns = Array.isArray(block.head) ? block.head.length : 0;
  if (columns < 1 || columns > maxReportTableColumns) throw new Error('Tabela inválida.');
  const types = (block.columnStyles as { cellType?: Record<string, unknown> } | undefined)?.cellType;
  const rows = typeof value === 'string' ? JSON.parse(value || '[]') : value;
  if (!Array.isArray(rows) || rows.length > maxReportTableRows) throw new Error('Tabela excede o limite.');
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== columns) throw new Error('Linha da tabela inválida.');
    return row.map((cell, index) => (types?.[index] === 'image' ? reportImageContent : textContent).parse(cell));
  });
}

const layoutBlock = blockSchema.superRefine((block, context) => {
  if (block.fontName && block.fontName !== reportFont) {
    context.addIssue({ code: 'custom', message: 'Fonte não disponível.' });
  }
  const value = block.content ?? '';
  try {
    switch (block.type) {
      case 'text': textContent.parse(value); break;
      case 'image': reportImageContent.parse(value); break;
      case 'table':
        z.array(z.string().max(100)).min(1).max(maxReportTableColumns).parse(block.head);
        reportTableValue(block as Schema, value);
        break;
      default: throw new Error('Tipo de bloco indisponível.');
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'Revise o conteúdo do bloco.' });
  }
});

const margin = z.number().min(0).max(40);
const layoutSchema = z.object({
  pdfmeVersion: z.string().max(32).optional(),
  basePdf: z.object({
    width: z.number().min(100).max(450),
    height: z.number().min(100).max(450),
    padding: z.tuple([margin, margin, margin, margin]),
    staticSchema: z.array(layoutBlock).max(20).optional(),
  }).strict(),
  schemas: z.array(z.array(layoutBlock).max(120)).min(1).max(20),
}).strict();

export const reportConditionSchema = z.object({
  source: name,
  operator: z.enum(['present', 'equals', 'greater', 'less']),
  value: z.union([z.string().max(300), z.number(), z.boolean()]).optional(),
  field: name,
  collapse: z.boolean().default(true),
}).strict().refine(rule => rule.operator === 'present' || (rule.operator === 'equals'
  ? rule.value !== undefined : typeof rule.value === 'number'), { message: 'Valor da condição inválido.' });

export const reportDefinitionSchema = z.object({
  version: z.literal(1),
  layout: layoutSchema,
  conditions: z.array(reportConditionSchema).max(80),
}).strict().superRefine((definition, context) => {
  const blocks = definition.layout.schemas.flat();
  const names = new Set(blocks.map(block => block.name));
  if (names.size !== blocks.length || definition.conditions.some(rule => !names.has(rule.source) || !names.has(rule.field))) {
    context.addIssue({ code: 'custom', message: 'Use nomes de bloco únicos e vincule as condições a blocos existentes.' });
  }
  const { basePdf, schemas } = definition.layout;
  const [top, right, bottom, left] = basePdf.padding;
  if (basePdf.staticSchema?.some(block => block.photoGrid)) {
    context.addIssue({ code: 'custom', message: 'Inclua a galeria de fotos no conteúdo da página.' });
  }
  for (const [index, page] of schemas.entries()) {
    const grids = page.filter(block => block.photoGrid);
    if (!grids.length) continue;
    const grid = grids[0];
    const cells = (grid.columnStyles as { cellType?: Record<string, unknown> } | null)?.cellType;
    const { x, y } = grid.position;
    if (grids.length > 1 || grid.type !== 'table' || grid.readOnly || !Array.isArray(grid.head) || grid.head.length !== 2
      || cells?.[0] === 'image' || cells?.[1] !== 'image' || grid.width < 45 || grid.height < 15
      || x < left || x + grid.width > basePdf.width - right || y < top || y + grid.height + 8 > basePdf.height - bottom
      || page.some(block => block !== grid && block.position.y + block.height > y)) {
      context.addIssue({ code: 'custom', path: ['layout', 'schemas', index],
        message: 'Posicione uma galeria de duas colunas abaixo dos outros blocos, dentro das margens da página.' });
    }
  }
});

export type ReportDefinition = z.infer<typeof reportDefinitionSchema>;
export type ReportValue = string | number | boolean | string[][] | null;

export function reportLayout(definition: ReportDefinition): Template {
  return definition.layout as Template;
}
