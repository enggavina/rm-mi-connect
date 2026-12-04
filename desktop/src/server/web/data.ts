import { displayProjectNumber } from '@/shared/project-number';
import { projectCalendarDay } from '../../shared/project-deadline';
import { projectBusinessDayStart } from '@/shared/project-deadline';
import type { SupabaseClient } from '@supabase/supabase-js';
import { pageNumber, projectSearchTerm, searchTerm, uuid } from './policy';
import type { CorporateCapability } from './sso-policy';
import { editableCatalogKindSchema, type EditableCatalogKind } from './catalog-policy';
import { withFormVersionLabels } from './form-version-labels';
import { projectGalleryFilters, projectPhotoFilters, readProjectGallery, type ProjectGalleryMetadata, type ProjectPhotoFilters } from './project-photo-policy';
import { checkedWorkshopPage, workshopReadCapabilities, type WorkshopRead } from './workshop-read-policy';
import { workshopMediaUrl } from '@/shared/workshop-media';
import { projectLiveVersion, type ProjectLiveTab } from '@/shared/project-live';
import { isNativeWorkshopMedia } from './workshop-media';

// Only explicit, public operational columns enter these DTOs. In particular,
// rm_users never uses select('*') or exposes Auth/credential metadata.
export type WebRow = { id: string; [key: string]: any };
export type WebPage = { rows: WebRow[]; total: number; page: number; pageSize: number };
type ProjectDetail = {
  project: WebRow; client: WebRow | null; equipment: WebRow | null; hasAllocations: boolean;
  allocations: WebRow[]; cells: WebRow[]; records: WebRow[]; forms: WebRow[]; stages: WebRow[];
  comments: WebRow[]; documents: WebRow[]; attachments: WebRow[]; users: WebRow[];
  photos: WebRow[]; photoTotal: number; photoPage: number; photoPageSize: number; photoGallery?: ProjectGalleryMetadata; liveVersion?: string;
};
type RecordDetail = {
  record: WebRow; project: WebRow | null; form: WebRow | null; answers: WebRow[]; questions: WebRow[]; items: WebRow[]; users: WebRow[];
};
export type ProjectFilters = { q?: string; status?: string; client?: string; cell?: string; page?: number | string; mobile_visibility?: string; equipment_type?: string; from?: string; until?: string; due?: string; sort?: string };
export type PlanningFilters = { q?: string; status?: string; cell?: string; page?: number | string };
export type FormFilters = { q?: string; status?: string; page?: number | string };
export type CatalogKind = 'users' | 'cells' | 'types' | 'clients' | 'forms';
export const catalogKinds: CatalogKind[] = ['users', 'cells', 'types', 'clients', 'forms'];

const PROJECT = 'id,numero,nome,cliente_id,cliente_nome_exportacao,tipo_equipamento_id,equipamento_id,descricao_equipamento,contato,proprietario,escopo_abreviado,eventualidades,gestor_responsavel_id,status,status_pcp,nota_fiscal,arquivo_nota_fiscal_url,documento_proposta_url,chegada_do_equipamento,data_prevista_inicio,data_prevista_final,data_contratual,data_renegociada,data_inicio_peritagem,data_fim_peritagem,data_inicio_reparo,data_fim_reparo,data_real_de_entrega,replanejamento_motivo,created_at,updated_at';
const USER = 'id,nome,matricula,cargo,perfil,status,foto_url';
const CLIENT = 'id,codigo,nome,descricao';
const CELL = 'id,codigo,nome,indice,ordem';
const FORM = 'id,titulo,title,descricao,tipo,ativo,usa_aprovacao,updated_at';
const ALLOCATION = 'id,projeto_id,celula_id,numero_projeto,cliente_nome_export,tipo_equipamento_nome_export,status,bloqueada,motivo_bloqueio,motivo_atraso,observacao,visibilidade,retirada,prioridade,indice,posicao,horas_previstas,horas_realizadas,data_inicio,data_limite,data_fim_real,responsavel_id,forms_ids,updated_at';
const RECORD = 'id,projeto_id,numero_projeto_rm,celula_id,form_id,codigo,codigo_text,descricao,status,preenchido,revisado,parecer,data_conclusao,data_revisao,created_by_user_id,identidade_user_id,responsavel_user_id,avaliador_user_id,aprovadores_ids,user_revisao_id,created_at,updated_at';
const ANSWER = 'id,registro_formulario_id,questao_id,titulo_form,indice,enunciado,tag,tipo,dimensoes,resposta,itens,itens_questoes_ids,fotos_urls,assinatura_url,date_inicio,data_fim,hora,revisar,updated_at';
const QUESTION = 'id,form_id,indice,enunciado,subtitulo,tag,tipo,subtipo,dimensoes,obrigatorio';
const ITEM = 'id,form_id,questao_id,indice,descricao';
const PHOTO = 'id,projeto_id,celula_id,celula_projeto_id,categoria_foto,tipo_recebimento,identificador_foto_key,titulo,descricao,legenda,foto_url,numero,selecao_relatorio,created_at,updated_at';
const DOCUMENT = 'id,projeto_id,registro_formulario_id,nome,tipo_documento,arquivo_url,ordem_compilacao,incluir_no_compilado,created_at,updated_at';
const ATTACHMENT = 'id,projeto_id,nome,descricao,arquivo_url,tipo_arquivo,status,data_vencimento,created_by,visivel_cliente,created_at,updated_at';
const ACTIVE = 'status_pcp.not.in.(cancelado,finalizando_para_faturar),status_pcp.is.null';
const queryUnavailable = () => new Error('Não foi possível consultar os dados. Tente novamente.');
function rowArray(value: unknown): value is WebRow[] {
  return Array.isArray(value) && value.every(row => row && uuid.safeParse(row.id).success)
    && new Set(value.map(row => row.id)).size === value.length;
}
export type ProjectReadFilters = ProjectPhotoFilters & { includeDossier?: boolean; includeEquipment?: boolean; liveTab?: ProjectLiveTab };
const catalogs = {
  users: { table: 'rm_users', columns: USER, order: 'nome', search: 'nome,matricula' },
  cells: { table: 'rm_celulas', columns: CELL + ',updated_at', order: 'nome', search: 'nome,codigo' },
  types: { table: 'rm_tipos_equipamento', columns: 'id,nome,sigla,updated_at', order: 'created_at', search: 'nome,sigla' },
  clients: { table: 'rm_clientes', columns: CLIENT + ',updated_at', order: 'nome', search: 'nome,codigo' },
  forms: { table: 'rm_forms', columns: FORM, order: 'titulo', search: 'titulo,descricao' },
} as const;

function checked<T extends { error: { message: string } | null }>(result: T): T {
  if (result.error) throw new Error('Não foi possível consultar os dados. Tente novamente.');
  return result;
}
function ids(values: unknown[]): string[] { return [...new Set(values.filter((v): v is string => typeof v === 'string' && uuid.safeParse(v).success))]; }
/** Read-only presentation: a canonical equipment must point back to this project. */
export function projectEquipmentDisplay(project: WebRow, equipment?: WebRow | null): string | null {
  if (project.equipamento_id && equipment && equipment.id === project.equipamento_id && equipment.projeto_id === project.id &&
    typeof equipment.descricao === 'string' && equipment.descricao.trim()) return equipment.descricao;
  return typeof project.descricao_equipamento === 'string' && project.descricao_equipamento.trim() ? project.descricao_equipamento : null;
}
const MEDIA_ANSWER_TYPES = new Set(['foto', 'foto_antes_depois', 'assinatura', 'imagem', 'imagens']);
function hasMediaReference(value: unknown): boolean {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return typeof text === 'string' && /https?:\/\/|(?:^|[\s"'])\/\/[a-z0-9]|data:image\/|blob:|file:\/\/|content:\/\//i.test(text);
}
function applySearch(query: any, term: string, columns: string[], referencedTable?: string) {
  return term ? query.or(columns.map(column => `${column}.ilike.%${term}%`).join(','), referencedTable ? { referencedTable } : undefined) : query;
}
async function page(query: any, number: unknown, pageSize: number): Promise<WebPage> {
  const current = pageNumber(number);
  const result = checked(await query.range((current - 1) * pageSize, current * pageSize - 1)) as any;
  return { rows: result.data || [], total: result.count ?? 0, page: current, pageSize };
}

/** Injectable RLS client makes pagination and scope testable without Auth secrets. */
export function createWebData(client: SupabaseClient, capabilities?: readonly CorporateCapability[], workshopRead?: WorkshopRead, operationRead?: WorkshopRead) {
  const storageOrigin = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const scopedMedia = (file: unknown) => !!workshopRead || !!operationRead || isNativeWorkshopMedia(file, storageOrigin);
  const allowed = (capability: CorporateCapability) => capabilities === undefined || capabilities.includes(capability);
  const requireCapability = (capability: CorporateCapability) => {
    if (!allowed('em.portal.read') || !allowed(capability)) throw new Error('Acesso não autorizado a esta área.');
  };
  const without = (columns: string, names: string[]) => columns.split(',').filter(column => !names.includes(column)).join(',');
  const projectColumns = allowed('em.documents.read') ? PROJECT : without(PROJECT, ['arquivo_nota_fiscal_url', 'documento_proposta_url']);
  const userColumns = allowed('em.photos.read') ? USER : without(USER, ['foto_url']);
  const answerColumns = allowed('em.photos.read') ? ANSWER : without(ANSWER, ['fotos_urls', 'assinatura_url']);
  async function all(table: string, columns: string, filter?: (query: any) => any, order = 'id'): Promise<WebRow[]> {
    const output: WebRow[] = [];
    for (let offset = 0; offset < 20_000; offset += 500) {
      let query: any = client.from(table).select(columns).order(order, { ascending: true }).order('id', { ascending: true });
      if (filter) query = filter(query);
      const result = checked(await query.range(offset, offset + 499)) as any;
      output.push(...(result.data || []));
      if (!result.data || result.data.length < 500) return output;
    }
    throw new Error('A consulta excedeu o limite desta tela. Restrinja os filtros.');
  }
  async function byIds(table: string, columns: string, values: unknown[]): Promise<WebRow[]> {
    const selected = ids(values), result: WebRow[] = [];
    for (let at = 0; at < selected.length; at += 100) result.push(...await all(table, columns, query => query.in('id', selected.slice(at, at + 100))));
    return result;
  }
  async function one(table: string, columns: string, id: string): Promise<WebRow | null> {
    if (!uuid.safeParse(id).success) return null;
    return (checked(await client.from(table).select(columns).eq('id', id).maybeSingle()) as any).data;
  }
  async function options(set: string): Promise<WebRow[]> {
    const result = checked(await client.from('rm_option_sets').select('option_key,bubble_display,sort_order').eq('option_set_key', set).order('sort_order'));
    return (result.data || []).map(row => ({ ...row, id: row.option_key }));
  }
  async function count(table: string, filter?: (query: any) => any): Promise<number> {
    let query: any = client.from(table).select('id', { count: 'exact', head: true });
    if (filter) query = filter(query);
    return (checked(await query) as any).count ?? 0;
  }
  async function getOverview() {
    requireCapability('em.portal.read');
    const access = { projects: allowed('em.projects.read'), forms: allowed('em.forms.read'), planning: allowed('em.planning.read'), documents: allowed('em.documents.read') };
    const makeTasks = (overdue: WebRow[]): WebRow[] => overdue.map(row => ({
      ...row, kind: 'overdue', title: `Prazo vencido · ${displayProjectNumber(row.numero_projeto) || 'Projeto'}`,
      href: access.projects ? `/projetos/${row.projeto_id}?tab=planejamento` : '/planejamento',
    }));
    if (operationRead) {
      const value = await operationRead('overview', access);
      const count = (key: string, permitted: boolean): number | null => {
        const result = value?.counts?.[key];
        if (permitted ? !Number.isSafeInteger(result) || result < 0 : result !== null) throw queryUnavailable();
        return result;
      };
      const counts = { projects: count('projects', access.projects), activeProjects: count('activeProjects', access.projects),
        overdueProjects: value?.counts?.overdueProjects === undefined ? null : count('overdueProjects', access.projects),
        awaitingReview: count('awaitingReview', access.forms), overdueCells: count('overdueCells', access.planning), documents: count('documents', access.documents) };
      const { recentProjects, recentRecords, overdue } = value;
      if (!rowArray(recentProjects) || !rowArray(recentRecords) || !rowArray(overdue)
        || recentProjects.length > Math.min(8, counts.projects ?? 0) || recentRecords.length > Math.min(8, counts.awaitingReview ?? 0)
        || overdue.length > Math.min(8, counts.overdueCells ?? 0)) throw queryUnavailable();
      return { access, counts, recentProjects, recentRecords, tasks: makeTasks(overdue) };
    }
    const none = { error: null, data: [] };
    const [projects, activeProjects, overdueProjects, awaitingReview, overdueCells, reportCount, attachmentCount, recent, records, overdue] = await Promise.all([
      access.projects ? count('rm_projetos') : null, access.projects ? count('rm_projetos', q => q.is('data_real_de_entrega', null).or(ACTIVE)) : null,
      access.projects ? count('rm_projetos', q => q.is('data_real_de_entrega', null).or(ACTIVE).lt('data_prevista_final', projectBusinessDayStart())) : null,
      access.forms ? count('rm_registros_formulario', q => q.eq('status', 'em_an_lise')) : null,
      access.planning ? count('rm_celulas_projeto', q => q.eq('retirada', false).lt('data_limite', new Date().toISOString()).neq('status', 'finalizado').eq('visibilidade', true)) : null,
      access.documents ? count('rm_documentos') : null, access.documents ? count('rm_docs') : null,
      access.projects ? client.from('rm_projetos').select(projectColumns).order('updated_at', { ascending: false }).order('id').limit(8) : none,
      access.forms ? client.from('rm_registros_formulario').select(RECORD).eq('status', 'em_an_lise').order('updated_at', { ascending: false }).order('id').limit(8) : none,
      access.planning ? client.from('rm_celulas_projeto').select(ALLOCATION).eq('retirada', false).lt('data_limite', new Date().toISOString()).neq('status', 'finalizado').eq('visibilidade', true).order('data_limite').order('id').limit(8) : none,
    ]);
    const recentRows = (checked(recent) as any).data as WebRow[];
    const recentClients = await byIds('rm_clientes', CLIENT, recentRows.map(row => row.cliente_id));
    const recentProjects: WebRow[] = recentRows.map(row => ({ ...row, cliente_nome: recentClients.find(customer => customer.id === row.cliente_id)?.nome || row.cliente_nome_exportacao || null }));
    const recentRecords = (checked(records) as any).data as WebRow[];
    const tasks = makeTasks((checked(overdue) as any).data as WebRow[]);
    return { access, counts: { projects, activeProjects, overdueProjects, awaitingReview, overdueCells, documents: access.documents ? (reportCount ?? 0) + (attachmentCount ?? 0) : null }, recentProjects, recentRecords, tasks };
  }
  async function listProjects(filters: ProjectFilters = {}) {
    requireCapability('em.projects.read');
    if (filters.cell) requireCapability('em.planning.read');
    const visibility = filters.mobile_visibility === 'visible' || filters.mobile_visibility === 'hidden' ? filters.mobile_visibility : null;
    const filterDate = (value?: string) => value?.length === 10 ? projectCalendarDay(value) : null;
    const extra = { type: filters.equipment_type ? uuid.parse(filters.equipment_type) : null,
      from: filterDate(filters.from), until: filterDate(filters.until), due: filterDate(filters.due),
      sort: filters.sort === 'number' || filters.sort === 'deadline' ? filters.sort : null,
    };
    const extraApplied = Object.values(extra).some(value => value !== null);
    if (operationRead) {
      const page = pageNumber(filters.page);
      const result = checkedWorkshopPage(await operationRead('project_list', {
        q: projectSearchTerm(filters.q), status: filters.status || null, client: filters.client ? uuid.parse(filters.client) : null,
        cell: filters.cell ? uuid.parse(filters.cell) : null, page, planning: allowed('em.planning.read'),
        ...(visibility ? { mobile_visibility: visibility } : {}),
        ...(extraApplied ? { extra } : {}),
      }), page, 25);
      if (!rowArray(result.clients) || !rowArray(result.cells) || !Array.isArray(result.statuses)) throw queryUnavailable();
      return { ...result as WebPage, clients: result.clients as WebRow[], cells: result.cells as WebRow[],
        statuses: result.statuses as WebRow[], types: rowArray(result.types) ? result.types as WebRow[] : [] };
    }
    if (filters.mobile_visibility !== undefined || extraApplied) {
      const pageNo = pageNumber(filters.page);
      const [found, clients, cells, statuses] = await Promise.all([
        client.rpc('rm_legacy_project_visibility_list_v1', { p_search: searchTerm(filters.q), p_status: filters.status || null,
          p_client: filters.client ? uuid.parse(filters.client) : null, p_cell: filters.cell ? uuid.parse(filters.cell) : null,
          p_page: pageNo, p_visibility: visibility, p_extra: extra }),
        all('rm_clientes', 'id,nome', undefined, 'nome'), allowed('em.planning.read') ? all('rm_celulas', CELL, undefined, 'nome') : [], options('status_pcp'),
      ]);
      const payload = checked(found).data;
      const result = checkedWorkshopPage(payload, pageNo, 25) as WebPage;
      const names = new Map(clients.map(row => [row.id, row.nome]));
      return { ...result, rows: result.rows.map<WebRow>(row => ({ ...row, cliente_nome: names.get(row.cliente_id) || row.cliente_nome_exportacao })), clients, cells, statuses, types: rowArray(payload.types) ? payload.types as WebRow[] : [] };
    }
    let query: any = client.from('rm_projetos').select(projectColumns + (filters.cell ? ',allocations:rm_celulas_projeto!inner(celula_id,retirada)' : ''), { count: 'exact' });
    query = applySearch(query, projectSearchTerm(filters.q), ['numero', 'nome', 'cliente_nome_exportacao', 'descricao_equipamento']);
    if (filters.status) query = query.eq('status_pcp', filters.status);
    if (filters.client) query = query.eq('cliente_id', uuid.parse(filters.client));
    if (filters.cell) query = query.eq('allocations.celula_id', uuid.parse(filters.cell)).eq('allocations.retirada', false);
    const [result, clients, cells, statuses] = await Promise.all([
      page(query.order('updated_at', { ascending: false }).order('id'), filters.page, 25),
      all('rm_clientes', 'id,nome', undefined, 'nome'), allowed('em.planning.read') ? all('rm_celulas', CELL, undefined, 'nome') : [], options('status_pcp'),
    ]);
    const names = new Map(clients.map(row => [row.id, row.nome]));
    const needingEquipment = result.rows.filter(row => row.equipamento_id);
    const equipmentIds = ids(needingEquipment.map(row => row.equipamento_id));
    const projectIds = ids(needingEquipment.map(row => row.id));
    // At most one page (25) of referenced IDs; always restrict both sides before returning any metadata.
    const equipment = equipmentIds.length && projectIds.length
      ? await all('rm_equipamentos', 'id,projeto_id,descricao', q => q.in('id', equipmentIds).in('projeto_id', projectIds)) : [];
    const equipmentById = new Map(equipment.map(row => [row.id, row]));
    result.rows = result.rows.map(row => ({ ...row, cliente_nome: names.get(row.cliente_id) || row.cliente_nome_exportacao || null,
      descricao_equipamento_exibicao: projectEquipmentDisplay(row, equipmentById.get(row.equipamento_id)) }));
    return { ...result, clients, cells, statuses, types: [] as WebRow[] };
  }
  async function getProject(id: string, filters: ProjectReadFilters = {}): Promise<ProjectDetail | null> {
    requireCapability('em.projects.read');
    if (!uuid.safeParse(id).success) return null;
    const photoFilters = projectPhotoFilters(filters);
    const gallery = filters.gallery && allowed('em.photos.read') ? projectGalleryFilters(filters) : null;
    if (operationRead) {
      const planning = allowed('em.planning.read');
      const tab = filters.liveTab;
      const args = {
        id: id.toLowerCase(), planning, forms: allowed('em.forms.read'), photos: allowed('em.photos.read'),
        history: allowed('em.history.read'), documents: allowed('em.documents.read'), equipment: filters.includeEquipment !== false,
        dossier: filters.includeDossier !== false, edit: !allowed('em.planning.read') && allowed('em.projects.manage'),
        photo_page: pageNumber(filters.photoPage), selected_only: photoFilters.selectedOnly, selected_first: photoFilters.selectedFirst,
        ...(gallery ? { gallery } : {}),
        ...(tab && workshopReadCapabilities('project_live', { tab, planning }).every(allowed) ? { live_tab: tab } : {}),
      };
      const value = await operationRead('project_detail', args);
      if (value === null) return null;
      if (!value || value.complete !== true || value.project?.id !== args.id || typeof value.hasAllocations !== 'boolean'
        || value.client !== null && (!uuid.safeParse(value.client?.id).success || value.client.id !== value.project.cliente_id)
        || value.equipment !== null && (!args.equipment || value.equipment?.id !== value.project.equipamento_id || value.equipment.projeto_id !== args.id)
        || !args.documents && (Object.hasOwn(value.project, 'arquivo_nota_fiscal_url') || Object.hasOwn(value.project, 'documento_proposta_url'))
        || ['allocations', 'cells', 'forms', 'records', 'stages', 'comments', 'photos', 'documents', 'attachments', 'users']
          .some(key => !rowArray(value[key]))
        || !args.planning && value.allocations.length || !args.planning && !args.edit && value.hasAllocations
        || args.planning && value.hasAllocations !== (value.allocations.length > 0)
        || !args.planning && !args.history && value.cells.length || !args.forms && (value.records.length || value.forms.length)
        || !args.history && value.stages.length || (!args.history || !args.dossier) && value.comments.length
        || (!args.documents || !args.dossier) && (value.documents.length || value.attachments.length)
        || !args.photos && (value.photos.length || value.photoTotal)
        || !Number.isSafeInteger(value.photoTotal) || value.photoTotal < 0 || value.photoPage !== args.photo_page || value.photoPageSize !== 24
        || value.photos.length !== Math.min(24, Math.max(0, value.photoTotal - (value.photoPage - 1) * 24))
        || ['allocations', 'records', 'stages', 'comments', 'photos', 'documents', 'attachments']
          .some(key => value[key].some((row: WebRow) => row.projeto_id !== args.id))) throw queryUnavailable();
      const gallerySnapshot = gallery ? readProjectGallery(value, args.id, args.photo_page) : null;
      const { project, client: customer, equipment, allocations, hasAllocations, cells, forms, records, stages, comments,
        photos, photoTotal, photoPage, photoPageSize, documents, attachments, users } = value as ProjectDetail;
      return { project: { ...project, descricao_equipamento_exibicao: projectEquipmentDisplay(project, equipment) },
        client: customer, equipment, allocations, hasAllocations, cells, forms, records, stages, comments, documents, attachments, users,
        ...(gallerySnapshot ? { photoGallery: gallerySnapshot.photoGallery } : {}),
        ...(args.live_tab ? { liveVersion: projectLiveVersion(value.liveVersion) } : {}),
        photos: photos.map((photo: WebRow) => ({ ...photo, foto_url: workshopMediaUrl(photo.id, 'project_photo') })), photoTotal, photoPage, photoPageSize };
    }
    const project = await one('rm_projetos', projectColumns, id);
    if (!project) return null;
    const projectPictures = async (): Promise<WebPage & { photoGallery?: ProjectGalleryMetadata }> => {
      if (gallery) {
        const pageNo = pageNumber(filters.photoPage);
        const { data, error } = await client.rpc('rm_web_legacy_project_gallery_v1', {
          p_project: id, p_page: pageNo, p_selected: photoFilters.selectedOnly, p_filters: gallery,
        });
        if (error || !data) throw queryUnavailable();
        const result = readProjectGallery(data, id.toLowerCase(), pageNo);
        return { rows: result.photos, total: result.photoTotal, page: pageNo, pageSize: 24, photoGallery: result.photoGallery };
      }
      let query = client.from('rm_fotos').select(PHOTO, { count: 'exact' }).eq('projeto_id', id).eq('lixeira', false).not('foto_url', 'is', null).neq('foto_url', '');
      if (photoFilters.selectedOnly) query = query.eq('selecao_relatorio', true);
      if (photoFilters.selectedFirst) query = query.order('selecao_relatorio', { ascending: false });
      return page(query.order('numero').order('id'), filters.photoPage, 24);
    };
    const [customers, equipmentRows, allocations, cells, records, stages, comments, pictures, documents, attachments] = await Promise.all([
      byIds('rm_clientes', CLIENT, [project.cliente_id]),
      filters.includeEquipment !== false ? all('rm_equipamentos', 'id,projeto_id,tipo_equipamento_id,descricao,placa_motor,fabricante,modelo,numero_serie,potencia,tensao_estator,corrente_estator,rotacao,frequencia,classe_isolamento,grau_ip,forma,regime,peso,ligacao,certificado,norma,updated_at', q => q.eq('projeto_id', id)) : [],
      allowed('em.planning.read') ? all('rm_celulas_projeto', ALLOCATION, q => q.eq('projeto_id', id), 'posicao') : [],
      allowed('em.planning.read') || allowed('em.history.read') ? all('rm_celulas', CELL, undefined, 'indice') : [],
      allowed('em.forms.read') ? all('rm_registros_formulario', RECORD, q => q.eq('projeto_id', id), 'created_at') : [],
      allowed('em.history.read') ? all('rm_aprovacoes_etapas', 'id,projeto_id,celula_projeto_id,celula_origem_id,celula_destino_id,status,status_cel_proj,aprovador_id,aprovado_por_id,data_aprovacao,updated_at,ativo', q => q.eq('projeto_id', id)) : [],
      filters.includeDossier !== false && allowed('em.history.read') ? all('rm_comentarios', 'id,projeto_id,celula_id,cadastrado_por_id,evento,created_at', q => q.eq('projeto_id', id), 'created_at') : [],
      allowed('em.photos.read') ? projectPictures() : { rows: [], total: 0, page: 1, pageSize: 24, photoGallery: undefined },
      filters.includeDossier !== false && allowed('em.documents.read') ? all('rm_documentos', DOCUMENT, q => q.eq('projeto_id', id), 'ordem_compilacao') : [], filters.includeDossier !== false && allowed('em.documents.read') ? all('rm_docs', ATTACHMENT, q => q.eq('projeto_id', id), 'nome') : [],
    ]);
    const [forms, users] = await Promise.all([
      allowed('em.forms.read') ? byIds('rm_forms', FORM, [...allocations.flatMap(row => row.forms_ids || []), ...records.map(row => row.form_id)]) : [],
      byIds('rm_users', userColumns, [...records.flatMap(row => [row.identidade_user_id, row.created_by_user_id, row.responsavel_user_id, row.avaliador_user_id, row.user_revisao_id]), ...comments.map(row => row.cadastrado_por_id), ...attachments.map(row => row.created_by), ...stages.flatMap(row => [row.aprovador_id, row.aprovado_por_id]), ...allocations.map(row => row.responsavel_id)]),
    ]);
    const hasAllocations = allocations.length > 0 || (!allowed('em.planning.read') && allowed('em.projects.manage') && await count('rm_celulas_projeto', q => q.eq('projeto_id', id)) > 0);
    const equipment = equipmentRows.find(row => row.id === project.equipamento_id && row.projeto_id === project.id) || null;
    const displayProject: WebRow = { ...project, descricao_equipamento_exibicao: projectEquipmentDisplay(project, equipment) };
    return { project: displayProject, client: customers[0] || null, equipment,
      allocations, hasAllocations, cells, forms: await withFormVersionLabels(client, forms), records, stages, comments, users,
      photos: pictures.rows.map<WebRow>(photo => scopedMedia(photo.foto_url) ? { ...photo, foto_url: workshopMediaUrl(photo.id, 'project_photo') } : photo),
      photoTotal: pictures.total, photoPage: pictures.page, photoPageSize: pictures.pageSize, photoGallery: pictures.photoGallery, documents, attachments };
  }
  async function getRecord(id: string) {
    requireCapability('em.forms.read');
    if (!uuid.safeParse(id).success) return null;
    const source = operationRead ? await workshopRecord(operationRead, id.toLowerCase()) : await legacyRecord(id);
    if (!source) return null;
    const { record, project, form, answers, questions, items, users } = source;
    const visibleAnswers = answers.map(answer => {
      if (allowed('em.photos.read')) {
        const photos: unknown[] = Array.isArray(answer.fotos_urls) ? answer.fotos_urls : [];
        if (!workshopRead && !operationRead && !photos.some(scopedMedia) && !scopedMedia(answer.assinatura_url)) return answer;
        return { ...answer,
          fotos_urls: photos.map((file, index) => typeof file === 'string' && file ? scopedMedia(file) ? workshopMediaUrl(answer.id, 'answer_photo', index) : file : null),
          assinatura_url: answer.assinatura_url && scopedMedia(answer.assinatura_url) ? workshopMediaUrl(answer.id, 'answer_signature') : answer.assinatura_url || null };
      }
      const type = answer.tipo ?? questions.find(question => question.id === answer.questao_id)?.tipo;
      if (MEDIA_ANSWER_TYPES.has(type) || hasMediaReference(answer.resposta) || hasMediaReference(answer.itens)) {
        return { ...answer, resposta: null, itens: [], itens_questoes_ids: [], media_restricted: true };
      }
      return answer;
    });
    return { record, project, form, answers: visibleAnswers, questions, items, users };
  }
  async function workshopRecord(read: WorkshopRead, id: string): Promise<RecordDetail | null> {
    const args = { id, projects: allowed('em.projects.read'),
      documents: allowed('em.projects.read') && allowed('em.documents.read'), photos: allowed('em.photos.read') };
    const value = await read('form_record_detail', args);
    if (value === null) return null;
    if (!value || value.complete !== true || value.record?.id !== id || !uuid.safeParse(value.record.projeto_id).success
      || !uuid.safeParse(value.record.form_id).success || value.form?.id !== value.record.form_id
      || (args.projects ? value.project?.id !== value.record.projeto_id : value.project !== null)
      || ['answers', 'questions', 'items', 'users'].some(key => !rowArray(value[key]))
      || !args.documents && value.project && (Object.hasOwn(value.project, 'arquivo_nota_fiscal_url') || Object.hasOwn(value.project, 'documento_proposta_url'))
      || value.answers.some((row: WebRow) => row.registro_formulario_id !== id
        || !args.photos && (Object.hasOwn(row, 'fotos_urls') || Object.hasOwn(row, 'assinatura_url')))
      || ['questions', 'items'].some(key => value[key].some((row: WebRow) => row.form_id !== value.record.form_id))) throw queryUnavailable();
    return value as RecordDetail;
  }
  async function legacyRecord(id: string) {
    const record = await one('rm_registros_formulario', RECORD, id);
    if (!record) return null;
    const [project, form, answers, questions, items, users] = await Promise.all([
      allowed('em.projects.read') ? one('rm_projetos', projectColumns, record.projeto_id) : null, one('rm_forms', FORM, record.form_id),
      all('rm_respostas', answerColumns, q => q.eq('registro_formulario_id', id), 'indice'),
      all('rm_questoes', QUESTION, q => q.eq('form_id', record.form_id), 'indice'),
      all('rm_itens_questoes', ITEM, q => q.eq('form_id', record.form_id), 'indice'),
      byIds('rm_users', userColumns, [record.identidade_user_id, record.created_by_user_id, record.responsavel_user_id, record.avaliador_user_id, record.user_revisao_id]),
    ]);
    return { record, project, form: form ? (await withFormVersionLabels(client, [form]))[0] : null, answers, questions, items, users };
  }
  async function listPlanning(filters: PlanningFilters = {}) {
    requireCapability('em.planning.read');
    const read = operationRead ?? workshopRead;
    if (read) {
      const page = pageNumber(filters.page);
      const result = checkedWorkshopPage(await read('planning_list', {
        q: projectSearchTerm(filters.q), status: filters.status || null, cell: filters.cell ? uuid.parse(filters.cell) : null,
        page, project_details: allowed('em.projects.read'),
      }), page, 50);
      if (!rowArray(result.projects) || !rowArray(result.cells) || !Array.isArray(result.statuses)) throw queryUnavailable();
      return result as WebPage & { projects: WebRow[]; cells: WebRow[]; statuses: WebRow[] };
    }
    let query: any = client.from('rm_celulas_projeto').select(ALLOCATION + (allowed('em.projects.read') ? ',project:rm_projetos!inner(id,numero,nome,status_pcp,data_real_de_entrega,cliente_nome_exportacao)' : ''), { count: 'exact' }).eq('retirada', false);
    if (filters.cell) query = query.eq('celula_id', uuid.parse(filters.cell));
    if (filters.status) query = query.eq('status', filters.status);
    const term = projectSearchTerm(filters.q);
    query = allowed('em.projects.read') ? applySearch(query, term, ['numero', 'nome', 'cliente_nome_exportacao'], 'project') : applySearch(query, term, ['numero_projeto', 'cliente_nome_export']);
    const [result, projects, cells, statuses] = await Promise.all([
      page(query.order('posicao').order('id'), filters.page, 50),
      allowed('em.projects.read') ? all('rm_projetos', 'id,numero,nome,status_pcp,data_real_de_entrega', undefined, 'numero') : [], all('rm_celulas', CELL, undefined, 'nome'), options('status_cel_proj'),
    ]);
    return { ...result, projects, cells, statuses };
  }
  async function listForms(filters: FormFilters = {}): Promise<WebPage & { forms: WebRow[]; projects: WebRow[]; statuses: WebRow[] }> {
    requireCapability('em.forms.read');
    if (operationRead) {
      const current = pageNumber(filters.page);
      const showProject = allowed('em.projects.read');
      const [value, statuses] = await Promise.all([operationRead('form_record_list', {
        page: current, project_details: showProject, q: projectSearchTerm(filters.q), status: filters.status?.slice(0, 64) || null,
      }), options('status_registro0')]);
      const result = checkedWorkshopPage(value, current, 25);
      if (!rowArray(result.forms) || !rowArray(result.projects) || (!showProject && result.projects.length)) throw queryUnavailable();
      const formIds = new Set(result.forms.map((row: WebRow) => row.id));
      const projectIds = new Set(result.projects.map((row: WebRow) => row.id));
      if (!result.rows.every((row: WebRow) => formIds.has(row.form_id) && (!showProject || projectIds.has(row.projeto_id)))) throw queryUnavailable();
      return { ...result, forms: await withFormVersionLabels(client, result.forms), statuses };
    }
    let query: any = client.from('rm_registros_formulario').select(RECORD, { count: 'exact' });
    if (filters.status) query = query.eq('status', filters.status);
    query = applySearch(query, projectSearchTerm(filters.q), ['numero_projeto_rm', 'codigo_text', 'descricao']);
    const [result, forms, projects, statuses] = await Promise.all([
      page(query.order('updated_at', { ascending: false }).order('id'), filters.page, 25), all('rm_forms', FORM, undefined, 'titulo'),
      allowed('em.projects.read') ? all('rm_projetos', 'id,numero,nome', undefined, 'numero') : [], options('status_registro0'),
    ]);
    return { ...result, forms: await withFormVersionLabels(client, forms), projects, statuses };
  }
  async function getCatalogs(filters: { kind?: string; q?: string; page?: number | string } = {}) {
    requireCapability('em.catalogs.read');
    const kind: CatalogKind = catalogKinds.includes(filters.kind as CatalogKind) ? filters.kind as CatalogKind : 'clients';
    if (workshopRead) {
      const current = pageNumber(filters.page);
      const query = { q: searchTerm(filters.q), page: current };
      const raw = kind === 'users' ? await workshopRead('workshop_team', query) : await workshopRead('catalog_list', { ...query, kind });
      const result = checkedWorkshopPage(raw, current, 50) as WebPage;
      return { ...result, kind, kinds: catalogKinds };
    }
    const catalog = catalogs[kind];
    let query: any = client.from(catalog.table).select(kind === 'users' ? userColumns : catalog.columns, { count: 'exact' });
    query = applySearch(query, searchTerm(filters.q), catalog.search.split(','));
    const result = await page(query.order(catalog.order).order('id'), filters.page, 50);
    return { ...result, rows: kind === 'forms' ? await withFormVersionLabels(client, result.rows) : result.rows, kind, kinds: catalogKinds };
  }
  async function editorChoices(scope: 'project' | 'planning' = 'project') {
    requireCapability(scope === 'project' ? 'em.projects.manage' : 'em.planning.manage');
    if (workshopRead) {
      const [choices, users, statuses] = await Promise.all([
        workshopRead('root_edit_choices', { scope }),
        workshopRead('assignment_people', { purpose: scope }),
        scope === 'project' ? options('status_pcp') : [],
      ]);
      if (!rowArray(choices?.clients) || !rowArray(choices?.types) || !rowArray(choices?.forms) || !rowArray(users)) throw queryUnavailable();
      return { clients: choices.clients as WebRow[], types: choices.types as WebRow[], users: users as WebRow[],
        forms: await withFormVersionLabels(client, choices.forms), statuses };
    }
    const [clients, types, users, forms, statuses] = await Promise.all([
      scope === 'project' ? all('rm_clientes', 'id,nome', undefined, 'nome') : [],
      scope === 'project' ? all('rm_tipos_equipamento', 'id,nome,sigla', undefined, 'nome') : [],
      all('rm_users', 'id,nome,status', undefined, 'nome'),
      scope === 'planning' ? all('rm_forms', 'id,titulo,ativo', undefined, 'titulo') : [],
      scope === 'project' ? options('status_pcp') : [],
    ]);
    if (!rowArray(users)) throw queryUnavailable();
    return { clients, types, users, forms: await withFormVersionLabels(client, forms), statuses };
  }
  async function getCatalogEntry(kind: EditableCatalogKind, id: string) {
    requireCapability('em.catalogs.manage');
    if (!editableCatalogKindSchema.safeParse(kind).success) return null;
    if (workshopRead) {
      if (!uuid.safeParse(id).success) return null;
      const result = await workshopRead('catalog_entry', { kind, id });
      if (result !== null && result?.id !== id) throw new Error('O cadastro retornado não pôde ser validado.');
      return result as WebRow | null;
    }
    const catalog = catalogs[kind];
    return one(catalog.table, catalog.columns, id);
  }
  return { getOverview, listProjects, getProject, getRecord, listPlanning, listForms, getCatalogs, getCatalogEntry, editorChoices };
}

async function data(capability: CorporateCapability) {
  const { requireWebUser } = await import('./auth'); const session = await requireWebUser(capability);
  const { ssoWorkshopRead } = await import('./sso-bridge');
  const { readWorkshopOperations } = await import('./workshop-operation-reader');
  const operationRead = ['em.projects.read', 'em.planning.read', 'em.forms.read', 'em.portal.read'].includes(capability)
    ? await readWorkshopOperations(session) : undefined;
  return createWebData(session.client, session.sso?.capabilities, session.sso ? ssoWorkshopRead(session.sso, session.client) : undefined, operationRead);
}
export async function getOverview() { return (await data('em.portal.read')).getOverview(); }
export async function listProjects(filters: ProjectFilters = {}) { return (await data('em.projects.read')).listProjects(filters); }
export async function getProject(id: string, filters: ProjectReadFilters = {}) { return (await data('em.projects.read')).getProject(id, filters); }
export async function getRecord(id: string) { return (await data('em.forms.read')).getRecord(id); }
export async function listPlanning(filters: PlanningFilters = {}) { return (await data('em.planning.read')).listPlanning(filters); }
export async function listForms(filters: FormFilters = {}) { return (await data('em.forms.read')).listForms(filters); }
export async function getCatalogs(filters: { kind?: string; q?: string; page?: number | string } = {}) { return (await data('em.catalogs.read')).getCatalogs(filters); }
export async function getCatalogEntry(kind: EditableCatalogKind, id: string) {
  const { requireWebUser } = await import('./auth');
  const session = await requireWebUser('em.catalogs.manage');
  if (session.profile.perfil !== 'administrador') { const { redirect } = await import('next/navigation'); redirect('/acesso?motivo=permissao'); }
  const { ssoWorkshopRead } = await import('./sso-bridge');
  return createWebData(session.client, session.sso?.capabilities, session.sso ? ssoWorkshopRead(session.sso, session.client) : undefined).getCatalogEntry(kind, id);
}
