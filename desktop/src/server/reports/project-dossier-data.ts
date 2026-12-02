import { createHash } from 'node:crypto';
import { z } from 'zod';
import { hasWebCapability } from '@/server/web/auth-policy';
import { attachmentSignatureMatches } from '@/server/web/project-dossier-policy';
import { signNativeWorkshopDocument, signProjectReport, signWorkshopArchive, signWorkshopDossierDocument } from '@/server/web/project-dossier-storage';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { isNativeWorkshopMediaPath, resolveWorkshopMedia } from '@/server/web/workshop-media';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';
import { type DossierPdfItem } from './project-dossier-pdf';
import { readReportPhoto, reportApprovalContext, type ReportAccess } from './project-report-data';

const id = z.string().uuid().transform(value => value.toLowerCase());
const source = z.enum(['report', 'document', 'attachment', 'photo']);
const kind = z.enum(['laudo', 'ensaio', 'fotos', 'comparativo', 'anexo']);
const time = z.string().datetime({ offset: true });
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const dossierSelectionItemSchema = z.object({ id, source, updated_at: time }).strict();
export const dossierSelectionSchema = z.array(dossierSelectionItemSchema).min(1).max(60).refine(items =>
  new Set(items.map(item => `${item.source}:${item.id}`)).size === items.length);
export type DossierSelection = z.infer<typeof dossierSelectionSchema>;
const project = z.object({
  id, os: z.string().nullable(), client: z.string().nullable(), equipment: z.string().nullable(),
  workshop: z.string(), updated_at: time,
});
const title = z.object({ id, source, kind, updated_at: time, title: z.string() });
const candidate = title.extend({ revision: z.number().int().positive().nullable(), model_version: z.number().int().positive().nullable() });
const selected = title.extend({ caption: z.string().nullable(), needs_forms: z.boolean(), needs_photos: z.boolean(),
  needs_approvals: z.literal(true).optional(), reference: z.unknown() });
type Selected = z.infer<typeof selected>;

const reportReference = z.object({ object_path: z.string(), sha256,
  byte_size: z.number().int().positive(), mime: z.literal('application/pdf') });
const documentReference = z.object({ file: z.string().nullable(), archive_path: z.string().optional(), web_dossier_path: z.string().optional() });
const allowedMime = ['application/pdf', 'image/jpeg', 'image/png'] as const;
const limit = 20 * 1024 * 1024;
export const dossierManifestItemSchema = dossierSelectionItemSchema.extend({
  title: z.string(), kind, sha256, mime: z.enum(allowedMime), needs_forms: z.boolean(), needs_photos: z.boolean(),
  needs_approvals: z.literal(true).optional(),
}).strip();
export const frozenDossierSchema = z.object({
  cover: project, selection: dossierSelectionSchema, manifest: z.array(dossierManifestItemSchema).min(1).max(60),
});

async function query(access: ReportAccess, projectId: string, selection?: DossierSelection, expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(access.sso);
  if (expectedWorkshop && context.workshop.id !== expectedWorkshop) throw new ReportCatalogError(403, 'O vínculo com a oficina foi alterado.');
  const result = await reportDatabase().rpc('rm_sso_project_dossier_sources_v1', {
    p_session_hash: access.sso.sessionHash, p_context: reportApprovalContext(access, context), p_project: projectId,
    p_forms: hasWebCapability(access, 'em.forms.read'), p_photos: hasWebCapability(access, 'em.photos.read'), p_selection: selection ?? null,
  }).abortSignal(AbortSignal.timeout(20_000));
  if (result.error) {
    switch (result.error.code) {
      case 'PT404': throw new ReportCatalogError(404, 'Uma fonte selecionada está indisponível nesta OS.');
      case '42501': throw new ReportCatalogError(403, 'A oficina atual não tem acesso ao dossiê ou às fontes selecionadas.');
      case 'PT409': throw new ReportCatalogError(409, 'As fontes do dossiê mudaram. Atualize a seleção.');
      case '22023': throw new ReportCatalogError(400, 'Confira a seleção e a ordem dos documentos.');
      default: throw new ReportCatalogError(503, 'Não foi possível consultar as fontes do dossiê.');
    }
  }
  return { data: result.data as unknown, workshop: context.workshop.id };
}

export async function getDossierSources(access: ReportAccess, projectId: string, expectedWorkshop?: string) {
  const { data } = await query(access, projectId, undefined, expectedWorkshop);
  return z.object({ project, sources: z.array(candidate) }).parse(data);
}

async function readDocument(url: string, budget: number, signal: AbortSignal) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
  const length = Number(response.headers.get('content-length'));
  if (response.status !== 200 || !response.body || length > budget) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > budget) return null;
      chunks.push(value);
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  const mime = allowedMime.find(name => attachmentSignatureMatches(bytes, name));
  return mime ? { bytes: Uint8Array.from(bytes), mime, sha256: createHash('sha256').update(bytes).digest('hex') } : null;
}

async function dossierDocumentUrl(access: ReportAccess, projectId: string, item: Selected) {
  if (item.source === 'report') {
    const value = reportReference.safeParse(item.reference);
    if (!value.success || value.data.object_path !== `web-reports/${projectId}/${item.id}.pdf`) return null;
    const signed = await signProjectReport(projectId, item.id);
    return signed ? { signed, expected: value.data } : null;
  }
  const value = documentReference.safeParse(item.reference);
  if (!value.success || !value.data.file) return null;
  const origin = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const media = value.data;
  const signed = media.archive_path ? await signWorkshopArchive(media.archive_path, origin)
    : await resolveWorkshopMedia(media.file!, origin, 'document', async (bucket, path) => {
      if (bucket !== 'rm-documentos' || path.startsWith('web-reports/')) return undefined;
      if (path.startsWith('web-dossier/')) return media.web_dossier_path === path && path.startsWith(`web-dossier/${projectId}/`)
        ? signWorkshopDossierDocument(path) : undefined;
      if (isNativeWorkshopMediaPath(path)) return signNativeWorkshopDocument(path);
      return (await access.client.storage.from(bucket).createSignedUrl(path, 60)).data?.signedUrl;
    });
  return signed ? { signed, expected: null } : null;
}

async function readSource(access: ReportAccess, projectId: string, item: Selected, budget: number, signal: AbortSignal) {
  if (item.source === 'photo') {
    const source = await readReportPhoto(access, item.reference, signal);
    if (!source) return null;
    const comma = source.image.indexOf(',');
    const bytes = Uint8Array.from(Buffer.from(source.image.slice(comma + 1), 'base64'));
    const mime = source.image.startsWith('data:image/png;') ? 'image/png' as const : 'image/jpeg' as const;
    return bytes.length <= budget ? { bytes, mime, sha256: source.sha256 } : null;
  }
  const located = await dossierDocumentUrl(access, projectId, item);
  if (!located) return null;
  const document = await readDocument(located.signed, budget, signal);
  const { expected } = located;
  if (expected && (expected.sha256 !== document?.sha256 || expected.mime !== document.mime
    || expected.byte_size !== document.bytes.length)) return null;
  return document;
}

export async function resolveDossierSelection(access: ReportAccess, projectId: string, selection: DossierSelection, signal: AbortSignal,
  expectedWorkshop?: string) {
  const result = await query(access, projectId, selection, expectedWorkshop);
  const { project: cover, sources } = z.object({ project, sources: z.array(selected) }).parse(result.data);
  if (cover.id !== projectId || sources.length !== selection.length
    || sources.some((item, index) => item.source !== selection[index].source || item.id !== selection[index].id)) {
    throw new ReportCatalogError(503, 'A ordem das fontes não pôde ser confirmada.');
  }
  const parts: DossierPdfItem[] = [];
  const manifest = [];
  const pending = [];
  let remaining = limit;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(55_000)]);
  for (const item of sources) {
    const content = await readSource(access, projectId, item, remaining, deadline).catch(() => null);
    if (deadline.aborted) throw new ReportCatalogError(503, 'A conferência das fontes do dossiê excedeu o tempo. Tente novamente.');
    if (!content) {
      pending.push({ id: item.id, source: item.source, title: item.title,
        message: 'Arquivo indisponível, ilegível ou fora dos limites de formato e tamanho.' });
      continue;
    }
    remaining -= content.bytes.length;
    parts.push({ id: `${item.source}:${item.id}`, kind: item.kind, title: item.title, caption: item.caption ?? undefined,
      mime: content.mime, bytes: content.bytes });
    manifest.push({ id: item.id, source: item.source, updated_at: item.updated_at, sha256: content.sha256, mime: content.mime,
      needs_forms: item.needs_forms, needs_photos: item.needs_photos, title: item.title, kind: item.kind,
      ...(item.needs_approvals ? { needs_approvals: item.needs_approvals } : {}) });
  }
  const digest = createHash('sha256').update(JSON.stringify({ cover, manifest })).digest('hex');
  return { cover, parts, manifest, pending, digest, workshop: result.workshop };
}
