import { generate } from '@pdfme/generator';
import type { Schema } from '@pdfme/common';
import { reportPlugins } from './plugins';
import { layOutReportPhotoGrids } from './photo-grid';
import { reportImageContent, reportLayout, reportTableValue, type ReportDefinition, type ReportValue } from './definition';

type Condition = ReportDefinition['conditions'][number];

function matches(rule: Condition, value: ReportValue | undefined) {
  if (rule.operator === 'present') return value != null && value !== '' && (!Array.isArray(value) || value.length > 0);
  if (rule.operator === 'equals') return value === rule.value;
  if (typeof value !== 'number' || typeof rule.value !== 'number') return false;
  return rule.operator === 'greater' ? value > rule.value : value < rule.value;
}

export function prepareReport(definition: ReportDefinition, values: Readonly<Record<string, ReportValue>>) {
  const original = reportLayout(definition);
  const content = new Map<string, ReportValue>(original.schemas.flat().map(block => [block.name, block.content ?? '']));
  for (const [key, value] of Object.entries(values)) content.set(key, value);
  const hidden = new Set<string>();
  const compact = new Set<string>();
  for (const rule of definition.conditions) {
    if (matches(rule, content.get(rule.source))) continue;
    hidden.add(rule.field);
    if (rule.collapse) compact.add(rule.field);
  }

  const schemas = original.schemas.map(page => subtractHiddenRows(page, hidden, compact));
  const inputs: Record<string, string> = {};
  for (const block of schemas.flat()) {
    if (block.readOnly) continue;
    const value = content.get(block.name) ?? '';
    if (block.type === 'table') inputs[block.name] = JSON.stringify(reportTableValue(block, value));
    else if (block.type === 'image') inputs[block.name] = reportImageContent.parse(value);
    else inputs[block.name] = String(value);
  }
  return { template: { ...original, schemas }, inputs: [inputs] };
}

function subtractHiddenRows(page: Schema[], hidden: Set<string>, compact: Set<string>) {
  const visible = page.filter(block => !hidden.has(block.name));
  const rows = page.filter(block => compact.has(block.name)).map(block => ({
    top: block.position.y,
    bottom: block.position.y + block.height,
  })).sort((a, b) => a.top - b.top);
  const gaps: typeof rows = [];
  for (const row of rows) {
    if (visible.some(block => block.position.y < row.bottom && block.position.y + block.height > row.top)) continue;
    const previous = gaps.at(-1);
    if (previous && previous.bottom >= row.top) previous.bottom = Math.max(previous.bottom, row.bottom);
    else gaps.push(row);
  }
  return visible.map(block => {
    const shift = gaps.reduce((sum, gap) => sum + (gap.bottom <= block.position.y ? gap.bottom - gap.top : 0), 0);
    return { ...block, position: { ...block.position, y: block.position.y - shift } };
  });
}

export async function renderReportPdf(definition: ReportDefinition, values: Readonly<Record<string, ReportValue>> = {}) {
  const prepared = prepareReport(definition, values);
  return generate({ ...await layOutReportPhotoGrids(prepared.template, prepared.inputs[0]), plugins: reportPlugins });
}
