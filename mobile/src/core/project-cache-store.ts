import { displayProjectNumber, projectNumberSearch } from '../domain/project-number';
import { matchesProjectCellStatuses } from '../../../desktop/src/shared/project-cell-status-filter';
import { PROJECT_PAGE_SIZE, projectPageKey, sectionFromOffline, type ProjectCardSummary, type ProjectPage,
  type ProjectPageQuery, type ProjectSection, type ProjectSnapshot } from './project-cache';
import { projectCoverPhoto } from '../domain/project-actions';

export const PROJECT_CACHE_DDL = `
CREATE TABLE IF NOT EXISTS local_project_cache_pages (
  office TEXT NOT NULL, actor TEXT NOT NULL, cell TEXT NOT NULL, query TEXT NOT NULL, saved_at INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(office,actor,cell,query)
);
CREATE TABLE IF NOT EXISTS local_project_cache_sections (
  office TEXT NOT NULL, actor TEXT NOT NULL, cell TEXT NOT NULL, project TEXT NOT NULL, section TEXT NOT NULL,
  saved_at INTEGER NOT NULL, accessed_at INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(office,actor,cell,project,section)
);
CREATE TABLE IF NOT EXISTS local_project_cache_pins (
  office TEXT NOT NULL, actor TEXT NOT NULL, cell TEXT NOT NULL, project TEXT NOT NULL, requested_at INTEGER NOT NULL,
  PRIMARY KEY(office,actor,cell,project)
);
CREATE TABLE IF NOT EXISTS local_project_cache_denials (
  office TEXT NOT NULL, actor TEXT NOT NULL, cell TEXT NOT NULL, project TEXT NOT NULL, checked_at INTEGER NOT NULL,
  PRIMARY KEY(office,actor,cell,project)
);
CREATE TABLE IF NOT EXISTS local_project_cache_cell_denials (
  office TEXT NOT NULL, actor TEXT NOT NULL, cell TEXT NOT NULL, checked_at INTEGER NOT NULL,
  PRIMARY KEY(office,actor,cell)
);
`;

type SqlArgs = (string | number | null)[];
export type ProjectCacheSql = {
  getFirstAsync<T>(sql: string, ...args: SqlArgs): Promise<T | null>;
  getAllAsync<T>(sql: string, ...args: SqlArgs): Promise<T[]>;
  runAsync(sql: string, ...args: SqlArgs): Promise<unknown>;
};
export type ProjectCacheScope = { workshop: string; actor: string };
type PayloadRow = { payload: string; saved_at: number; accessed_at?: number };
const cellArgs = (scope: ProjectCacheScope, cell: string) => [scope.workshop, scope.actor, cell] as const;
const projectArgs = (scope: ProjectCacheScope, cell: string, project: string) => [...cellArgs(scope, cell), project] as const;

export async function loadStoredSection(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string,
  section: ProjectSection, exact = false): Promise<{ snapshot: ProjectSnapshot; savedAt: number; accessedAt: number } | null> {
  const row = await db.getFirstAsync<PayloadRow>(`SELECT payload,saved_at,accessed_at FROM local_project_cache_sections s
    WHERE office=? AND actor=? AND cell=? AND project=? AND (section=? OR section='offline' AND ?=0)
      AND NOT EXISTS(SELECT 1 FROM local_project_cache_denials d WHERE d.office=s.office AND d.actor=s.actor AND d.cell=s.cell AND d.project=s.project)
      AND NOT EXISTS(SELECT 1 FROM local_project_cache_cell_denials d WHERE d.office=s.office AND d.actor=s.actor AND d.cell=s.cell)
    ORDER BY saved_at DESC,CASE WHEN section='offline' THEN 1 ELSE 0 END LIMIT 1`, ...projectArgs(scope, cell, project), section, Number(exact));
  if (!row) return null;
  const result: ProjectSnapshot = JSON.parse(row.payload);
  if (result.workshop_id !== scope.workshop || result.operator_id !== scope.actor || result.cell_id !== cell || result.project_id !== project) return null;
  return { snapshot: result.mode === 'offline' ? sectionFromOffline(result, section) : result,
    savedAt: row.saved_at, accessedAt: row.accessed_at ?? row.saved_at };
}

export async function storeSection(db: ProjectCacheSql, scope: ProjectCacheScope, page: ProjectSnapshot, now: number) {
  const args = projectArgs(scope, page.cell_id, page.project_id);
  await allowCell(db, scope, page.cell_id, now);
  await db.runAsync('DELETE FROM local_project_cache_denials WHERE office=? AND actor=? AND cell=? AND project=? AND checked_at<=?', ...args, now);
  await db.runAsync(`INSERT INTO local_project_cache_sections(office,actor,cell,project,section,saved_at,accessed_at,payload)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(office,actor,cell,project,section) DO UPDATE SET
    payload=excluded.payload,saved_at=excluded.saved_at,accessed_at=excluded.accessed_at
    WHERE excluded.saved_at>=local_project_cache_sections.saved_at`, ...args, page.mode, now, now, JSON.stringify(page));
}

export async function touchStoredProject(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string, now: number) {
  await db.runAsync('UPDATE local_project_cache_sections SET accessed_at=? WHERE office=? AND actor=? AND cell=? AND project=? AND accessed_at<?',
    now, ...projectArgs(scope, cell, project), now - 60_000);
}

export async function projectIsDenied(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string) {
  return !!await db.getFirstAsync('SELECT 1 FROM local_project_cache_denials WHERE office=? AND actor=? AND cell=? AND project=?', ...projectArgs(scope, cell, project));
}

export async function cellIsDenied(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string) {
  return !!await db.getFirstAsync('SELECT 1 FROM local_project_cache_cell_denials WHERE office=? AND actor=? AND cell=?', ...cellArgs(scope, cell));
}

export async function denyCell(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, now: number) {
  const args = cellArgs(scope, cell);
  await db.runAsync(`INSERT INTO local_project_cache_cell_denials(office,actor,cell,checked_at)
    SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM local_project_cache_pages WHERE office=? AND actor=? AND cell=? AND saved_at>?)
      AND NOT EXISTS(SELECT 1 FROM local_project_cache_sections WHERE office=? AND actor=? AND cell=? AND saved_at>?)
    ON CONFLICT(office,actor,cell) DO UPDATE SET checked_at=max(local_project_cache_cell_denials.checked_at,excluded.checked_at)`,
    ...args, now, ...args, now, ...args, now);
}

async function allowCell(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, now: number) {
  await db.runAsync('DELETE FROM local_project_cache_cell_denials WHERE office=? AND actor=? AND cell=? AND checked_at<=?', ...cellArgs(scope, cell), now);
}

export async function denyProject(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string, now: number) {
  const args = projectArgs(scope, cell, project);
  await db.runAsync(`INSERT INTO local_project_cache_denials(office,actor,cell,project,checked_at)
    SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM local_project_cache_sections WHERE office=? AND actor=? AND cell=? AND project=? AND saved_at>?)
    ON CONFLICT(office,actor,cell,project) DO UPDATE SET checked_at=max(local_project_cache_denials.checked_at,excluded.checked_at)`, ...args, now, ...args, now);
}

export async function setProjectPin(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string, pinned: boolean, now: number) {
  const args = projectArgs(scope, cell, project);
  if (pinned) await db.runAsync('INSERT OR IGNORE INTO local_project_cache_pins(office,actor,cell,project,requested_at) VALUES(?,?,?,?,?)', ...args, now);
  else await db.runAsync('DELETE FROM local_project_cache_pins WHERE office=? AND actor=? AND cell=? AND project=?', ...args);
}

export async function projectIsPinned(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string) {
  return !!await db.getFirstAsync('SELECT 1 FROM local_project_cache_pins WHERE office=? AND actor=? AND cell=? AND project=?', ...projectArgs(scope, cell, project));
}

export async function unpreparedPins(db: ProjectCacheSql, scope: ProjectCacheScope) {
  return db.getAllAsync<{ cell: string; project: string }>(`SELECT p.cell,p.project FROM local_project_cache_pins p
    WHERE p.office=? AND p.actor=? AND NOT EXISTS(SELECT 1 FROM local_project_cache_sections s WHERE s.office=p.office
      AND s.actor=p.actor AND s.cell=p.cell AND s.project=p.project AND s.section='offline')
    AND NOT EXISTS(SELECT 1 FROM local_project_cache_denials d WHERE d.office=p.office AND d.actor=p.actor AND d.cell=p.cell AND d.project=p.project)
    AND NOT EXISTS(SELECT 1 FROM local_project_cache_cell_denials d WHERE d.office=p.office AND d.actor=p.actor AND d.cell=p.cell)
    ORDER BY p.requested_at LIMIT 2`, scope.workshop, scope.actor);
}

export async function storeProjectPage(db: ProjectCacheSql, scope: ProjectCacheScope, query: ProjectPageQuery, page: ProjectPage, now: number) {
  await allowCell(db, scope, query.cellId, now);
  await db.runAsync(`INSERT INTO local_project_cache_pages(office,actor,cell,query,saved_at,payload) VALUES(?,?,?,?,?,?)
    ON CONFLICT(office,actor,cell,query) DO UPDATE SET saved_at=excluded.saved_at,payload=excluded.payload
      WHERE excluded.saved_at>=local_project_cache_pages.saved_at`,
    ...cellArgs(scope, query.cellId), projectPageKey(query), now, JSON.stringify(page));
  await db.runAsync(`DELETE FROM local_project_cache_denials WHERE office=? AND actor=? AND cell=? AND checked_at<=?
    AND project IN (SELECT value FROM json_each(?))`, ...cellArgs(scope, query.cellId), now, JSON.stringify(page.items.map(item => item.project_id)));
  await db.runAsync(`DELETE FROM local_project_cache_pages WHERE rowid IN (
    SELECT rowid FROM local_project_cache_pages WHERE office=? AND actor=? ORDER BY saved_at DESC,rowid DESC LIMIT -1 OFFSET 64)`, scope.workshop, scope.actor);
}

function matchesProject(summary: ProjectCardSummary, query: ProjectPageQuery) {
  if (query.projectId && summary.project_id !== query.projectId) return false;
  if (!matchesProjectCellStatuses(query.status, summary.status, summary.pending_approval)) return false;
  const term = projectNumberSearch(query.search).toLocaleLowerCase('pt-BR');
  return !term || [displayProjectNumber(summary.number), summary.name, summary.client, summary.equipment].some(value => value?.toLocaleLowerCase('pt-BR').includes(term));
}

function summaryFromSnapshot(snapshot: ProjectSnapshot): ProjectCardSummary | null {
  const project = snapshot.tables.rm_projetos?.[0];
  const allocation = snapshot.tables.rm_celulas_projeto?.find(row => row.projeto_id === snapshot.project_id && row.celula_id === snapshot.cell_id && row.visibilidade);
  if (!project || !allocation) return null;
  const client = snapshot.tables.rm_clientes?.find(row => row.id === project.cliente_id);
  const equipment = snapshot.tables.rm_equipamentos?.find(row => row.id === project.equipamento_id);
  const approvals = snapshot.tables.rm_aprovacoes_etapas ?? [];
  const photos = snapshot.tables.rm_fotos;
  const cover = photos && projectCoverPhoto(project.id, photos, project.foto_capa_id);
  return { project_id: project.id, allocation_id: allocation.id, allocation_updated_at: allocation.updated_at, updated_at: project.updated_at,
    number: project.numero ?? allocation.numero_projeto ?? null, name: project.nome ?? null, client: client?.nome ?? project.cliente_nome_exportacao ?? null,
    equipment: equipment?.descricao?.trim() ? equipment.descricao : project.descricao_equipamento ?? allocation.tipo_equipamento_nome_export ?? null,
    status: allocation.status ?? null, deadline: allocation.data_limite ?? null, front_photo_url: null, blocked: allocation.bloqueada === 'sim',
    data_prevista_final: project.data_prevista_final ?? null, data_real_de_entrega: project.data_real_de_entrega ?? null,
    status_pcp: project.status_pcp ?? null,
    cover_photo_url: photos ? cover?.foto_url ?? null : undefined,
    approved_count: approvals.filter(row => row.status === 'aprovado').length, approval_log_count: snapshot.tables.rm_logs_aprovacao?.length ?? 0,
    pending_approval: approvals.some(row => row.status == null || row.status === 'nulo') };
}

export async function loadProjectPage(db: ProjectCacheSql, scope: ProjectCacheScope, query: ProjectPageQuery, offline: boolean): Promise<ProjectPage | null> {
  const args = cellArgs(scope, query.cellId);
  if (await cellIsDenied(db, scope, query.cellId)) return null;
  const denied = new Set((await db.getAllAsync<{ project: string }>('SELECT project FROM local_project_cache_denials WHERE office=? AND actor=? AND cell=?', ...args)).map(row => row.project));
  if (!offline) {
    const stored = await db.getFirstAsync<PayloadRow>('SELECT payload,saved_at FROM local_project_cache_pages WHERE office=? AND actor=? AND cell=? AND query=?', ...args, projectPageKey(query));
    if (!stored) return null;
    const page: ProjectPage = JSON.parse(stored.payload);
    return { ...page, items: page.items.filter(item => !denied.has(item.project_id)) };
  }
  const pages = await db.getAllAsync<PayloadRow>('SELECT payload,saved_at FROM local_project_cache_pages WHERE office=? AND actor=? AND cell=? ORDER BY saved_at DESC,rowid DESC', ...args);
  const sections = await db.getAllAsync<PayloadRow>(`SELECT payload,saved_at FROM local_project_cache_sections
    WHERE office=? AND actor=? AND cell=? AND section='offline' ORDER BY saved_at DESC`, ...args);
  const byProject = new Map<string, { item: ProjectCardSummary; savedAt: number }>();
  let cellName = '';
  for (const stored of pages) {
    const page: ProjectPage = JSON.parse(stored.payload);
    cellName ||= page.cell_name;
    for (const item of page.items) if (!denied.has(item.project_id) && !byProject.has(item.project_id)) byProject.set(item.project_id, { item, savedAt: stored.saved_at });
  }
  for (const stored of sections) {
    const snapshot: ProjectSnapshot = JSON.parse(stored.payload);
    cellName ||= snapshot.cell_name;
    const next = summaryFromSnapshot(snapshot);
    if (!next || denied.has(next.project_id)) continue;
    const existing = byProject.get(next.project_id);
    if (!existing || stored.saved_at > existing.savedAt) byProject.set(next.project_id, {
      item: { ...next, front_photo_url: existing?.item.front_photo_url ?? null, front_thumbnail_url: existing?.item.front_thumbnail_url,
        cover_photo_url: next.cover_photo_url === undefined ? existing?.item.cover_photo_url : next.cover_photo_url }, savedAt: stored.saved_at,
    });
  }
  if (!cellName) return null;
  const items = [...byProject.values()].map(row => row.item).filter(item => matchesProject(item, query));
  return { workshop_id: scope.workshop, operator_id: scope.actor, cell_id: query.cellId, cell_name: cellName,
    mode: 'list', page: query.page, total: items.length, items: items.slice((query.page - 1) * PROJECT_PAGE_SIZE, query.page * PROJECT_PAGE_SIZE) };
}

/** Protect older formats as well as new packages while any original work is unconfirmed. */
export async function pruneProjectCache(db: ProjectCacheSql, scope: ProjectCacheScope, cell: string, project: string) {
  const pending = await db.getFirstAsync(`SELECT 1 WHERE EXISTS(SELECT 1 FROM local_form_drafts WHERE operador_id=? AND status<>'synced')
    OR EXISTS(SELECT 1 FROM local_rpc_outbox o JOIN local_queue_meta m USING(id) WHERE m.actor_id=? AND o.status<>'completed')
    OR EXISTS(SELECT 1 FROM local_meta WHERE (key LIKE ? OR key LIKE ?) AND json_valid(value)
      AND coalesce(json_extract(value,'$.submitted'),0)<>1)`, scope.actor, scope.actor, `action:${scope.actor}:%`, `gallery-draft:${scope.actor}:%`);
  if (pending) return;
  const oldest = await db.getAllAsync<{ cell: string; project: string; bytes: number }>(`SELECT s.cell,s.project,sum(length(CAST(s.payload AS BLOB))) bytes
    FROM local_project_cache_sections s WHERE s.office=? AND s.actor=? AND NOT (s.cell=? AND s.project=?)
    AND NOT EXISTS(SELECT 1 FROM local_project_cache_pins p WHERE p.office=s.office AND p.actor=s.actor AND p.cell=s.cell AND p.project=s.project)
    GROUP BY s.cell,s.project ORDER BY max(s.accessed_at) DESC,s.cell,s.project`, ...projectArgs(scope, cell, project));
  let retainedBytes = 0;
  for (let index = 0; index < oldest.length; index++) {
    const entry = oldest[index];
    retainedBytes += entry.bytes;
    if (index >= 23 || retainedBytes > 32 * 1024 * 1024) {
      await db.runAsync('DELETE FROM local_project_cache_sections WHERE office=? AND actor=? AND cell=? AND project=?', ...projectArgs(scope, entry.cell, entry.project));
    }
  }
}
