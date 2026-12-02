import { z } from 'zod';
import { hasWebCapability } from '@/server/web/auth-policy';
import { readSsoWebAccessByHash, readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { WorkshopContextError } from '@/server/web/workshop-context';
import { findStoredProjectReport, storeProjectReport } from '@/server/web/project-dossier-storage';
import { ReportCatalogError } from './catalog';
import { reportCategorySchema, reportLegacyAnswerTag } from './authoring';
import { reportDatabase } from './database';
import { reportDefinitionSchema } from './definition';
import { reportStageReferenceSchema } from './project-sources';
import { renderReportPdf } from './pdf';
import { projectReportsEnabled, reportApprovalContext, type ReportAccess } from './project-report-data';
import { dossierManifestItemSchema, frozenDossierSchema, resolveDossierSelection } from './project-dossier-data';
import { composeProjectDossier } from './project-dossier-pdf';

const uuid = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const status = z.enum(['queued', 'running', 'failed', 'succeeded']);
const jobError = z.enum(['access', 'render', 'storage', 'interrupted']);
const timestamp = z.string().datetime({ offset: true });
const technicalAcceptance = z.object({
  accepted_by: uuid, accepted_by_name: z.string().trim().min(1), accepted_at: timestamp,
  pdf_sha256: digest, source_digest: digest,
});
export const reportJobSchema = z.object({
  id: uuid, model_id: uuid.nullable(), title: z.string(), category: z.union([reportCategorySchema, z.literal('dossie')]),
  model_version: z.number().int().positive().nullable(),
  revision: z.number().int().positive(), status, created_at: z.string(), completed_at: z.string().nullable(),
  error: jobError.nullable(), sha256: digest.nullable(), document_id: uuid.nullable(),
  technical_acceptance: technicalAcceptance.optional(),
  origin: z.enum(['word-local', 'word-hosted']).optional(), word_version: z.number().int().positive().optional(), created_by: uuid.optional(),
});
export type ReportJob = z.infer<typeof reportJobSchema>;
const claimedJob = reportJobSchema.extend({
  project: uuid, workshop: uuid, session_hash: digest, lease: uuid, lease_until: z.string(),
  definition: reportDefinitionSchema.nullable(), values: z.unknown(),
});
const reportValues = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.array(z.string())), z.null()]));
const sourceReference = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('project'), key: z.string(), updatedAt: timestamp,
    equipmentUpdatedAt: timestamp.nullable(), clientUpdatedAt: timestamp.nullable() }),
  z.object({ kind: z.literal('form'), id: uuid, formId: uuid, cellId: uuid, updatedAt: timestamp,
    bubbleId: z.string().regex(/^\d+x\d+$/).max(64).optional(),
    reviewedAt: timestamp.nullable(), reviewer: z.object({ id: uuid, updatedAt: timestamp }).optional(),
    answers: z.array(z.object({ id: uuid, questionId: uuid.nullable(), updatedAt: timestamp, legacyTag: reportLegacyAnswerTag.optional(),
      bubbleId: z.string().regex(/^\d+x\d+$/).max(64).optional() })
      .refine(answer => (answer.questionId === null) === (answer.legacyTag !== undefined))) }),
  z.object({ kind: z.literal('photo'), id: uuid, updatedAt: timestamp, sha256: digest, renderedSha256: digest.optional(),
    bubbleId: z.string().regex(/^\d+x\d+$/).max(64).optional() }),
  reportStageReferenceSchema,
]);
const reportReferences = z.record(z.string().min(1).max(100), z.array(z.union([
  sourceReference, uuid.transform(id => ({ kind: 'legacy' as const, id })),
])));
const dossierReferences = z.object({ items: z.array(dossierManifestItemSchema).max(60) });
const publishedEmission = reportJobSchema.extend({
  status: z.literal('succeeded'), sha256: digest, completed_at: timestamp, document_id: uuid,
});
const receiptEnvelope = z.object({ emission: publishedEmission, source_digest: digest, references: z.unknown() });

export function serializeProjectReportReceipt(raw: unknown, project: string, job: string) {
  const data = receiptEnvelope.parse(raw);
  if (data.emission.id !== job || data.emission.document_id !== job) {
    throw new ReportCatalogError(404, 'Comprovante indisponível nesta OS.');
  }
  const acceptance = data.emission.technical_acceptance;
  if (acceptance && (data.emission.category === 'dossie' || acceptance.pdf_sha256 !== data.emission.sha256
    || acceptance.source_digest !== data.source_digest)) {
    throw new ReportCatalogError(409, 'O aceite técnico não corresponde a esta revisão.');
  }
  const references = data.emission.category === 'dossie'
    ? dossierReferences.parse(data.references)
    : reportReferences.parse(data.references);
  return { format_version: 1 as const, project_id: project, ...data, references };
}

export function reportJobsEnabled() {
  return projectReportsEnabled() && process.env.EM_PROJECT_REPORT_JOBS_ENABLED === 'true';
}

export function projectDossiersEnabled() {
  return reportJobsEnabled() && process.env.EM_PROJECT_DOSSIERS_ENABLED === 'true';
}

export function canIssueProjectReports(access: Pick<ReportAccess, 'sso' | 'profile'>) {
  return hasWebCapability(access, 'em.projects.manage') && ['administrador', 'padr_o'].includes(access.profile.perfil);
}

export function canAcceptProjectReport(access: { sso?: ReportAccess['sso']; profile: ReportAccess['profile'] }) {
  return !!access.sso && hasWebCapability(access, 'em.engineering.read') && hasWebCapability(access, 'em.approvals.decide')
    && ['administrador', 'padr_o'].includes(access.profile.perfil);
}

export async function acceptProjectReport(access: ReportAccess, project: string, job: string, sha256: string) {
  if (!canAcceptProjectReport(access)) throw new ReportCatalogError(403, 'Seu perfil não pode registrar aceite técnico.');
  const context = await readSsoWorkshopContext(access.sso);
  const result = await reportDatabase().rpc('rm_sso_project_report_accept_v1', {
    p_session_hash: access.sso.sessionHash, p_context: reportApprovalContext(access, context), p_project: project, p_job: job, p_sha256: sha256,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'), p_can_decide: true,
  }).abortSignal(AbortSignal.timeout(20_000));
  switch (result.error?.code) {
    case 'PT404': throw new ReportCatalogError(404, 'Emissão indisponível nesta OS.');
    case '42501': throw new ReportCatalogError(403, 'Sem autorização de aceite técnico nesta oficina.');
    case 'PT409': throw new ReportCatalogError(409, 'O PDF desta revisão não pôde ser confirmado. Atualize o histórico.');
    case '22023': throw new ReportCatalogError(400, 'Confira a identificação da revisão.');
  }
  if (result.error) throw new ReportCatalogError(503, 'Não foi possível registrar o aceite técnico.');
  const accepted = reportJobSchema.parse(result.data);
  if (accepted.id !== job || accepted.sha256 !== sha256 || accepted.technical_acceptance?.pdf_sha256 !== sha256) {
    throw new ReportCatalogError(503, 'Não foi possível confirmar o registro de aceite técnico.');
  }
  return accepted;
}

export async function projectReportJobOperation(access: ReportAccess, project: string,
  operation: 'list' | 'find' | 'download' | 'enqueue' | 'retry' | 'verify' | 'finish', data: Record<string, unknown> = {},
  expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (expectedWorkshop && context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado.');
  const result = await reportDatabase().rpc('rm_sso_project_report_jobs_v1', {
    p_session_hash: access.sso.sessionHash, p_context: reportApprovalContext(access, context), p_project: project, p_operation: operation, p_data: data,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'), p_manage: canIssueProjectReports(access),
  }).abortSignal(AbortSignal.timeout(20_000));
  if (result.error) {
    switch (result.error.code) {
      case 'PT404': throw new ReportCatalogError(404, 'Emissão indisponível nesta OS.');
      case '42501': throw new ReportCatalogError(403, 'A oficina atual não tem acesso a esta emissão.');
      case 'PT409': throw new ReportCatalogError(409, 'O estado ou as fontes da emissão mudaram. Confira novamente.');
      case '22023': throw new ReportCatalogError(400, 'Confira os dados do pedido de emissão.');
      default: throw new ReportCatalogError(503, 'A fila de relatórios está indisponível.');
    }
  }
  return result.data as unknown;
}

export async function getProjectReportReceipt(access: ReportAccess, project: string, job: string, expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (expectedWorkshop && context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado.');
  const result = await reportDatabase().rpc('rm_sso_project_report_receipt_v1', {
    p_session_hash: access.sso.sessionHash, p_context: reportApprovalContext(access, context), p_project: project, p_job: job,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'),
  }).abortSignal(AbortSignal.timeout(20_000));
  if (result.error?.code === 'PT404') throw new ReportCatalogError(404, 'Comprovante indisponível nesta OS.');
  if (result.error?.code === '42501') throw new ReportCatalogError(403, 'A oficina atual não tem acesso a esta emissão.');
  if (result.error) throw new ReportCatalogError(503, 'Não foi possível consultar o comprovante de fontes.');
  return serializeProjectReportReceipt(result.data, project, job);
}

export async function projectDossierJobOperation(access: ReportAccess, project: string,
  operation: 'find' | 'enqueue', data: Record<string, unknown>, expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (expectedWorkshop && context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado.');
  const result = await reportDatabase().rpc('rm_sso_project_dossier_jobs_v1', {
    p_session_hash: access.sso.sessionHash, p_context: reportApprovalContext(access, context), p_project: project, p_operation: operation, p_data: data,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'), p_manage: canIssueProjectReports(access),
  }).abortSignal(AbortSignal.timeout(20_000));
  if (result.error) {
    switch (result.error.code) {
      case 'PT404': throw new ReportCatalogError(404, 'Uma fonte ou o dossiê está indisponível nesta OS.');
      case '42501': throw new ReportCatalogError(403, 'A oficina atual não tem acesso à composição do dossiê.');
      case 'PT409': throw new ReportCatalogError(409, 'As fontes do dossiê mudaram. Confira a composição novamente.');
      case '22023': throw new ReportCatalogError(400, 'Confira a ordem e a seleção do dossiê.');
      default: throw new ReportCatalogError(503, 'A fila do dossiê está indisponível.');
    }
  }
  return result.data as unknown;
}

async function workerAccess(hash: string) {
  const access = await readSsoWebAccessByHash(hash);
  if (access.state !== 'authenticated' || !access.sso || !hasWebCapability(access, 'em.portal.read')
    || !hasWebCapability(access, 'em.projects.read') || !hasWebCapability(access, 'em.documents.read')
    || !canIssueProjectReports({ sso: access.sso, profile: access.profile })) {
    throw new ReportCatalogError(403, 'A autorização do pedido de relatório expirou.');
  }
  return { client: access.client, user: access.user, profile: access.profile, sso: access.sso } satisfies ReportAccess;
}

async function renderClaimedReport(job: z.infer<typeof claimedJob>) {
  if (job.category !== 'dossie') return renderReportPdf(reportDefinitionSchema.parse(job.definition), reportValues.parse(job.values));
  const frozen = frozenDossierSchema.parse(job.values);
  if (frozen.cover.id !== job.project) throw new ReportCatalogError(409, 'A composição pertence a outra OS.');
  const snapshot = await resolveDossierSelection(await workerAccess(job.session_hash), job.project, frozen.selection,
    AbortSignal.timeout(65_000), job.workshop);
  if (snapshot.pending.length || snapshot.manifest.length !== frozen.manifest.length || snapshot.manifest.some((item, index) => {
    const expected = frozen.manifest[index];
    return item.id !== expected.id || item.source !== expected.source || item.sha256 !== expected.sha256 || item.mime !== expected.mime;
  })) {
    throw new ReportCatalogError(409, 'Uma fonte do dossiê mudou. Confira os documentos e emita uma nova revisão.');
  }
  const { os, workshop, client, equipment } = frozen.cover;
  const rendered = await composeProjectDossier({
    os: os || job.project, workshop, client: client || 'Cliente não informado', equipment: equipment || 'Equipamento não informado',
    date: new Date(job.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }), revision: job.revision,
  }, snapshot.parts);
  return rendered.bytes;
}

export async function processProjectReportJob() {
  const db = reportDatabase();
  const claim = await db.rpc('rm_report_job_claim_v1').abortSignal(AbortSignal.timeout(15_000));
  if (claim.error) throw new Error('Report queue claim unavailable');
  if (!claim.data) return false;
  const job = claimedJob.parse(claim.data);
  const key = { jobId: job.id, lease: job.lease };
  let phase: z.infer<typeof jobError> = 'access';
  try {
    const verify = async () => projectReportJobOperation(await workerAccess(job.session_hash), job.project, 'verify', key, job.workshop);
    await verify();
    phase = 'storage';
    let receipt = await findStoredProjectReport(job.project, job.id);
    if (!receipt) {
      phase = 'render';
      const pdf = await renderClaimedReport(job);
      phase = 'access';
      await verify();
      phase = 'storage';
      receipt = await storeProjectReport(job.project, job.id, pdf);
    }
    phase = 'access';
    const access = await workerAccess(job.session_hash);
    phase = 'storage';
    await projectReportJobOperation(access, job.project, 'finish', { ...key, ...receipt }, job.workshop);
  } catch (failure) {
    const statusCode = failure instanceof ReportCatalogError || failure instanceof CorporateAuthError || failure instanceof WorkshopContextError
      ? failure.status : null;
    const unauthorized = statusCode !== null && [401, 403, 404].includes(statusCode);
    const invalidLayout = phase === 'render' && (statusCode === null || statusCode < 500);
    const result = await db.rpc('rm_report_job_fail_v1', {
      p_job: job.id, p_lease: job.lease, p_error: unauthorized ? 'access' : phase, p_permanent: unauthorized || invalidLayout,
    }).abortSignal(AbortSignal.timeout(15_000));
    if (result.error) throw new Error('Report queue failure acknowledgement unavailable');
  }
  return true;
}

export function startProjectReportJobs() {
  if (!reportJobsEnabled() || process.env.NEXT_PHASE === 'phase-production-build' || process.env.NEXT_RUNTIME !== 'nodejs') return;
  const processState = globalThis as typeof globalThis & { emReportWorkerStarted?: boolean };
  if (processState.emReportWorkerStarted) return;
  processState.emReportWorkerStarted = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await processProjectReportJob(); }
    catch { console.error('O processamento de relatórios do EM será retomado pela fila.'); }
    finally { running = false; }
  };
  setInterval(() => void tick(), 4000).unref();
  void tick();
}
