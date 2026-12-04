import { projectNumberSearch } from '@/shared/project-number';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { after } from 'next/server';
import { z } from 'zod';
import { required } from '../config';
import { createWorkshopContextReader, EM_IDENTITY_ISSUER, WorkshopContextError } from '../web/workshop-context';
import { resolveWorkshopArchive, resolveWorkshopMedia, workshopMediaMatch } from '../web/workshop-media';
import { storeImmutableDocument } from '../web/project-dossier-storage';
import { confirmsMutationResult, confirmsReceivingResult, OPERATION_COOKIE, type OperationSelection } from './policy';
import { createOperationService } from './service';
import { nativeMediaReceipt, type NativeMediaUpload } from './media-upload-policy';
import { checkedProjectResult, type NativeProjectCover, type NativeProjectSelection, type OperationProjectPage } from './project-cache';
import { operationCellCatalogPage, type OperationCell } from './browser-catalog';
import { approvalsTimeline, commentTarget, commentTimeline, confirmedComment, issueCommentProof, matchesCommentProof,
  type CommentSubmission } from './project-activity';
import { cellStatusRequirements, confirmsCellStatus, issueStatusProof, readStatusProof, type CellStatusSubmission } from './cell-status';
import { cellWorkReason, operationProjectInformation, operationProjectSummary, projectText, readProjectContext } from './project-information';
import { projectDocuments, projectGallery, requiredProjectPhotoSlots, type GalleryType } from './project-library';
import { browserPhotoUpload, confirmedBrowserPhoto, issuePhotoProof, openPhotoProof, readBrowserPhotoRequest } from './browser-photo';
import { confirmedExecution, executionEntry, matchesExecutionProof, type ExecutionPath, type ExecutionSubmission } from './project-execution';
import { confirmedStageApproval, readStageApprovalProof, stageApprovalEntry, summaryFormCounts, type StageApprovalSubmission } from './stage-approvals';
import { confirmedFormRevision, entryFormProof, formModel, formRecord, matchesRevisionProof, operationFormCatalog, operationFormEntry,
  operationFormRecord, prepareFormRevision, recordMedia, type FormModelPath, type FormRecordPath, type FormRevisionSubmission } from './form-records';
import { checksFormAssets, confirmedEvidenceForm, formMediaUpload, issueFormAssetReceipt, openFormPlan, operationForForm,
  prepareFormEvidence, preparedFormPayload, type ProposedForm } from './form-evidence';
import { attachmentSignatureMatches } from '../web/project-dossier-policy';
import { issueReceivingOpening, openReceivingPlan, prepareReceivingPlan, readReceivingDraftFields, readReceivingOpening,
  receivingChoice, receivingDraft, receivingDraftMedia, receivingPayload, receivingProject, receivingSnapshot, receivingUpload,
  type ProposedReceiving, type ReceivingLookup } from './receiving-plan';

function operationClient(privileged = false, token?: string) {
  const url = required('SUPABASE_URL');
  if (`${url}/auth/v1` !== EM_IDENTITY_ISSUER) throw new Error('Serviço operacional indisponível.');
  return createClient(url, required(privileged ? 'EM_SSO_BRIDGE_SERVICE_ROLE_KEY' : 'SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) }),
    },
  });
}

export async function resolveReceivingEmailPhoto(token: string, kind: 'equipment' | 'invoice' = 'equipment'): Promise<string | null> {
  const rpc = kind === 'invoice' ? 'rm_resolve_receiving_email_invoice_v1' : 'rm_resolve_receiving_email_photo_v1';
  const { data, error } = await operationClient(true).rpc(rpc, { p_token: token });
  if (error) throw new Error('Foto do recebimento indisponível.');
  return typeof data === 'string' ? data : null;
}

export const operationService = createOperationService({
  async signIn(email, password) {
    const { data, error } = await operationClient().auth.signInWithPassword({ email, password });
    if (error) {
      if ([400, 401, 403, 422, 429].includes(error.status ?? 0)) return null;
      throw new Error('Autenticação operacional indisponível.');
    }
    return data.session?.access_token ?? null;
  },
  async verify(token) {
    const { data, error } = await operationClient().auth.getUser(token);
    if (error && ![400, 401, 403, 422].includes(error.status ?? 0)) throw new Error('Autenticação operacional indisponível.');
    return !error && data.user ? {
      id: data.user.id, requiresMfa: (data.user.factors ?? []).some(factor => factor.status === 'verified'),
    } : null;
  },
  async identify(token, matricula, password) {
    return await operationClient(false, token).rpc('rm_authenticate_operator_v1', {
      p_matricula: matricula, p_palavra_chave: password, p_local: 'EM Operacional Web',
    });
  },
  async readIdentity(args) {
    return await operationClient(true).rpc('rm_online_operator_identity_v1', args);
  },
  async readWorkshop(identity, expiresAt) {
    return await createWorkshopContextReader().readMobile(identity, expiresAt, required('EM_WORKSHOP_CONTEXT_TOKEN'));
  },
  async readData(args) {
    const rpc = 'p_form_id' in args ? 'rm_online_operation_form_entry_v1' : 'rm_online_operation_read_v1';
    return await operationClient(true).rpc(rpc, args);
  },
  async writeForm(args) {
    return await operationClient(true).rpc('rm_online_operation_submit_form_v1', args);
  },
  observeAndroid(args) {
    after(async () => {
      try {
        const { error } = await operationClient(true).rpc('rm_observe_mobile_workshop_android_v1', args);
        if (error) console.warn('Não foi possível registrar a versão Android confirmada.');
      } catch {
        console.warn('Não foi possível registrar a versão Android confirmada.');
      }
    });
  },
  async signOut(token) {
    const { error } = await operationClient().auth.admin.signOut(token, 'local');
    if (error) throw new Error('Encerramento operacional indisponível.');
  },
});

export async function loadOperation(selection: OperationSelection = {}) {
  return operationService.load((await cookies()).get(OPERATION_COOKIE)?.value, selection);
}

type BrowserAuthority = Awaited<ReturnType<typeof operationService.authorizeBrowserOperation>>;
type OperationScope = BrowserAuthority['scope'];
export type BrowserOperationResult<T> =
  | { status: 'session' | 'forbidden' | 'unavailable' | 'missing' }
  | { status: 'ok'; data: T; workshop: { name: string; code: string }; operatorName: string };

async function browserAuthority() {
  return operationService.authorizeBrowserOperation((await cookies()).get(OPERATION_COOKIE)?.value);
}

async function readBrowserOperation<T>(read: (scope: OperationScope, deviceToken: string) => Promise<T | null>): Promise<BrowserOperationResult<T>> {
  try {
    const { scope, operatorName, deviceToken } = await browserAuthority();
    const { code, name } = scope.p_workshop_context.workshop;
    const data = await read(scope, deviceToken);
    return data === null ? { status: 'missing' } : { status: 'ok', data, workshop: { code, name }, operatorName };
  } catch (error) {
    if (error instanceof WorkshopContextError) {
      if (error.status === 401) return { status: 'session' };
      if (error.status === 403) return { status: 'forbidden' };
    }
    return { status: 'unavailable' };
  }
}

function checkCatalogError(error: { code?: string }): never {
  if (error.code === '28000') throw new WorkshopContextError('WORKSHOP_UNAUTHORIZED');
  if (error.code === '42501' || error.code === 'PT403') throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
  throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
}

export async function loadBrowserOperationCells(): Promise<BrowserOperationResult<OperationCell[]>> {
  return readBrowserOperation(async scope => {
    let after: OperationCell | undefined;
    const cells = new Map<string, OperationCell>();
    while (true) {
      const reply = await readOperationCatalog(scope, 'rm_celulas', after ? { at: after.updated_at, id: after.id } : null, false);
      if (reply.error) checkCatalogError(reply.error);
      const page = operationCellCatalogPage.parse(reply.data);
      if (page.workshop_id !== scope.p_workshop_context.workshop.id || (!page.complete && page.rows.length !== 250)) {
        throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
      }
      for (const cell of page.rows) {
        if (cells.has(cell.id)) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
        cells.set(cell.id, cell);
      }
      if (page.complete) break;
      after = page.rows.at(-1);
    }
    return [...cells.values()].sort((a, b) => (a.ordem ?? Infinity) - (b.ordem ?? Infinity)
      || (a.indice ?? Infinity) - (b.indice ?? Infinity) || a.id.localeCompare(b.id));
  });
}

export async function loadBrowserOperationProjects(selection: NativeProjectSelection & { mode: 'list' }): Promise<BrowserOperationResult<OperationProjectPage>> {
  return readBrowserOperation(scope => readProjectList(scope, selection));
}

async function readProjectList(scope: OperationScope, selection: NativeProjectSelection & { mode: 'list' }) {
  const reply = await readOperationProjects(scope, selection);
  if (reply.error) checkCatalogError(reply.error);
  if (reply.data === null) return null;
  const parsed = checkedProjectResult(reply.data, selection);
  if (parsed?.mode !== 'list') throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
  return parsed;
}

type ActivityPath = { cellId: string; projectId: string };
async function readProjectSection(scope: OperationScope, path: ActivityPath, mode: 'project' | 'comments' | 'forms' | 'gallery' | 'documents') {
  const selection = { ...path, mode };
  const reply = await readOperationProjects(scope, selection);
  if (reply.error) checkCatalogError(reply.error);
  if (reply.data === null) return null;
  const result = checkedProjectResult(reply.data, selection);
  if (result?.mode !== mode || result.unchanged) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
  return result;
}

function operationActor(scope: OperationScope) {
  const { workshop, principals } = scope.p_workshop_context;
  const operator = principals.find(principal => principal.kind === 'operator')?.subject;
  if (!operator) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
  return { device: scope.p_auth_user_id, operator, workshop: workshop.id };
}

function allocationScope(scope: OperationScope, cell: string, project: string) {
  return { ...operationActor(scope), cell, project };
}

export async function loadBrowserProjectApprovals(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const result = await readProjectSection(scope, path, 'project');
    return result && approvalsTimeline(result.tables, result.cell_id, result.project_id);
  });
}

export function loadBrowserStageApprovals(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const target = allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase());
    const { data, error } = await operationClient(true).rpc('rm_online_stage_approvals_v1', {
      ...scope, p_cell_id: target.cell, p_project_id: target.project,
    });
    if (error) checkCatalogError(error);
    return data === null ? null : stageApprovalEntry(data, target);
  });
}

async function readBrowserFormCounts(scope: OperationScope, path: ActivityPath) {
  const target = allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase());
  const { data, error } = await operationClient(true).rpc('rm_online_stage_approvals_v1', {
    ...scope, p_cell_id: target.cell, p_project_id: target.project, p_summary: true,
  });
  if (error) checkCatalogError(error);
  return data === null ? null : summaryFormCounts(data, target);
}

export function submitBrowserStageApproval(path: ActivityPath, input: StageApprovalSubmission) {
  return readBrowserOperation(async (scope, token) => {
    const target = allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase());
    const proof = readStageApprovalProof(input, target);
    if (!proof) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    const movement = proof.movementVersions?.[input.action];
    if (!movement) return { status: 'changed' as const };
    const reply = await sendWorkshopMutation(scope, token, input.protocol, 'rm_transition_stage_approval_v1', {
      p_aprovacao_etapa_id: proof.stage, p_acao: input.action, p_observacao: input.note, p_expected_movement: movement,
    }, { cell: target.cell, project: target.project, allocation: proof.allocation });
    if (reply.error?.code === 'P0002' || reply.error?.code === 'PT410') return null;
    if (reply.error?.code === 'PT412') return { status: 'changed' as const };
    if (reply.error?.code === 'PT409' || reply.error?.code === '23505') return { status: 'conflict' as const };
    if (reply.error?.code === '22023') return { status: 'invalid' as const };
    if (reply.error) checkCatalogError(reply.error);
    const receipt = confirmedStageApproval(reply.data, input, target.project);
    if (!receipt) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, receipt };
  });
}

export function loadBrowserProjectSummary(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const optional = (error: unknown) => {
      if (error instanceof WorkshopContextError && error.status === 503) return null;
      throw error;
    };
    const [detail, gallery, forms] = await Promise.all([readProjectSection(scope, path, 'project'),
      readProjectSection(scope, path, 'gallery').catch(optional), readBrowserFormCounts(scope, path).catch(optional)]);
    if (!detail) return null;
    const photos = gallery ? projectGallery(gallery) : null;
    return { ...operationProjectSummary(detail), ...(forms ?? { revisions: null }),
      photoProgress: photos && { required: photos.required, confirmed: photos.confirmed, total: photos.photos.length } };
  });
}

export function loadBrowserProjectInformation(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'project');
    return detail && operationProjectInformation(detail);
  });
}

export function loadBrowserFormCatalog(path: ActivityPath, peritagemOnly: boolean) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'forms');
    return detail && operationFormCatalog(detail, peritagemOnly);
  });
}

export function loadBrowserFormEntry(path: FormModelPath) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'forms');
    const form = path.formId.toLowerCase();
    const data = detail && formModel(detail, form);
    if (!detail || !data) return null;
    if (data.submittedRecordId) return {
      submittedRecordId: data.submittedRecordId,
      peritagem: operationFormCatalog(detail, true).models.some(model => model.id === form),
    };
    return operationFormEntry(detail, data, { ...allocationScope(scope, detail.cell_id, detail.project_id), form });
  });
}

export function prepareBrowserForm(input: ProposedForm) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, input, 'forms');
    if (!detail) return null;
    const form = input.formId.toLowerCase();
    const actor = operationActor(scope);
    const target = { ...actor, cell: detail.cell_id, project: detail.project_id };
    const revision = input.recordId ? formRecord(detail, input.recordId.toLowerCase()) : null;
    const model = input.recordId ? revision : formModel(detail, form);
    if (!model || model.model.id !== form) return null;
    if (revision) {
      if (!matchesRevisionProof(input.proof, { ...target, record: revision.record.id }, revision)) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    } else {
      const proof = entryFormProof(input.proof, { ...target, form }, model, detail);
      if (proof === 'forbidden') throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
      if (proof === 'changed') return { status: 'changed' as const };
    }
    if (model.blocked || (revision ? revision.record.status !== 'direcionado' : model.model.ativo !== true)) return { status: 'changed' as const };
    const ticket = prepareFormEvidence(detail, model, input, actor);
    return ticket ? { status: 'ok' as const, plan: ticket } : { status: 'invalid' as const };
  });
}

export function uploadBrowserFormMedia(read: () => Promise<{ plan: string; asset: string; file: File } | null>) {
  return readBrowserOperation(async () => {
    const input = await read();
    if (!input) return { status: 'invalid' as const };
    const { scope } = await browserAuthority();
    const plan = openFormPlan(input.plan, operationActor(scope));
    if (!plan) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    const asset = formMediaUpload(plan, input.asset);
    if (!asset || input.file.type !== asset.mime || input.file.size !== asset.size) return { status: 'invalid' as const };
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    if (!attachmentSignatureMatches(bytes, asset.mime) || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) return { status: 'invalid' as const };
    const result = await storeWorkshopMedia(scope, asset, bytes, async () => {
      const current = (await browserAuthority()).scope;
      if (!openFormPlan(input.plan, operationActor(current))) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
      return current;
    });
    if (result.error) return browserPhotoFailure(result.error);
    return { status: 'ok' as const, asset: input.asset, receipt: issueFormAssetReceipt(input.plan, input.asset) };
  });
}

export function confirmBrowserForm(input: { plan: string; assets: string[] }) {
  return readBrowserOperation(async (scope, token) => {
    const plan = openFormPlan(input.plan, operationActor(scope));
    if (!plan) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    if (!checksFormAssets(plan, input.plan, input.assets)) return { status: 'invalid' as const };
    const payload = preparedFormPayload(plan, required('SUPABASE_URL'));
    const result = await sendWorkshopMutation(scope, token, plan.protocol, operationForForm(plan), payload);
    if (result.error) return browserPhotoFailure(result.error);
    const receipt = confirmedEvidenceForm(plan, result.data);
    if (!receipt) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, receipt };
  });
}

export function loadBrowserFormRecord(path: FormRecordPath) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'forms');
    if (!detail) return null;
    const target = { ...allocationScope(scope, detail.cell_id, detail.project_id), record: path.recordId.toLowerCase() };
    const current = formRecord(detail, target.record);
    return current && operationFormRecord(detail, current, target);
  });
}

export function loadBrowserFormAnswerMedia(path: FormRecordPath, answerId: string, slot: string) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'forms');
    const record = detail && formRecord(detail, path.recordId.toLowerCase());
    const media = record && recordMedia(record, answerId.toLowerCase(), slot);
    return media?.reference ? readBrowserAsset(scope, media.reference, media.source) : null;
  });
}

export function submitBrowserFormRevision(path: FormRecordPath, input: FormRevisionSubmission) {
  return readBrowserOperation(async (scope, token) => {
    const detail = await readProjectSection(scope, path, 'forms');
    if (!detail) return null;
    const target = { ...allocationScope(scope, detail.cell_id, detail.project_id), record: path.recordId.toLowerCase() };
    const record = formRecord(detail, target.record);
    if (!record) return null;
    if (!matchesRevisionProof(input.proof, target, record)) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    if (record.blocked && input.fields.some(field => record.answers.some(answer => answer.questao_id === field.question && answer.revisar === true))) {
      return { status: 'changed' as const };
    }
    const payload = prepareFormRevision(detail, record, input);
    if (!payload) return { status: 'invalid' as const };
    const reply = await sendWorkshopMutation(scope, token, input.protocol, 'rm_submit_form_revision_v1', payload);
    if (reply.error?.code === 'PT409' || reply.error?.code === '23505') return { status: 'conflict' as const };
    if (reply.error?.code === '22023' || reply.error?.code === '22P02') return { status: 'invalid' as const };
    if (reply.error?.code === 'P0002' || reply.error?.code === 'PT410') return null;
    if (reply.error) checkCatalogError(reply.error);
    const receipt = confirmedFormRevision(reply.data, target, input);
    if (!receipt) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, receipt };
  });
}

export function loadBrowserProjectGallery(path: ActivityPath, type: GalleryType, page: number) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'gallery');
    if (!detail) return null;
    const { cell, title, cellId, projectId, photos } = projectGallery(detail);
    const selected = photos.filter(photo => !type || photo.category === type);
    const pages = Math.max(1, Math.ceil(selected.length / 12));
    const current = Math.min(page, pages);
    return { cell, title, cellId, projectId, total: selected.length, page: current, pages,
      photos: selected.slice((current - 1) * 12, current * 12).map(({ reference, ...photo }) => photo) };
  });
}

export function loadBrowserProjectPhotoEntry(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'gallery');
    if (!detail) return null;
    const { title, cell, cellId, projectId, allocation } = readProjectContext(detail);
    const binding = { ...allocationScope(scope, cellId, projectId), allocation: allocation.id };
    const blocked = cellWorkReason(allocation) ?? null;
    return { title, cell, cellId, projectId, blocked, proof: blocked ? null : issuePhotoProof({ ...binding, slot: null }),
      slots: requiredProjectPhotoSlots(detail).sort((a, b) => Number(a.numero ?? 0) - Number(b.numero ?? 0)).map(slot => ({
        id: slot.id, title: projectText(slot.titulo) || 'Foto obrigatória', description: projectText(slot.descricao),
        caption: projectText(slot.legenda), hasPhoto: !!projectText(slot.foto_url),
        proof: blocked ? null : issuePhotoProof({ ...binding, slot: slot.id }),
      })) };
  });
}

export function submitBrowserProjectPhoto(path: ActivityPath, request: Request) {
  return readBrowserOperation(async () => {
    const parsed = await readBrowserPhotoRequest(request);
    if (parsed.status !== 'ok') return { status: parsed.status };
    // The authorization checked before reading the file may expire on a slow connection.
    const { scope, deviceToken } = await browserAuthority();
    const actor = allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase());
    const target = openPhotoProof(parsed.input.proof, actor);
    if (!target) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    const input = browserPhotoUpload(target, parsed);
    if (!input) return { status: 'invalid' as const };
    const entry = await readProjectSection(scope, path, 'gallery');
    if (!entry || entry.tables.rm_celulas_projeto![0].id !== target.allocation
      || (target.slot && !requiredProjectPhotoSlots(entry).some(slot => slot.id === target.slot))) return null;
    if (cellWorkReason(entry.tables.rm_celulas_projeto![0])) return { status: 'blocked' as const };

    const stored = await storeWorkshopMedia(scope, input, parsed.bytes, async () => (await browserAuthority()).scope);
    if (stored.error) return browserPhotoFailure(stored.error);
    const current = await readProjectSection(stored.data.scope, path, 'gallery');
    if (!current || current.tables.rm_celulas_projeto![0].id !== target.allocation
      || (target.slot && !requiredProjectPhotoSlots(current).some(slot => slot.id === target.slot))) return null;
    if (cellWorkReason(current.tables.rm_celulas_projeto![0])) return { status: 'blocked' as const };
    const result = await sendWorkshopMutation(stored.data.scope, deviceToken, input.submission, input.operation,
      { ...input.payload, p_foto_url: stored.data.url });
    if (result.error) return browserPhotoFailure(result.error);
    const receipt = confirmedBrowserPhoto(result.data, target);
    if (!receipt) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, protocol: input.submission, ...receipt };
  });
}

function browserPhotoFailure(error: { code?: string }) {
  if (error.code === 'PT409' || error.code === '23505') return { status: 'conflict' as const };
  if (error.code === 'P0002' || error.code === 'PT410') return null;
  if (error.code === '22023' || error.code === '22P02') return { status: 'invalid' as const };
  return checkCatalogError(error);
}

export function loadBrowserProjectDocuments(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'documents');
    if (!detail) return null;
    const listing = projectDocuments(detail);
    return { ...listing, documents: listing.documents.map(({ reference, ...item }) => ({ ...item, hasFile: !!reference })) };
  });
}

export function loadBrowserGalleryPhoto(path: ActivityPath, photoId: string, thumbnail: boolean) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'gallery');
    const reference = detail && projectGallery(detail).photos.find(photo => photo.id === photoId)?.reference;
    return reference ? readBrowserAsset(scope, reference, 'project_photo', thumbnail) : null;
  });
}

export function loadBrowserProjectDocument(path: ActivityPath, documentId: string) {
  return readBrowserOperation(async scope => {
    const detail = await readProjectSection(scope, path, 'documents');
    const reference = detail && projectDocuments(detail).documents.find(item => item.id === documentId)?.reference;
    return reference ? readBrowserAsset(scope, reference, 'document') : null;
  });
}

export async function loadBrowserProjectComments(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const result = await readProjectSection(scope, path, 'comments');
    if (!result) return null;
    const target = commentTarget(result.tables);
    const proof = issueCommentProof({ ...allocationScope(scope, result.cell_id, result.project_id), allocation: target.allocation });
    return { cell: result.cell_name, title: target.title, proof, timeline: commentTimeline(result.tables, result.cell_id, result.project_id) };
  });
}

export async function submitBrowserProjectComment(path: ActivityPath, input: CommentSubmission) {
  return readBrowserOperation(async (scope, deviceToken) => {
    const result = await readProjectSection(scope, path, 'comments');
    if (!result) return null;
    const { allocation } = commentTarget(result.tables);
    if (!matchesCommentProof(input.proof, { ...allocationScope(scope, result.cell_id, result.project_id), allocation })) {
      throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    }
    const reply = await sendWorkshopMutation(scope, deviceToken, input.protocol, 'rm_add_cell_comment_v1',
      { p_celula_projeto_id: allocation, p_comentario: input.text });
    if (reply.error?.code === 'PT409' || reply.error?.code === '23505') return { status: 'conflict' as const };
    if (reply.error?.code === '22023') return { status: 'invalid' as const };
    if (reply.error) checkCatalogError(reply.error);
    const id = confirmedComment(reply.data, result.cell_id, result.project_id);
    if (!id) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, commentId: id, protocol: input.protocol };
  });
}

export async function loadBrowserFrontPhoto(path: ActivityPath, thumbnail: boolean) {
  return readBrowserOperation(async scope => {
    const list = await readProjectList(scope, { ...path, mode: 'list' });
    const reference = list?.items[0]?.front_photo_url;
    if (!reference) return null;
    return readBrowserAsset(scope, reference, 'project_photo', thumbnail);
  });
}

async function readBrowserAsset(scope: OperationScope, reference: string, source: MediaSource, thumbnail = false) {
  if (!reference.startsWith('https://') || reference.length > 2048) return null;
  const reply = await readOperationMedia(scope, [reference], thumbnail, source);
  if (reply.error?.code === '22023') return null;
  if (reply.error) checkCatalogError(reply.error);
  return reply.data?.files.find(file => file.reference === reference)?.url ?? null;
}

export async function loadBrowserCellStatus(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const list = await readProjectList(scope, { ...path, mode: 'list' });
    const project = list?.items[0];
    if (!list || !project) return null;
    const binding = { ...allocationScope(scope, list.cell_id, project.project_id), allocation: project.allocation_id };
    return { current: project.status, proof: issueStatusProof(binding, project.status) };
  });
}

export async function loadBrowserCellStatusRequirements(path: ActivityPath) {
  return readBrowserOperation(async scope => {
    const [forms, gallery] = await Promise.all([
      readProjectSection(scope, path, 'forms'), readProjectSection(scope, path, 'gallery'),
    ]);
    if (!forms || !gallery) return null;
    return cellStatusRequirements(forms.tables, gallery.tables, forms.cell_id, forms.project_id);
  });
}

export async function submitBrowserCellStatus(path: ActivityPath, input: CellStatusSubmission) {
  return readBrowserOperation(async (scope, token) => {
    const expected = allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase());
    const target = readStatusProof(input.proof, expected);
    if (!target) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    if (input.status === target.current) return { status: 'invalid' as const };

    const list = await readProjectList(scope, { ...path, mode: 'list' });
    if (list) {
      if (list.items[0]?.allocation_id !== target.allocation) return null;
    } else {
      // Finalizing can remove the allocation from the visible catalog before a lost response is retried.
      const snapshot = await readWorkshopExecution(scope, target.allocation);
      if (snapshot.error?.code === 'P0002') return null;
      if (snapshot.error) checkCatalogError(snapshot.error);
      const allocation = snapshot.data?.snapshot?.allocation;
      if (!allocation || allocation.project_id !== target.project || allocation.cell_id !== target.cell
        || snapshot.data.snapshot.operator_id !== target.operator) return null;
    }
    const reply = await sendWorkshopMutation(scope, token, input.protocol, 'rm_update_cell_status_v1',
      { p_celula_projeto_id: target.allocation, p_status: input.status });
    if (reply.error?.code === 'PT409' || reply.error?.code === '23505') return { status: 'conflict' as const };
    if (reply.error?.code === '22023') return { status: 'invalid' as const };
    if (reply.error?.code === 'P0002' || reply.error?.code === 'PT410') return null;
    if (reply.error) checkCatalogError(reply.error);
    if (!confirmsCellStatus(reply.data, { ...target, status: input.status })) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, value: input.status, protocol: input.protocol };
  });
}

export async function sendNativeReceiving(token: string, operatorToken: string, submission: string,
  phase: 'open' | 'complete', payload: Record<string, unknown>, workshopOrigin?: string) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken, workshopOrigin);
  return sendReceiving(scope, token, submission, phase, payload);
}

async function sendReceiving(scope: OperationScope, token: string, submission: string,
  phase: 'open' | 'complete', payload: Record<string, unknown>) {
  const input = { p_client_submission_id: submission, p_phase: phase, p_params: payload, p_operator_token: scope.p_operator_token };
  const permit = await operationClient(true).rpc('rm_authorize_mobile_receiving_workshop_v1', { ...scope, ...input });
  if (permit.error) return permit;
  const receipt = await operationClient(false, token).rpc('rm_mobile_receiving_workshop_v1', input);
  if (!receipt.error && !confirmsReceivingResult(receipt.data, submission, phase, scope.p_workshop_context.workshop.id)) {
    return { data: null, error: { code: 'PT503' } };
  }
  return receipt;
}

async function lookupReceiving(scope: OperationScope, input: ReceivingLookup) {
  const result = await operationClient(true).rpc('rm_online_receiving_lookup_v1', { ...scope, p_kind: input.kind, p_query: input.query });
  if (result.error) checkCatalogError(result.error);
  const { kind, workshop_id, items } = z.object({ kind: z.string(), workshop_id: z.uuid(), items: z.array(z.unknown()).max(35) }).parse(result.data);
  if (kind !== input.kind || workshop_id !== scope.p_workshop_context.workshop.id) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
  return input.kind === 'project' ? { projects: z.array(receivingProject).parse(items), clients: [] }
    : { projects: [], clients: z.array(receivingChoice).parse(items) };
}

export function lookupBrowserReceiving(input: ReceivingLookup) {
  return readBrowserOperation(scope => lookupReceiving(scope, input));
}

async function loadReceivingDraft(scope: OperationScope, token: string, draftId: string | null) {
  const reply = await accessReceivingDraft(scope, token, { action: 'read', draftId });
  if (reply.error) checkCatalogError(reply.error);
  return reply.data == null ? null : receivingDraft.parse(reply.data);
}

export function loadBrowserReceiving() {
  return readBrowserOperation(async (scope, token) => {
    const draft = await loadReceivingDraft(scope, token, null);
    if (!draft) return { protocol: randomUUID(), receivedAt: new Date().toISOString(), draft: null, project: null, customer: null, reserved: false };
    const fields = readReceivingDraftFields(draft);
    const [target, client] = await Promise.all([
      fields?.projectId ? lookupReceiving(scope, { kind: 'project', query: fields.projectId }) : null,
      fields?.customerId ? lookupReceiving(scope, { kind: 'client_id', query: fields.customerId }) : null,
    ]);
    return { protocol: draft.id, receivedAt: fields?.arrival ?? '', draft: fields,
      project: target?.projects[0] ?? null, customer: client?.clients[0] ?? null,
      reserved: !fields || !!(fields.projectId && !target?.projects[0]) };
  });
}

export function readBrowserReceivingMedia(draftId: string, slot: string) {
  return readBrowserOperation(async (scope, token) => {
    const draft = await loadReceivingDraft(scope, token, draftId);
    if (!draft || draft.id !== draftId || draft.state !== 'draft') return null;
    const reference = receivingDraftMedia(draft, slot);
    return reference ? readBrowserAsset(scope, reference, slot === 'nota-fiscal' ? 'document' : 'project_photo') : null;
  });
}

export function prepareBrowserReceiving(input: ProposedReceiving) {
  return readBrowserOperation(async (scope, token) => {
    const [draft, customer, project] = await Promise.all([
      loadReceivingDraft(scope, token, null),
      lookupReceiving(scope, { kind: 'client_id', query: input.customerId }),
      input.projectId ? lookupReceiving(scope, { kind: 'project', query: input.projectId }) : null,
    ]);
    if ((draft && (draft.id !== input.protocol || draft.revision !== input.revision)) || (!draft && input.revision !== 0)) {
      return { status: 'conflict' as const };
    }
    if (customer.clients[0]?.id !== input.customerId || input.projectId && project?.projects[0]?.id !== input.projectId) {
      throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    }
    const ticket = prepareReceivingPlan(input, operationActor(scope), draft);
    return ticket ? { status: 'ok' as const, ticket } : { status: 'invalid' as const };
  });
}

export function uploadBrowserReceiving(read: () => Promise<{ ticket: string; opening?: string; asset: string; file: File } | null>) {
  return readBrowserOperation(async () => {
    const input = await read();
    if (!input) return { status: 'invalid' as const };
    const { scope } = await browserAuthority();
    const plan = openReceivingPlan(input.ticket, operationActor(scope));
    if (!plan || plan.intent === 'submit' && !readReceivingOpening(input.ticket, input.opening)) {
      throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    }
    const asset = receivingUpload(plan, input.asset);
    if (!asset || input.file.type !== asset.mime || input.file.size !== asset.size) return { status: 'invalid' as const };
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    if (!attachmentSignatureMatches(bytes, asset.mime) || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
      return { status: 'invalid' as const };
    }
    const result = await storeWorkshopMedia(scope, asset, bytes, async () => {
      const current = (await browserAuthority()).scope;
      if (!openReceivingPlan(input.ticket, operationActor(current))) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
      return current;
    });
    if (result.error) return browserPhotoFailure(result.error);
    return { status: 'ok' as const, asset: input.asset };
  });
}

export function runBrowserReceiving(input: { phase: 'open' | 'save' | 'complete'; ticket: string; opening?: string }) {
  return readBrowserOperation(async (scope, token) => {
    const plan = openReceivingPlan(input.ticket, operationActor(scope));
    const phase = input.phase;
    if (!plan || (phase === 'save') !== (plan.intent === 'draft')) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    if (phase === 'save') {
      const reply = await accessReceivingDraft(scope, token, { action: 'save', draftId: plan.protocol, saveId: plan.saveId,
        expectedRevision: plan.revision, payload: receivingSnapshot(plan, required('SUPABASE_URL')) });
      if (reply.error) return browserPhotoFailure(reply.error);
      const draft = readReceivingDraftFields(receivingDraft.parse(reply.data));
      if (!draft || draft.protocol !== plan.protocol || draft.revision !== plan.revision + 1) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
      return { status: 'ok' as const, draft };
    }
    const opening = phase === 'complete' ? readReceivingOpening(input.ticket, input.opening) : null;
    if (phase === 'complete' && !opening) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    const payload = receivingPayload(plan, phase === 'complete' ? required('SUPABASE_URL') : undefined);
    const reply = await sendReceiving(scope, token, plan.protocol, phase, payload);
    if (reply.error) return browserPhotoFailure(reply.error);
    const value = z.object({ projeto_id: z.uuid(), equipamento_id: z.uuid(), attachments_pending: z.boolean().optional() }).parse(reply.data);
    const receipt = { protocol: plan.protocol, project: value.projeto_id, equipment: value.equipamento_id };
    if (plan.projectId && receipt.project !== plan.projectId
      || opening && (receipt.project !== opening.project || receipt.equipment !== opening.equipment || receipt.protocol !== opening.protocol)) {
      throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    }
    if (phase === 'open') return { status: 'ok' as const, opening: issueReceivingOpening(input.ticket, receipt),
      pending: value.attachments_pending !== false };
    return { status: 'ok' as const, receipt };
  });
}

export async function sendNativeWorkshopMutation(token: string, operatorToken: string, submission: string,
  operation: string, payload: Record<string, unknown>, workshopOrigin?: string) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken, workshopOrigin);
  return sendWorkshopMutation(scope, token, submission, operation, payload);
}

async function sendWorkshopMutation(scope: OperationScope, token: string, submission: string,
  operation: string, payload: Record<string, unknown>, approval?: { cell: string; project: string; allocation: string }) {
  const input = { p_client_submission_id: submission, p_rpc_name: operation, p_params: payload, p_operator_token: scope.p_operator_token };
  const authority = operationClient(true);
  const permit = approval ? await authority.rpc('rm_authorize_online_stage_approval_v1', {
    ...scope, p_client_submission_id: submission, p_params: payload,
    p_cell_id: approval.cell, p_project_id: approval.project, p_allocation_id: approval.allocation,
  }) : await authority.rpc('rm_authorize_mobile_workshop_mutation_v1', { ...scope, ...input });
  if (permit.error) return permit;
  const receipt = await operationClient(false, token).rpc('rm_mobile_workshop_mutate_v1', input);
  const { workshop, principals } = scope.p_workshop_context;
  if (!receipt.error && !confirmsMutationResult(receipt.data, { submission, operation, workshop: workshop.id,
    device: scope.p_auth_user_id, operator: principals.find(principal => principal.kind === 'operator')?.subject })) {
    return { data: null, error: { code: 'PT503' } };
  }
  return receipt;
}

export async function loadNativeCatalogPage(token: string, operatorToken: string, table: string,
  after: { at: string; id: string } | null, idsOnly: boolean) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken);
  return readOperationCatalog(scope, table, after, idsOnly);
}

async function readOperationCatalog(scope: OperationScope, table: string,
  after: { at: string; id: string } | null, idsOnly: boolean) {
  const { data, error } = await operationClient(true).rpc('rm_mobile_workshop_catalog_v1', {
    ...scope, p_table: table, p_after_at: after?.at ?? null, p_after_id: after?.id ?? null, p_ids_only: idsOnly,
  });
  if (error || !data || data.workshop_id !== scope.p_workshop_context.workshop.id || data.table !== table) return { data: null, error };
  return { data, error: null };
}

export async function loadNativeProjectCache(token: string, operatorToken: string, selection: NativeProjectSelection) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken);
  return readOperationProjects(scope, selection);
}

export async function loadNativeFormHistory(token: string, operatorToken: string, cellId: string, projectId: string, query: object) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken);
  const { data, error } = await operationClient(true).rpc('rm_mobile_form_history_v1', {
    ...scope, p_cell_id: cellId, p_project_id: projectId, p_query: query,
  });
  if (error || data === null) return { data: null, error };
  const actor = scope.p_workshop_context.principals.find(principal => principal.kind === 'operator');
  return actor && data.operator_id === actor.subject && data.workshop_id === scope.p_workshop_context.workshop.id
    && data.project_id === projectId.toLowerCase() && data.cell_id === cellId.toLowerCase()
    ? { data, error: null } : { data: null, error: { code: 'PT503' } };
}

export async function setNativeProjectCover(token: string, operatorToken: string, selection: NativeProjectCover) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken);
  const { data, error } = await operationClient(true).rpc('rm_set_mobile_project_photo_cover_v1', {
    ...scope, p_cell_id: selection.cellId, p_project_id: selection.projectId, p_photo_id: selection.photoId,
  });
  if (error) return { data: null, error };
  const { workshop, principals } = scope.p_workshop_context;
  const operator = principals.find(principal => principal.kind === 'operator');
  return operator && data?.workshop_id === workshop.id && data.operator_id === operator.subject
    ? { data, error: null } : { data: null, error: { code: 'PT503' } };
}

async function readOperationProjects(scope: OperationScope, selection: NativeProjectSelection) {
  const { data, error } = await operationClient(true).rpc('rm_mobile_workshop_project_cache_v1', {
    ...scope, p_mode: selection.mode === 'list' && selection.includeCover ? 'list_cover' : selection.mode,
    p_cell_id: selection.cellId, p_project_id: selection.projectId ?? null,
    p_page: selection.mode === 'list' ? selection.page ?? 1 : null,
    p_search: projectNumberSearch(selection.search) || null, p_status: selection.status ?? null, p_revision: selection.revision ?? null,
  });
  if (error || data === null) return { data: null, error };
  const { workshop, principals } = scope.p_workshop_context;
  const operatorId = principals.find(principal => principal.kind === 'operator')?.subject;
  return operatorId && data.workshop_id === workshop.id && data.operator_id === operatorId
    ? { data, error: null } : { data: null, error: { code: 'PT503' } };
}

export async function loadNativeWorkshopExecution(token: string, operatorToken: string, workshopOrigin: string, allocation: string) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken, workshopOrigin);
  return readWorkshopExecution(scope, allocation);
}

function executionTarget(scope: OperationScope, path: ExecutionPath) {
  return { ...allocationScope(scope, path.cellId.toLowerCase(), path.projectId.toLowerCase()), allocation: path.allocationId.toLowerCase() };
}

export function loadBrowserProjectExecution(path: ExecutionPath) {
  return readBrowserOperation(async scope => {
    const target = executionTarget(scope, path);
    const result = await readWorkshopExecution(scope, target.allocation);
    if (result.error?.code === 'P0002') return null;
    if (result.error) checkCatalogError(result.error);
    return result.data ? executionEntry(result.data.snapshot, target) : null;
  });
}

export function submitBrowserProjectExecution(path: ExecutionPath, input: ExecutionSubmission) {
  return readBrowserOperation(async (scope, token) => {
    const target = executionTarget(scope, path);
    if (!matchesExecutionProof(input, target)) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
    // The Android writer checks current cell access, transition order and exact protocol replays in the transaction.
    const reply = await sendWorkshopMutation(scope, token, input.protocol, 'rm_record_execution_event_v1', {
      p_session_id: input.session, p_allocation_id: target.allocation, p_previous_event_id: input.previous,
      p_kind: input.kind, p_occurred_at: input.occurredAt, p_pause_reason: input.reason,
      p_note: input.note, p_effort_minutes: input.minutes, p_operador_id: target.operator,
    });
    if (reply.error?.code === 'P0002' || reply.error?.code === 'PT410') return null;
    if (reply.error?.code === 'PT409' || reply.error?.code === '23505') return { status: 'conflict' as const };
    if (reply.error?.code === '22023') return { status: 'invalid' as const };
    if (reply.error) checkCatalogError(reply.error);
    const receipt = confirmedExecution(reply.data, input, target.project);
    if (!receipt) throw new WorkshopContextError('WORKSHOP_UNAVAILABLE');
    return { status: 'ok' as const, receipt };
  });
}

async function readWorkshopExecution(scope: OperationScope, allocation: string) {
  const { data, error } = await operationClient(true).rpc('rm_mobile_workshop_execution_v1', { ...scope, p_allocation_id: allocation });
  if (error) return { data: null, error };
  if (!data || data.workshop_id !== scope.p_workshop_context.workshop.id || data.snapshot?.allocation?.id !== allocation.toLowerCase()) {
    return { data: null, error: null };
  }
  return { data, error: null };
}

const mediaBatch = z.object({ workshop_id: z.uuid(), files: z.array(workshopMediaMatch).max(100) }).strict();

export async function loadNativeWorkshopMedia(token: string, operatorToken: string, urls: string[], thumbnail = false) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken);
  return readOperationMedia(scope, urls, thumbnail);
}

type MediaSource = z.infer<typeof workshopMediaMatch>['source'];
async function readOperationMedia(scope: OperationScope, urls: string[], thumbnail: boolean,
  expectedSource: MediaSource | undefined = thumbnail ? 'project_photo' : undefined) {
  const service = operationClient(true);
  const { data, error } = await service.rpc('rm_mobile_workshop_media_v1', { ...scope, p_urls: urls });
  if (error) return { data: null, error };
  const checked = mediaBatch.safeParse(data);
  if (!checked.success || checked.data.workshop_id !== scope.p_workshop_context.workshop.id) return { data: null, error: null };
  const origin = required('SUPABASE_URL');
  async function sign(bucket: string, path: string) {
    const options = thumbnail ? { transform: { width: 360, height: 220, resize: 'contain' as const, quality: 70 } } : undefined;
    const { data, error } = await service.storage.from(bucket).createSignedUrl(path, 60, options);
    if (error && !('statusCode' in error && ['400', '404'].includes(String(error.statusCode)))) {
      throw new Error('Armazenamento indisponível.');
    }
    return data?.signedUrl;
  }
  const files = await Promise.all([...new Set(urls)].map(async reference => {
    const matches = checked.data.files.filter(match => match.url === reference && (!expectedSource || match.source === expectedSource));
    const archive = matches.find(match => match.archive_path !== undefined);
    if (archive) {
      const url = await resolveWorkshopArchive(archive.archive_path, origin, sign, checked.data.workshop_id, thumbnail);
      return url ? { reference, url } : null;
    }
    for (const { source } of matches) {
      const url = await resolveWorkshopMedia(reference, origin, source, sign, thumbnail);
      if (url) return { reference, url };
    }
    return null;
  }));
  return { data: { workshop_id: checked.data.workshop_id, files: files.filter(file => file !== null) }, error: null };
}

async function authorizeWorkshopMediaUpload(scope: OperationScope,
  input: NativeMediaUpload, stored: boolean) {
  if (scope.p_workshop_context.workshop.id !== input.workshopOrigin) throw new WorkshopContextError('WORKSHOP_FORBIDDEN');
  return await operationClient(true).rpc('rm_mobile_workshop_upload_v1', { ...scope, p_workshop_origin: input.workshopOrigin,
    p_submission: input.submission, p_operation: input.operation, p_payload: input.payload, p_asset: input.asset, p_kind: input.kind,
    p_reference: input.reference, p_mime: input.mime, p_size: input.size, p_sha256: input.sha256, p_mark_stored: stored });
}

export async function storeWorkshopMedia(scope: OperationScope, input: NativeMediaUpload, bytes: Uint8Array,
  refreshScope: () => Promise<OperationScope>) {
  const reserve = await authorizeWorkshopMediaUpload(scope, input, false);
  if (reserve.error) return { data: null, error: reserve.error };
  const authorized = nativeMediaReceipt(reserve.data, input);
  if (!authorized) return { data: null, error: { code: 'PT503' } };
  await storeImmutableDocument(authorized.path, bytes, input.mime, input.sha256);
  const current = await refreshScope();
  const saved = await authorizeWorkshopMediaUpload(current, input, true);
  if (saved.error) return { data: null, error: saved.error };
  const confirmed = nativeMediaReceipt(saved.data, input, true);
  if (!confirmed) return { data: null, error: { code: 'PT503' } };
  return { data: { scope: current, confirmed,
    url: `${required('SUPABASE_URL')}/storage/v1/object/authenticated/rm-documentos/${confirmed.path}` }, error: null };
}

export async function sendNativeReceivingDraft(token: string, operatorToken: string, workshopOrigin: string, args: Record<string, unknown>) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken, workshopOrigin);
  return accessReceivingDraft(scope, token, args);
}

export async function sendNativeInspectionDraft(token: string, operatorToken: string, workshopOrigin: string,
  context: { projectId: string; cellId: string; formId: string }, command: Record<string, unknown>) {
  const scope = await operationService.authorizeNativeOperation(token, operatorToken, workshopOrigin);
  return operationClient(true).rpc('rm_mobile_inspection_draft_v1', { ...scope, p_project_id: context.projectId,
    p_cell_id: context.cellId, p_form_id: context.formId, p_command: command });
}

async function accessReceivingDraft(scope: OperationScope, token: string, args: Record<string, unknown>) {
  const request = { p_request_id: randomUUID(), p_args: args, p_operator_token: scope.p_operator_token };
  const permit = await operationClient(true).rpc('rm_authorize_receiving_draft_workshop_v1', { ...scope, ...request });
  if (permit.error) return permit;
  return await operationClient(false, token).rpc('rm_mobile_receiving_draft_workshop_v1', request);
}
