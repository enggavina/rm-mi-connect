import { projectNumberSearch } from '../domain/project-number';
import type { CatalogTable, Row } from './types';
import type { CatalogSession } from './catalog-workshop';
import { encodeProjectCellStatuses } from '../../../desktop/src/shared/project-cell-status-filter';

const endpoint = 'https://em-web-production.up.railway.app/api/mobile/projetos';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const sha256 = /^[0-9a-f]{64}$/;
export const PROJECT_PAGE_SIZE = 25;
export const PROJECT_CACHE_FRESH_MS = 60_000;
export const OFFLINE_PROJECT_FRESH_MS = 5 * 60_000;

const coreTables = ['rm_celulas', 'rm_projetos', 'rm_celulas_projeto', 'rm_equipamentos', 'rm_clientes', 'rm_tipos_equipamento', 'rm_users'] as const;
const sectionTables = {
  project: ['rm_aprovacoes_etapas', 'rm_logs_aprovacao'],
  forms: ['rm_forms', 'rm_questoes', 'rm_itens_questoes', 'rm_registros_formulario', 'rm_respostas'],
  gallery: ['rm_fotos'],
  comments: ['rm_comentarios'],
  documents: ['rm_docs', 'rm_documentos'],
} as const satisfies Record<string, readonly CatalogTable[]>;
const projectTables = ['rm_equipamentos', 'rm_aprovacoes_etapas', 'rm_logs_aprovacao', 'rm_registros_formulario',
  'rm_fotos', 'rm_comentarios', 'rm_docs', 'rm_documentos'] as const;
export type ProjectSection = keyof typeof sectionTables | 'offline';
export type ProjectTables = Partial<Record<CatalogTable, Row[]>>;
export const tablesInSection = (mode: ProjectSection): readonly CatalogTable[] =>
  [...coreTables, ...(mode === 'offline' ? Object.values(sectionTables).flat() : sectionTables[mode])];

export type ProjectPageQuery = { cellId: string; page: number; search?: string; status?: string; projectId?: string };
export type ProjectCardSummary = {
  project_id: string; allocation_id: string; allocation_updated_at: string; updated_at: string;
  number: string | null; name: string | null; client: string | null; equipment: string | null;
  status: string | null; deadline: string | null; front_photo_url: string | null; front_thumbnail_url?: string | null;
  cover_photo_url?: string | null;
  data_prevista_final?: string | null; data_real_de_entrega?: string | null; status_pcp?: string | null;
  approved_count: number; approval_log_count: number; pending_approval: boolean; blocked: boolean;
};
type ProjectCacheIdentity = { workshop_id: string; operator_id: string; cell_id: string; cell_name: string };
export type ProjectPage = ProjectCacheIdentity & { mode: 'list'; page: number; total: number; items: ProjectCardSummary[];
  status_options?: { value: string; label: string }[] };
export type ProjectSnapshot = ProjectCacheIdentity & { mode: ProjectSection; project_id: string; revision: string; tables: ProjectTables };
export type ProjectOfflineStatus = { ready: boolean; pinned: boolean; preparing: boolean; error?: string };

export function normalizeProjectPage(query: ProjectPageQuery): ProjectPageQuery {
  return { cellId: query.cellId, page: query.page, search: projectNumberSearch(query.search).slice(0, 120) || undefined,
    status: query.status ? encodeProjectCellStatuses(query.status.split(',')) : undefined, projectId: query.projectId };
}

export function projectPageKey(query: ProjectPageQuery): string {
  const { page, search, status, projectId } = normalizeProjectPage(query);
  return JSON.stringify([page, search?.toLocaleLowerCase('pt-BR') ?? '', status ?? '', projectId ?? '']);
}

function projectRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function isUuid(value: unknown): value is string { return typeof value === 'string' && uuid.test(value); }
function isDate(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
function optionalText(value: unknown): boolean { return value === null || typeof value === 'string'; }
function count(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }

export class ProjectCacheReadError extends Error {
  constructor(readonly status: number) {
    super(status === 401 ? 'Identifique novamente o operador.' : status === 403 || status === 404
      ? 'Este projeto ou célula não está disponível para o operador identificado.'
      : status === 409 ? 'A célula está em consulta. Confira o status antes de trocar a capa.'
        : 'Não foi possível atualizar os dados do projeto. Confira a conexão e tente novamente.');
  }
}

function assertIdentity(value: Record<string, unknown> | null, session: CatalogSession, cellId: string) {
  if (!value || value.workshop_id !== session.workshopId || value.operator_id !== session.operatorId
    || value.cell_id !== cellId || typeof value.cell_name !== 'string') throw new ProjectCacheReadError(503);
}

async function read(session: CatalogSession, body: object, request: typeof fetch, destination = endpoint): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await request(destination, { method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.deviceToken}` },
      body: JSON.stringify({ ...body, operatorToken: session.operatorToken }) });
    if (response.headers.get('X-EM-Project-Cache') !== 'v1') throw new ProjectCacheReadError(503);
    if (!response.ok) throw new ProjectCacheReadError(response.status);
    return await response.json();
  } finally { clearTimeout(timeout); }
}

export type FormHistoryQuery = { recordId: string } | {
  page: number; sort: 'latest' | 'title'; search?: string; responsible?: string; cellFilter?: string;
  from?: string; until?: string; status?: string;
};
export type FormHistoryEntry = Row & {
  title: string; cell_name: string; celula_id: string; completed_at: string; responsible: string | null;
};
export type FormHistoryPage = { page: number; total: number; cells: { id: string; nome: string }[]; items: FormHistoryEntry[] };
export type FormHistoryDetail = { entry: FormHistoryEntry; answers: Row[]; headings: Row[] };

export async function fetchFormHistory(session: CatalogSession, cellId: string, projectId: string, query: FormHistoryQuery,
  request = fetch): Promise<FormHistoryPage | FormHistoryDetail> {
  if (!isUuid(cellId) || !isUuid(projectId)) throw new ProjectCacheReadError(400);
  const reply = projectRecord(await read(session, { cellId, projectId, query }, request, `${endpoint}/formularios-respondidos`));
  if (!reply || reply.cell_id !== cellId || reply.project_id !== projectId ||
    reply.workshop_id !== session.workshopId || reply.operator_id !== session.operatorId) throw new ProjectCacheReadError(503);
  const isEntry = (value: unknown): value is FormHistoryEntry => {
    const entry = projectRecord(value);
    return !!entry && isUuid(entry.id) && isUuid(entry.celula_id) && isDate(entry.completed_at) &&
      typeof entry.title === 'string' && typeof entry.cell_name === 'string' && optionalText(entry.responsible);
  };
  if ('recordId' in query) {
    if (!isEntry(reply.entry) || reply.entry.id !== query.recordId || !Array.isArray(reply.headings) ||
      !Array.isArray(reply.answers) || reply.answers.some(answer => {
        const row = projectRecord(answer);
        return !row || !isUuid(row.id) || row.registro_formulario_id !== query.recordId;
      })) throw new ProjectCacheReadError(503);
    return { entry: reply.entry, answers: reply.answers, headings: reply.headings };
  }
  if (reply.page !== query.page || !count(reply.total) || !Array.isArray(reply.items) || !reply.items.every(isEntry) ||
    !Array.isArray(reply.cells) || reply.cells.some(value => {
      const cell = projectRecord(value);
      return !cell || !isUuid(cell.id) || typeof cell.nome !== 'string';
    }) || reply.items.length !== Math.max(0, Math.min(25, reply.total - (query.page - 1) * 25))) throw new ProjectCacheReadError(503);
  return { page: query.page, total: reply.total, items: reply.items, cells: reply.cells };
}

export async function saveProjectCover(session: CatalogSession, cellId: string, projectId: string, photoId: string, request = fetch) {
  if (![cellId, projectId, photoId].every(isUuid)) throw new ProjectCacheReadError(400);
  const receipt = projectRecord(await read(session, { cellId, projectId, photoId }, request, `${endpoint}/capa`));
  if (receipt?.workshop_id !== session.workshopId || receipt?.operator_id !== session.operatorId
    || receipt?.cell_id !== cellId || receipt?.project_id !== projectId || receipt?.photo_id !== photoId) {
    throw new ProjectCacheReadError(503);
  }
}

export async function fetchProjectPage(session: CatalogSession, input: ProjectPageQuery, request = fetch): Promise<ProjectPage> {
  const query = normalizeProjectPage(input);
  if (!isUuid(query.cellId) || query.projectId !== undefined && !isUuid(query.projectId)
    || !Number.isInteger(query.page) || query.page < 1 || query.page > 10_000) throw new ProjectCacheReadError(400);
  const value = projectRecord(await read(session, { ...query, mode: 'list', includeCover: true }, request));
  assertIdentity(value, session, query.cellId);
  if (!value || value.mode !== 'list' || value.page !== query.page || !count(value.total) || !Array.isArray(value.items)
    || value.items.length > PROJECT_PAGE_SIZE || value.items.length > value.total || query.projectId && value.total > 1) throw new ProjectCacheReadError(503);
  const ids = new Set<string>();
  if (value.status_options !== undefined && (!Array.isArray(value.status_options) || value.status_options.length > 100 ||
    value.status_options.some(option => {
      const entry = projectRecord(option);
      return !entry || typeof entry.value !== 'string' || typeof entry.label !== 'string';
    }))) throw new ProjectCacheReadError(503);
  for (const item of value.items) {
    const row = projectRecord(item);
    if (!row || !isUuid(row.project_id) || !isUuid(row.allocation_id) || ids.has(row.project_id)
      || query.projectId && row.project_id !== query.projectId
      || !isDate(row.updated_at) || !isDate(row.allocation_updated_at)
      || ![row.number, row.name, row.client, row.equipment, row.status, row.deadline, row.front_photo_url].every(optionalText)
      || row.cover_photo_url !== undefined && !optionalText(row.cover_photo_url)
      || row.front_thumbnail_url !== undefined && !optionalText(row.front_thumbnail_url)
      || [row.data_prevista_final, row.data_real_de_entrega, row.status_pcp].some(field => field !== undefined && !optionalText(field))
      || !count(row.approved_count) || !count(row.approval_log_count) || typeof row.pending_approval !== 'boolean'
      || typeof row.blocked !== 'boolean') throw new ProjectCacheReadError(503);
    ids.add(row.project_id);
  }
  return value as unknown as ProjectPage;
}

export async function fetchProjectSnapshot(session: CatalogSession, cellId: string, projectId: string, mode: ProjectSection,
  previous?: ProjectSnapshot | null, request = fetch): Promise<ProjectSnapshot> {
  if (!isUuid(cellId) || !isUuid(projectId)) throw new ProjectCacheReadError(400);
  const value = projectRecord(await read(session, { cellId, projectId, mode, revision: previous?.revision }, request));
  assertIdentity(value, session, cellId);
  const tables = projectRecord(value?.tables);
  if (!value || value.mode !== mode || value.project_id !== projectId || typeof value.revision !== 'string'
    || !sha256.test(value.revision) || typeof value.unchanged !== 'boolean' || !tables) throw new ProjectCacheReadError(503);
  if (value.unchanged) {
    if (!previous || previous.revision !== value.revision || Object.keys(tables).length) throw new ProjectCacheReadError(503);
    return previous;
  }
  const expected = tablesInSection(mode);
  if (Object.keys(tables).length !== expected.length) throw new ProjectCacheReadError(503);
  for (const table of expected) {
    const rows = tables[table];
    if (!Array.isArray(rows) || rows.some(row => !isUuid(projectRecord(row)?.id))
      || new Set(rows.map(row => row.id)).size !== rows.length) throw new ProjectCacheReadError(503);
  }
  const snapshot = { workshop_id: value.workshop_id, operator_id: value.operator_id, cell_id: value.cell_id,
    cell_name: value.cell_name, mode, project_id: projectId, revision: value.revision, tables } as ProjectSnapshot;
  const projects = snapshot.tables.rm_projetos ?? [];
  const allocations = snapshot.tables.rm_celulas_projeto ?? [];
  const allocation = allocations[0];
  if (!snapshot.tables.rm_celulas?.some(cell => cell.id === cellId) || projects.length !== 1 || projects[0].id !== projectId
    || allocations.length !== 1 || allocation.projeto_id !== projectId || allocation.celula_id !== cellId || (allocation.visibilidade !== true && allocation.status !== 'finalizado') || allocation.retirada === true) {
    throw new ProjectCacheReadError(503);
  }
  if (mode === 'offline' && Array.isArray(allocation.forms_ids)) {
    const available = new Set(snapshot.tables.rm_forms?.map(form => form.id));
    if (allocation.forms_ids.some(id => !available.has(id))) throw new ProjectCacheReadError(503);
  }
  if (projectTables.some(table => snapshot.tables[table]?.some(row => row.projeto_id !== projectId))) throw new ProjectCacheReadError(503);
  if (snapshot.tables.rm_respostas) {
    const records = new Set(snapshot.tables.rm_registros_formulario?.map(row => row.id));
    if (snapshot.tables.rm_respostas.some(row => !records.has(row.registro_formulario_id))) throw new ProjectCacheReadError(503);
  }
  return snapshot;
}

/** A previously prepared package can satisfy another screen without another download. */
export function sectionFromOffline(snapshot: ProjectSnapshot, section: ProjectSection): ProjectSnapshot {
  if (section === 'offline') return snapshot;
  return { ...snapshot, mode: section, tables: Object.fromEntries(tablesInSection(section).map(table => [table, snapshot.tables[table] ?? []])) };
}
