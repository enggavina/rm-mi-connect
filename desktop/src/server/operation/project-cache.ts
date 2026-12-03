import { z } from 'zod';
import { operatorToken, readOperationText } from './policy';
import { WorkshopContextError } from '../web/workshop-context';
import { cellStatuses } from '../web/cell-statuses';
import { validProjectCellStatusFilter } from '../../shared/project-cell-status-filter';

const modes = ['list', 'project', 'forms', 'gallery', 'comments', 'documents', 'offline'] as const;
export const projectListStatuses = ['', 'waiting', ...cellStatuses] as const;
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const requestSchema = z.object({
  operatorToken, mode: z.enum(modes), cellId: z.uuid(), projectId: z.uuid().optional(),
  page: z.number().int().min(1).max(10_000).optional(), search: z.string().trim().max(120).optional(),
  status: z.string().refine(validProjectCellStatusFilter).optional(), revision: revision.optional(), includeCover: z.literal(true).optional(),
}).strict().refine(input => input.mode === 'list'
  ? input.revision === undefined && (!input.projectId || ((input.page ?? 1) === 1 && !input.search && !input.status))
  : !!input.projectId && input.page === undefined && input.search === undefined && input.status === undefined && input.includeCover === undefined);

export type NativeProjectSelection = Omit<z.infer<typeof requestSchema>, 'operatorToken'>;
const coverSchema = z.object({ operatorToken, cellId: z.uuid(), projectId: z.uuid(), photoId: z.uuid() }).strict();
export type NativeProjectCover = Omit<z.infer<typeof coverSchema>, 'operatorToken'>;
const coverReceipt = z.object({
  workshop_id: z.uuid(), operator_id: z.uuid(), cell_id: z.uuid(), project_id: z.uuid(), photo_id: z.uuid(),
}).strict();
type NativeProjectReply = { data: unknown; error: { code?: string } | null };
type Dependencies = { enabled: boolean; load(token: string, delegation: string, selection: NativeProjectSelection): Promise<NativeProjectReply> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-EM-Project-Cache': 'v1' };
const failureMessages = {
  400: 'Selecione dados válidos da célula e do projeto.', 401: 'Identifique novamente o operador neste dispositivo.',
  403: 'Consulta indisponível para este dispositivo e operador.', 404: 'Projeto ou célula indisponível nesta oficina.',
  409: 'A célula está em consulta. Confira o status antes de trocar a capa.',
  413: 'Os dados excedem o limite do projeto. Consulte as seções individualmente.',
  503: 'Não foi possível consultar os projetos da oficina. Os trabalhos locais foram preservados.',
};
function failure(status: keyof typeof failureMessages) {
  return Response.json({ error: failureMessages[status] }, { status, headers });
}

const envelope = z.object({ workshop_id: z.uuid(), operator_id: z.uuid(), cell_id: z.uuid(), cell_name: z.string().min(1) });
const card = z.object({
  project_id: z.uuid(), allocation_id: z.uuid(), number: z.string().nullable(), name: z.string().nullable(),
  client: z.string(), equipment: z.string().nullable(), status: z.string(), deadline: z.iso.datetime({ offset: true }).nullable(),
  data_prevista_final: z.iso.datetime({ offset: true }).nullable().optional(),
  data_real_de_entrega: z.iso.datetime({ offset: true }).nullable().optional(), status_pcp: z.string().nullable().optional(),
  front_photo_url: z.string().nullable(), cover_photo_url: z.string().nullable().optional(),
  updated_at: z.iso.datetime({ offset: true }), allocation_updated_at: z.iso.datetime({ offset: true }),
  approved_count: z.number().int().nonnegative(), approval_log_count: z.number().int().nonnegative(), pending_approval: z.boolean(), blocked: z.boolean(),
}).strict();
const page = envelope.extend({ mode: z.literal('list'), page: z.number().int(), total: z.number().int().nonnegative(), items: z.array(card).max(25),
  status_options: z.array(z.strictObject({ value: z.string(), label: z.string() })).max(100).optional(),
}).strict();
export type OperationProjectPage = z.infer<typeof page>;
const core = ['rm_celulas', 'rm_projetos', 'rm_celulas_projeto', 'rm_equipamentos', 'rm_clientes', 'rm_tipos_equipamento', 'rm_users'] as const;
const sections = {
  project: ['rm_aprovacoes_etapas', 'rm_logs_aprovacao'],
  forms: ['rm_forms', 'rm_questoes', 'rm_itens_questoes', 'rm_registros_formulario', 'rm_respostas'],
  gallery: ['rm_fotos'], comments: ['rm_comentarios'], documents: ['rm_docs', 'rm_documentos'],
} as const;
const validTables = z.enum([...core, ...Object.values(sections).flat()]);
const row = z.looseObject({ id: z.uuid(), updated_at: z.iso.datetime({ offset: true }) });
const detail = envelope.extend({
  mode: z.enum(['project', 'forms', 'gallery', 'comments', 'documents', 'offline']), project_id: z.uuid(),
  revision, unchanged: z.boolean(), tables: z.partialRecord(validTables, z.array(row)),
}).strict();
export type OperationProjectDetail = z.infer<typeof detail>;
export type OperationProjectRow = z.infer<typeof row>;

export function checkedProjectResult(value: unknown, expected: NativeProjectSelection) {
  const parsed = (expected.mode === 'list' ? page : detail).safeParse(value);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (data.mode !== expected.mode || data.cell_id !== expected.cellId.toLowerCase()) return null;
  if (data.mode === 'list') {
    if (data.page !== (expected.page ?? 1) || new Set(data.items.map(entry => entry.project_id)).size !== data.items.length
      || new Set(data.items.map(entry => entry.allocation_id)).size !== data.items.length
      || data.items.length !== Math.max(0, Math.min(25, data.total - (data.page - 1) * 25))
      || (expected.projectId && (data.total !== 1 || data.items[0]?.project_id !== expected.projectId.toLowerCase()))) return null;
    return data;
  }
  if (data.project_id !== expected.projectId?.toLowerCase()) return null;
  const tables = data.tables;
  if (data.unchanged) return data.revision === expected.revision && !Object.keys(tables).length ? data : null;
  const expectedTables = [...core, ...(data.mode === 'offline' ? Object.values(sections).flat() : sections[data.mode])];
  if (Object.keys(tables).length !== expectedTables.length || expectedTables.some(table => !Array.isArray(tables[table]))) return null;
  if (Object.values(tables).some(rows => new Set(rows.map(item => item.id)).size !== rows.length)) return null;
  const [cell] = tables.rm_celulas!;
  const [project] = tables.rm_projetos!;
  const [allocation] = tables.rm_celulas_projeto!;
  return tables.rm_celulas!.length === 1 && cell?.id === data.cell_id && cell.nome === data.cell_name
    && tables.rm_projetos!.length === 1 && project?.id === data.project_id
    && tables.rm_celulas_projeto!.length === 1 && allocation?.celula_id === data.cell_id && allocation?.projeto_id === data.project_id ? data : null;
}

export async function readNativeProjectCache(request: Request, { enabled, load }: Dependencies) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{50,2800})$/i)?.[1];
  if (!bearer) return failure(401);
  if (!enabled) return failure(503);
  const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 4096);
  let input: z.infer<typeof requestSchema>;
  try { input = requestSchema.parse(JSON.parse(raw ?? 'null')); }
  catch { return failure(400); }
  const { operatorToken: delegation, ...selection } = input;
  try {
    const { data, error } = await load(bearer, delegation, selection);
    if (error) return failure(error.code === '22023' ? 400 : error.code === '28000' ? 401 : error.code === '42501' ? 403 : error.code === 'PT413' ? 413 : 503);
    if (data === null) return failure(404);
    const checked = checkedProjectResult(data, selection);
    return checked ? Response.json(checked, { headers }) : failure(503);
  } catch (error) {
    return failure(error instanceof WorkshopContextError && error.status === 401 ? 401
      : error instanceof WorkshopContextError && error.status === 403 ? 403 : 503);
  }
}

export async function saveNativeProjectCover(request: Request,
  save: (token: string, delegation: string, selection: NativeProjectCover) => Promise<NativeProjectReply>) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{50,2800})$/i)?.[1];
  if (!bearer) return failure(401);
  const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 4096);
  let input: z.infer<typeof coverSchema>;
  try { input = coverSchema.parse(JSON.parse(raw ?? 'null')); }
  catch { return failure(400); }
  const { operatorToken: delegation, ...selection } = input;
  try {
    const { data, error } = await save(bearer, delegation, selection);
    if (error) return failure(error.code === '28000' ? 401 : error.code === '42501' ? 403 : error.code === 'PT409' ? 409 : 503);
    const receipt = coverReceipt.safeParse(data);
    if (!receipt.success || receipt.data.cell_id !== selection.cellId.toLowerCase()
      || receipt.data.project_id !== selection.projectId.toLowerCase() || receipt.data.photo_id !== selection.photoId.toLowerCase()) {
      return failure(503);
    }
    return Response.json(receipt.data, { headers });
  } catch (error) {
    return failure(error instanceof WorkshopContextError && error.status === 401 ? 401
      : error instanceof WorkshopContextError && error.status === 403 ? 403 : 503);
  }
}
