import { z } from 'zod';
import { emptyProjectView, projectViewSchema, savedProjectViewSchema, type ProjectCondition } from '../../shared/project-list-view';
import type { WorkshopRead } from './workshop-read-policy';

const text = z.string().nullable();
const choice = z.object({ id: z.string().min(1), label: z.string() }).strict();
const row = z.object({
  id: z.uuid(), numero: text, equipamento: text, cliente_nome: text, status_pcp: text,
  data_prevista_final: text, data_contratual: text, data_real_de_entrega: text, updated_at: text,
  mobile_visibility: z.enum(['visible','hidden','mixed','unconfigured']),
}).strict();
const result = z.object({
  view: projectViewSchema, selected: z.uuid().nullable(), defaultBlocked: z.boolean(),
  saved: z.array(savedProjectViewSchema).max(30), rows: z.array(row).max(25),
  total: z.number().int().nonnegative(), page: z.number().int().positive(), pageSize: z.literal(25),
  choices: z.object({ client: z.array(choice), equipmentType: z.array(choice), cell: z.array(choice),
    responsible: z.array(choice), status: z.array(choice) }).strict(),
}).strict();
export type ProjectListData = z.infer<typeof result>;
type Params = Record<string, string | string[] | undefined>;

export function projectListRequest(params: Params) {
  const invalid = () => { throw new Error('Confira os filtros informados.'); };
  const field = (key: string) => {
    const value = params[key];
    if (Array.isArray(value)) return invalid();
    return value;
  };
  const page = field('page') ?? '1', saved = field('saved'), view = field('view');
  if (!/^[1-9]\d{0,4}$/.test(page) || Number(page) > 10000 || saved !== undefined && !z.uuid().safeParse(saved).success) return invalid();
  let config: z.output<typeof projectViewSchema> | null = null;
  if (view !== undefined) {
    try {
      if (view.length > 2600) return invalid();
      config = projectViewSchema.parse(JSON.parse(view));
    } catch { return invalid(); }
  } else if (['q', 'status', 'client', 'cell', 'equipment_type', 'mobile_visibility', 'from', 'until', 'due', 'sort'].some(key => field(key) !== undefined)) {
    const conditions: ProjectCondition[] = [];
    for (const [param, key, op] of [
      ['status', 'status', 'eq'], ['client', 'client', 'eq'], ['cell', 'cell', 'eq'],
      ['equipment_type', 'equipmentType', 'eq'], ['mobile_visibility', 'mobileVisibility', 'eq'],
      ['from', 'received', 'gte'], ['until', 'received', 'lte'], ['due', 'planned', 'lte'],
    ] as const) {
      const value = field(param);
      if (value) conditions.push({ field: key, op, value, end: '' });
    }
    const oldSort = field('sort');
    const sort = oldSort === 'number' ? { column: 'number', direction: 'asc' } :
      oldSort === 'deadline' ? { column: 'planned', direction: 'asc' } : null;
    const parsed = projectViewSchema.safeParse({ ...emptyProjectView, q: field('q') ?? '', conditions, sort });
    if (!parsed.success) return invalid();
    config = parsed.data;
  }
  return { advanced: true, page: Number(page), saved: saved ?? null, view: config };
}

export async function listAdvancedProjects(read: WorkshopRead, params: Params, planning: boolean): Promise<ProjectListData> {
  const request = projectListRequest(params);
  if (!planning && request.view?.conditions.some(rule => rule.field === 'cell')) throw new Error('Seu acesso atual não inclui o filtro por célula.');
  const data = result.parse(await read('project_list', { ...request, planning }));
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const uniqueIds = (rows: { id: string }[]) => new Set(rows.map(item => item.id)).size === rows.length;
  if (data.page !== Math.min(request.page, pages) || data.rows.length !== Math.min(data.pageSize, Math.max(0, data.total - (data.page - 1) * data.pageSize))
    || !uniqueIds(data.rows) || !uniqueIds(data.saved) || Object.values(data.choices).some(items => !uniqueIds(items))
    || data.saved.filter(view => view.is_default).length > 1 || data.selected && !data.saved.some(view => view.id === data.selected)
    || !planning && data.choices.cell.length > 0) throw new Error('Não foi possível validar a listagem de projetos.');
  return data;
}
