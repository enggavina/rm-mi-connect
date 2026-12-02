import type { getProjectReportSnapshot } from './project-report-data';
import type { ReportValue } from './definition';

type Snapshot = Pick<Awaited<ReturnType<typeof getProjectReportSnapshot>>, 'bindings' | 'checks' | 'missingInputs' | 'requirements'>;
type Link = { field: string; cell?: { row: number; column: number }; column?: number };

function isFilled(value: ReportValue | undefined) {
  if (Array.isArray(value)) return value.some(row => row.some(cell => cell.trim() !== ''));
  return value != null && (typeof value !== 'string' || value.trim() !== '');
}

export function wordCoverage(
  spec: { fields: string[]; mapping: Record<string, Link | null> },
  snapshot: Snapshot,
  values: Record<string, ReportValue>,
) {
  const blocked = new Set(snapshot.checks.filter(check => check.state === 'blocked').map(check => check.field));
  const forms = new Map(snapshot.bindings.flatMap(binding => binding.kind === 'answer' || binding.kind === 'measurements'
    ? [[binding.field, { celula: binding.cellId, formulario: binding.formId }] as const] : []));
  const byForm = new Map<string, { celula: string; formulario: string; obrigatorios: number; validados: number }>();
  let total = 0, valid = 0, formTotal = 0, formValid = 0;
  for (const tag of new Set(spec.fields)) {
    if (!Object.hasOwn(spec.mapping, tag)) {
      total++;
      continue;
    }
    const link = spec.mapping[tag];
    if (!link || !Object.hasOwn(snapshot.requirements, link.field)) continue;
    const { requiredCells } = snapshot.requirements[link.field];
    const cell = link.cell;
    if (cell && requiredCells && !requiredCells.includes(`${cell.row}:${cell.column}`)) continue;
    if (link.column !== undefined && requiredCells && !requiredCells.some(position => position.endsWith(`:${link.column}`))) continue;
    const missing = snapshot.missingInputs[link.field];
    const sourceBlocked = blocked.has(link.field) && (!missing?.length
      || missing.some(item => cell ? item.row === cell.row && item.column === cell.column
        : link.column === undefined || item.column === link.column));
    const passed = !sourceBlocked && isFilled(values[tag]);
    total++;
    valid += Number(passed);
    const form = forms.get(link.field);
    if (form) {
      formTotal++;
      formValid += Number(passed);
      const key = `${form.celula}/${form.formulario}`;
      const count = byForm.get(key) ?? { ...form, obrigatorios: 0, validados: 0 };
      count.obrigatorios++;
      count.validados += Number(passed);
      byForm.set(key, count);
    }
  }
  const count = (validados: number, obrigatorios: number) => ({
    validados, obrigatorios, percentual: obrigatorios ? Math.floor(100 * validados / obrigatorios) : null,
  });
  return { total: count(valid, total), formularios: count(formValid, formTotal),
    por_formulario: [...byForm.values()].map(({ celula, formulario, validados, obrigatorios }) => ({
      celula, formulario, ...count(validados, obrigatorios),
    })) };
}
