import { z } from 'zod';

export const relativePeriods = {
  today: 'Hoje', this_week: 'Nesta semana', next_week: 'Na próxima semana',
  this_month: 'Neste mês', last_7: 'Últimos sete dias',
} as const;
export const deadlineStates = {
  overdue: 'Vencido', today: 'Vence hoje', future: 'A vencer',
  no_deadline: 'Sem prazo', closed: 'Encerrado',
} as const;
export const mobileVisibilityStates = {
  visible: 'Visível no Mobile', hidden: 'Oculto no Mobile',
  mixed: 'Visível em algumas células', unconfigured: 'Sem configuração',
} as const;

export const projectFilterFields = {
  number: { label: 'Número do projeto', kind: 'text' },
  client: { label: 'Cliente', kind: 'reference' },
  equipment: { label: 'Equipamento', kind: 'text' },
  equipmentType: { label: 'Tipo de equipamento', kind: 'reference' },
  status: { label: 'Status PCP', kind: 'choice' },
  cell: { label: 'Célula', kind: 'reference' },
  responsible: { label: 'Responsável pelo projeto', kind: 'reference' },
  mobileVisibility: { label: 'Visibilidade no Mobile', kind: 'choice' },
  received: { label: 'Data de recebimento', kind: 'date' },
  created: { label: 'Data de criação', kind: 'date' },
  start: { label: 'Início previsto', kind: 'date' },
  deadline: { label: 'Prazo contratual', kind: 'date' },
  planned: { label: 'Entrega prevista', kind: 'date' },
  updated: { label: 'Última atualização', kind: 'date' },
  dueState: { label: 'Situação do prazo contratual', kind: 'choice' },
} as const;
export const projectFilterOperators = {
  eq: 'Igual a', ne: 'Diferente de', contains: 'Contém', not_contains: 'Não contém',
  gt: 'Depois de', gte: 'A partir de', lt: 'Antes de', lte: 'Até', between: 'Entre', period: 'Período relativo',
  empty: 'Está vazio', not_empty: 'Não está vazio',
} as const;
export type ProjectFilterField = keyof typeof projectFilterFields;
type Operator = keyof typeof projectFilterOperators;
export const maxProjectFilters = 16;
export const projectSortColumns = {
  number: 'Projeto', equipment: 'Equipamento', client: 'Cliente', status: 'Status PCP',
  planned: 'Prazo previsto', deadline: 'Prazo contratual', updated: 'Atualizado',
} as const;
export type ProjectSortColumn = keyof typeof projectSortColumns;

function keys<T extends Record<string, unknown>>(record: T) {
  return Object.keys(record) as [keyof T & string, ...(keyof T & string)[]];
}

export function operatorsFor(field: ProjectFilterField): Operator[] {
  const kind = projectFilterFields[field].kind;
  const basic: Operator[] = ['eq', 'ne'];
  if (kind === 'text') basic.push('contains', 'not_contains');
  if (kind === 'date') basic.push('gt', 'gte', 'lt', 'lte', 'between', 'period');
  if (!['dueState', 'mobileVisibility'].includes(field)) basic.push('empty', 'not_empty');
  return basic;
}

export function isEmptyOperator(operator: Operator) {
  return operator === 'empty' || operator === 'not_empty';
}

const reference = z.uuid();
const dateValue = z.iso.date().refine(value => !value.startsWith('0000'));
const condition = z.object({
  field: z.enum(keys(projectFilterFields)), op: z.enum(keys(projectFilterOperators)),
  value: z.string().max(100), end: z.string().max(10),
}).strict().refine(row => {
  if (!operatorsFor(row.field).includes(row.op)) return false;
  if (isEmptyOperator(row.op)) return row.value === '' && row.end === '';
  if (!row.value.trim() || (row.op !== 'between' && row.end !== '')) return false;
  if (row.op === 'period') return Object.hasOwn(relativePeriods, row.value);
  if (row.field === 'status') return /^[a-z0-9_]{1,64}$/.test(row.value);
  if (row.field === 'dueState') return Object.hasOwn(deadlineStates, row.value);
  if (row.field === 'mobileVisibility') return Object.hasOwn(mobileVisibilityStates, row.value);
  const { kind } = projectFilterFields[row.field];
  if (kind === 'reference') return row.field === 'responsible' && row.value === 'me' || reference.safeParse(row.value).success;
  if (kind === 'date') return dateValue.safeParse(row.value).success
    && (row.op !== 'between' || dateValue.safeParse(row.end).success && row.value <= row.end);
  return true;
}, 'Confira o campo, o operador e o valor da condição.');

export const projectViewSchema = z.object({
  q: z.string().trim().max(100), match: z.enum(['all', 'any']),
  conditions: z.array(condition).max(maxProjectFilters),
  sort: z.object({ column: z.enum(keys(projectSortColumns)), direction: z.enum(['asc', 'desc']) }).strict().nullable(),
}).strict().refine(view => new TextEncoder().encode(JSON.stringify(view)).length <= 2600, 'A configuração dos filtros é muito longa.');
export type ProjectListView = z.infer<typeof projectViewSchema>;
export type ProjectCondition = ProjectListView['conditions'][number];
export const emptyProjectView: ProjectListView = { q: '', match: 'all', conditions: [], sort: null };

export const savedProjectViewSchema = z.object({
  id: reference, name: z.string().min(1).max(60), view: projectViewSchema, is_default: z.boolean(),
  revision: z.number().int().positive(),
}).strict();
export type SavedProjectView = z.infer<typeof savedProjectViewSchema>;
const name = z.string().trim().min(1).max(60);
const version = { id: reference, revision: z.number().int().positive() };
export const projectViewCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), id: reference, name, view: projectViewSchema }).strict(),
  z.object({ action: z.literal('edit'), ...version, name, view: projectViewSchema }).strict(),
  z.object({ action: z.literal('duplicate'), ...version, copy_id: reference, name }).strict(),
  z.object({ action: z.literal('delete'), ...version }).strict(),
  z.object({ action: z.literal('default'), ...version, enabled: z.boolean() }).strict(),
]);
export type ProjectViewCommand = z.infer<typeof projectViewCommandSchema>;

export function projectListHref(view: ProjectListView | null, selected?: string | null, page?: number) {
  const query = new URLSearchParams();
  if (view) query.set('view', JSON.stringify(view));
  if (selected) query.set('saved', selected);
  if (page && page > 1) query.set('page', String(page));
  return query.size ? `/projetos?${query}` : '/projetos';
}

export function nextProjectSort(view: ProjectListView, column: ProjectSortColumn): ProjectListView {
  const sort = view.sort?.column !== column ? { column, direction: 'asc' as const }
    : view.sort.direction === 'asc' ? { column, direction: 'desc' as const } : null;
  return { ...view, sort };
}
