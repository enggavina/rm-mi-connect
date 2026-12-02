import { z } from 'zod';
import { getWebUser } from '@/server/web/auth';
import { hasWebCapability, type SsoContext } from '@/server/web/auth-policy';
import { signNativeWorkshopDocument, signPrivateLegacyWorkshopImage, signWorkshopArchive } from '@/server/web/project-dossier-storage';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { WorkshopContextError } from '@/server/web/workshop-context';
import { isNativeWorkshopMediaPath, relayLegacyWorkshopImage, resolveWorkshopMedia, workshopMediaTarget } from '@/server/web/workshop-media';
import { ReportCatalogError, reportCatalogEnabled } from './catalog';
import { reportDatabase } from './database';
import { readReportImageContent, reportPhotoByteBudget } from './photo-content';
import { legacyReportGallery } from './legacy-report-gallery';
import { loadReportLegacyForms } from './legacy-report-forms';
import { collectReportPhotos, maxReportPhotos, maxReportSourceBytes, projectReportListSchema, projectReportSourcesSchema, resolveProjectReport,
  ReportSourceLimitError, type ReportPhotoContent } from './project-sources';

export type ReportAccess = NonNullable<Awaited<ReturnType<typeof getWebUser>>> & { sso: SsoContext };
type ReportContext = Awaited<ReturnType<typeof readSsoWorkshopContext>>;
export function reportApprovalContext(access: ReportAccess, context: ReportContext) {
  return { ...context, reportApprovalsRead: hasWebCapability(access, 'em.approvals.read') };
}

const photoReference = z.object({ id: z.string().uuid(), file: z.string().nullable(),
  archive_path: z.string().optional(), private_legacy_image_path: z.string().optional() });
type PhotoReference = z.infer<typeof photoReference>;

export function projectReportsEnabled() {
  return reportCatalogEnabled() && process.env.EM_PROJECT_REPORTS_ENABLED === 'true';
}

export async function requireProjectReports() {
  if (!projectReportsEnabled()) throw new ReportCatalogError(404, 'Relatórios indisponíveis.');
  const access = await getWebUser();
  if (!access) throw new ReportCatalogError(401, 'Entre novamente para consultar relatórios.');
  if (!access.sso || !hasWebCapability(access, 'em.portal.read') || !hasWebCapability(access, 'em.projects.read')
    || !hasWebCapability(access, 'em.documents.read')) {
    throw new ReportCatalogError(403, 'Acesso aos relatórios não autorizado.');
  }
  return { ...access, sso: access.sso } satisfies ReportAccess;
}

function assertReportQuery(error: { code: string } | null) {
  if (!error) return;
  switch (error.code) {
    case 'PT404': throw new ReportCatalogError(404, 'A OS, a fonte ou o modelo está indisponível nesta oficina.');
    case '42501': throw new ReportCatalogError(403, 'Sem permissão para consultar esta OS ou as fontes selecionadas.');
    case 'PT409': throw new ReportCatalogError(409, 'Uma fonte foi alterada. Confira novamente para atualizar a prévia.');
    case 'PT413': throw new ReportCatalogError(413, 'A seleção excede o limite de fotos por relatório. Restrinja por etapa ou título.');
    default: throw new ReportCatalogError(503, 'Não foi possível consultar os relatórios da OS.');
  }
}

type WordDraftSource = { revision: number; version: number; types: string[] };

async function querySources(access: ReportAccess, context: ReportContext, project: string, template?: string, recordId?: string,
  submitted?: { occurrences: boolean; records?: string[]; draft?: WordDraftSource }) {
  const rpc = submitted?.records ? 'rm_sso_project_report_selected_sources_v1' : submitted ? 'rm_sso_project_report_submitted_v1'
    : recordId ? 'rm_sso_project_report_occurrence_v1' : 'rm_sso_project_report_sources_v1';
  const result = await reportDatabase().rpc(rpc, {
    p_session_hash: access.sso.sessionHash, p_context: { ...reportApprovalContext(access, context),
      ...(submitted?.draft ? { reportWordDraft: submitted.draft } : {}) }, p_project: project, p_template: template ?? null,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'),
    ...(submitted?.records ? { p_records: submitted.records }
      : submitted ? { p_record: recordId ?? null, p_occurrences: submitted.occurrences } : recordId ? { p_record: recordId } : {}),
  });
  assertReportQuery(result.error);
  return result.data as unknown;
}

export async function getProjectReportModels(access: ReportAccess, project: string, recordId?: string, expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (expectedWorkshop && context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  return projectReportListSchema.parse(await querySources(access, context, project, undefined, recordId,
    expectedWorkshop && recordId ? { occurrences: false } : undefined)).models;
}

export async function getSubmittedReportOccurrences(access: ReportAccess, project: string, expectedWorkshop: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  return querySources(access, context, project, undefined, undefined, { occurrences: true });
}

async function readImage(access: ReportAccess, reference: PhotoReference, signal: AbortSignal) {
  if (!reference.file) return null;
  const origin = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const source = 'project_photo';
  if (reference.archive_path !== undefined) {
    const signed = await signWorkshopArchive(reference.archive_path, origin);
    return signed ? relayLegacyWorkshopImage(signed, signal) : null;
  }
  if (reference.private_legacy_image_path !== undefined) {
    const signed = await signPrivateLegacyWorkshopImage(reference.file, reference.private_legacy_image_path, origin, source);
    return signed ? relayLegacyWorkshopImage(signed, signal) : null;
  }
  const target = workshopMediaTarget(reference.file, origin, source);
  if (!target) return null;
  const publicPrefix = `${target.origin}/storage/v1/object/public/${target.bucket}/`;
  if (target.bucket !== 'rm-documentos' && reference.file.startsWith(publicPrefix)) {
    return relayLegacyWorkshopImage(publicPrefix + target.path.split('/').map(encodeURIComponent).join('/'), signal);
  }
  const signed = await resolveWorkshopMedia(reference.file, origin, source, async (bucket, path) => {
    if (bucket === 'rm-documentos' && isNativeWorkshopMediaPath(path)) return signNativeWorkshopDocument(path);
    return (await access.client.storage.from(bucket).createSignedUrl(path, 60)).data?.signedUrl;
  });
  return signed ? relayLegacyWorkshopImage(signed, signal) : null;
}

export async function readReportPhoto(access: ReportAccess, raw: unknown, signal: AbortSignal, maximumBytes?: number): Promise<ReportPhotoContent | null> {
  try {
    const photo = photoReference.parse(raw);
    const source = await readImage(access, photo, signal);
    return source ? await readReportImageContent(source, signal, maximumBytes) : null;
  } catch (error) {
    if (error instanceof ReportSourceLimitError) throw error;
    return null;
  }
}

async function loadProjectReportPhotos(access: ReportAccess, context: ReportContext, project: string,
  photos: ReturnType<typeof collectReportPhotos>, signal: AbortSignal) {
  const output = new Map<string, ReportPhotoContent>();
  if (!photos.length) return output;
  if (photos.length > maxReportPhotos) assertReportQuery({ code: 'PT413' });
  const result = await reportDatabase().rpc('rm_sso_project_report_photo_refs_v1', {
    p_session_hash: access.sso.sessionHash, p_context: context, p_project: project, p_photos: photos,
  });
  assertReportQuery(result.error);
  const references = z.array(photoReference).parse(result.data);
  const expected = new Set(photos.map(photo => photo.id));
  if (references.length !== expected.size || references.some(ref => !expected.delete(ref.id))) {
    throw new ReportCatalogError(503, 'A origem das fotos não pôde ser confirmada.');
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(35_000)]);
  const photoBudget = reportPhotoByteBudget(references.length);
  let total = 0;
  for (let offset = 0; offset < references.length; offset += 4) {
    const batch = references.slice(offset, offset + 4);
    const content = await Promise.all(batch.map(reference => readReportPhoto(access, reference, deadline, photoBudget)));
    if (deadline.aborted) throw new ReportCatalogError(503, 'A conferência de fotos demorou demais. Tente novamente ou restrinja a seleção.');
    content.forEach((photo, index) => {
      if (!photo) return;
      total += photo.image.length;
      output.set(batch[index].id, photo);
    });
    if (total > maxReportSourceBytes) throw new ReportSourceLimitError();
  }
  return output;
}

export async function validateProjectReportWorkshop(access: ReportAccess, project: string, expected: string) {
  const latest = await readSsoWorkshopContext(access.sso);
  if (latest.workshop.id !== expected) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado. Entre novamente.');
  await querySources(access, latest, project);
}

export async function getProjectReportSnapshot(access: ReportAccess, project: string, template: string, signal: AbortSignal,
  recordId?: string, options?: { allowLegacyGallery: boolean; expectedWorkshop: string; submitted?: boolean; records?: string[]; draft?: WordDraftSource }) {
  const context = await readSsoWorkshopContext(access.sso);
  if (options && context.workshop.id !== options.expectedWorkshop) {
    throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
  }
  const sources = projectReportSourcesSchema.parse(await querySources(access, context, project, template, recordId,
    options?.submitted ? { occurrences: false, records: options.records, draft: options.draft } : undefined));
  const selected = new Set(sources.records.flatMap(record => {
    const occurrence = options?.submitted ? record.submitted : record.approved;
    return occurrence ? [occurrence.id] : [];
  }));
  if (sources.project.id !== project || sources.model.id !== template
    || (recordId && !selected.has(recordId)) || options?.records?.some(id => !selected.has(id))) {
    throw new ReportCatalogError(503, 'As fontes da OS não puderam ser confirmadas.');
  }
  const photoContext = await readSsoWorkshopContext(access.sso);
  if (photoContext.workshop.id !== context.workshop.id) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado. Entre novamente.');
  const bma = photoContext.workshop.code === 'BMA';
  const [legacy, records] = await Promise.all([
    options?.allowLegacyGallery && bma && hasWebCapability(access, 'em.photos.read') ? legacyReportGallery(sources, signal) : null,
    options?.submitted && bma && hasWebCapability(access, 'em.forms.read') ? loadReportLegacyForms(sources, signal) : sources.records,
  ]);
  if (legacy || records.some(form => form.submitted?.bubbleId)) await validateProjectReportWorkshop(access, project, context.workshop.id);
  const assets = legacy?.assets ?? await loadProjectReportPhotos(access, photoContext, project, collectReportPhotos(sources), signal);
  return { ...resolveProjectReport({ ...sources, records, photos: legacy?.photos ?? sources.photos }, assets),
    definition: sources.blueprint.definition, bindings: sources.blueprint.bindings, model: sources.model, workshop: context.workshop.id,
    formSources: records.map(record => ({ celula: record.cell_id, formulario: record.form_id, nome_celula: record.cell_name,
      nome_formulario: record.form_name, ocorrencia: (options?.submitted ? record.submitted : record.approved)?.id ?? null })),
    ...(legacy ? { legacyPhotos: { selected: legacy.photos.length, verified: legacy.assets.size } } : {}) };
}

export function projectReportErrorResponse(error: unknown) {
  if (error instanceof ReportSourceLimitError) {
    return Response.json({ error: 'O conteúdo excede o limite do relatório. Restrinja a seleção de fotos ou o número de blocos.' },
      { status: 413, headers: { 'Cache-Control': 'private, no-store' } });
  }
  const known = error instanceof ReportCatalogError || error instanceof WorkshopContextError || error instanceof CorporateAuthError;
  return Response.json({ error: known ? error.message : 'Não foi possível preparar o relatório da OS.' },
    { status: known ? error.status : 503, headers: { 'Cache-Control': 'private, no-store' } });
}
