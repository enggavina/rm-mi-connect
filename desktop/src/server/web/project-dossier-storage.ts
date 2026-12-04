import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { required } from '../config';
import { attachmentSignatureMatches, projectAttachmentPath, type ProjectAttachmentInput } from './project-dossier-policy';
import type { WorkshopMediaSource } from '@/shared/workshop-media';
import { isNativeWorkshopMediaPath, isWorkshopDossierPath, photoThumbnailTransform, resolvePrivateLegacyWorkshopImage, resolveWorkshopArchive,
  resolveWorkshopMedia } from './workshop-media';

function workshopStorage(bucket = 'rm-documentos') {
  const url = required('SUPABASE_URL');
  if (url !== 'https://ellpxfbsrbhblyizvbbk.supabase.co') throw new Error('Invalid EM storage target');
  return createClient(url, required('EM_SSO_BRIDGE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (resource, init) => fetch(resource, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30_000) }) } }).storage.from(bucket);
}

function reportObjectPath(projectId: string, jobId: string) {
  const uuidSegment = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (!uuidSegment.test(projectId) || !uuidSegment.test(jobId)) throw new Error('Invalid project report object');
  return `web-reports/${projectId}/${jobId}.pdf`;
}

/** The report job owns this path. Recover an upload that may have succeeded before a crash. */
export async function findStoredProjectReport(projectId: string, jobId: string) {
  const bucket = workshopStorage();
  const path = reportObjectPath(projectId, jobId);
  const response = await bucket.download(path);
  if (response.error) {
    const { status, statusCode } = response.error as { status?: number; statusCode?: string };
    if (status === 404 || statusCode === '404' || status === 400 && /not found/i.test(response.error.message)) return null;
    throw new Error('Could not check the report object');
  }
  if (!response.data || response.data.size < 1 || response.data.size > 20 * 1024 * 1024) throw new Error('Invalid report object');
  const bytes = new Uint8Array(await response.data.arrayBuffer());
  if (!attachmentSignatureMatches(bytes, 'application/pdf')) throw new Error('Invalid report file');
  return { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
}

export async function storeProjectReport(projectId: string, jobId: string, bytes: Uint8Array) {
  const path = reportObjectPath(projectId, jobId);
  if (bytes.length < 1 || bytes.length > 20 * 1024 * 1024) throw new Error('Report exceeds size limit');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await storeImmutableDocument(path, bytes, 'application/pdf', sha256);
  return { sha256, bytes: bytes.length };
}

/** Sign only the exact derived path after the report's access and receipt have been confirmed. */
export async function signProjectReport(projectId: string, jobId: string) {
  const path = reportObjectPath(projectId, jobId);
  const origin = required('SUPABASE_URL');
  return resolveWorkshopMedia(`${origin}/storage/v1/object/authenticated/rm-documentos/${path}`, origin, 'document', async (_bucket, safePath) => {
    const { data, error } = await workshopStorage().createSignedUrl(safePath, 60);
    return error ? undefined : data?.signedUrl;
  });
}

// Call after the workshop reader confirms the exact stored attachment.
export async function signNativeWorkshopDocument(path: string, thumbnail = false) {
  if (!isNativeWorkshopMediaPath(path)) return undefined;
  const { data, error } = await workshopStorage().createSignedUrl(path, 60, thumbnail ? photoThumbnailTransform : undefined);
  return error ? undefined : data?.signedUrl;
}

export async function signWorkshopDossierDocument(path: string) {
  if (!isWorkshopDossierPath(path)) return undefined;
  const { data, error } = await workshopStorage().createSignedUrl(path, 60);
  return error ? undefined : data?.signedUrl;
}

export async function signWorkshopArchive(path: unknown, origin: string, thumbnail = false) {
  return resolveWorkshopArchive(path, origin, async (_bucket, safePath) => {
    const { data } = await workshopStorage().createSignedUrl(safePath, 60, thumbnail ? photoThumbnailTransform : undefined);
    return data?.signedUrl;
  }, undefined, thumbnail);
}

export async function signPrivateLegacyWorkshopImage(reference: string, path: unknown, origin: string, source: WorkshopMediaSource, thumbnail = false) {
  return resolvePrivateLegacyWorkshopImage(reference, path, origin, source, async (bucket, safePath) => {
    const { data } = await workshopStorage(bucket).createSignedUrl(safePath, 60, thumbnail ? photoThumbnailTransform : undefined);
    return data?.signedUrl;
  }, thumbnail);
}

/** Only this immutable, server-derived namespace uses the private EM credential. */
export async function storeProjectAttachment(input: ProjectAttachmentInput, bytes: Uint8Array): Promise<void> {
  if (bytes.length !== input.byte_size) throw new Error('Attachment does not match its frozen request');
  await storeImmutableDocument(projectAttachmentPath(input.projeto_id, input.submissionId, input.mime_type), bytes, input.mime_type, input.sha256);
}

export async function storeImmutableDocument(path: string, bytes: Uint8Array, mime: ProjectAttachmentInput['mime_type'], sha256: string): Promise<void> {
  if (createHash('sha256').update(bytes).digest('hex') !== sha256 || !attachmentSignatureMatches(bytes, mime)) {
    throw new Error('Attachment does not match its frozen request');
  }
  await storeWorkshopObject(path, bytes, mime, sha256);
}

const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const wordPath = /^web-reports\/word\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/([a-f0-9]{64})\.docx$/;
const maxWordBytes = 12 * 1024 * 1024;

export async function storeWordReportModel(path: string, bytes: Uint8Array, sha256: string) {
  if (wordPath.exec(path)?.[1] !== sha256 || bytes.length > maxWordBytes
    || Buffer.from(bytes.subarray(0, 4)).toString('hex') !== '504b0304'
    || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Invalid Word template');
  await storeWorkshopObject(path, bytes, wordMime, sha256);
}

export async function readStoredWordReportModel(path: string, sha256: string) {
  if (wordPath.exec(path)?.[1] !== sha256) return null;
  const { data, error } = await workshopStorage().download(path);
  if (error || !data || data.size < 4 || data.size > maxWordBytes) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  return createHash('sha256').update(bytes).digest('hex') === sha256 ? bytes : null;
}

function hostedWordPath(project: string, generation: string, format: 'docx' | 'pdf') {
  return reportObjectPath(project, generation).replace('.pdf', `/relatorio.${format}`).replace('web-reports/', 'web-reports/hosted/');
}

export async function storeHostedWordOutput(project: string, generation: string, documents: { docx: Uint8Array; pdf: Uint8Array }) {
  await Promise.all((['docx', 'pdf'] as const).map(format => storeWorkshopObject(hostedWordPath(project, generation, format),
    documents[format], format === 'docx' ? wordMime : 'application/pdf', createHash('sha256').update(documents[format]).digest('hex'))));
}

export async function readHostedWordPdf(project: string, generation: string) {
  const { data, error } = await workshopStorage().download(hostedWordPath(project, generation, 'pdf'));
  if (error || !data || data.size < 5 || data.size > 20 * 1024 * 1024) return null;
  return new Uint8Array(await data.arrayBuffer());
}

export async function signHostedWordOutput(project: string, generation: string, format: 'docx' | 'pdf', inline = false) {
  const { data, error } = await workshopStorage().createSignedUrl(hostedWordPath(project, generation, format), 60,
    inline && format === 'pdf' ? undefined : { download: `relatorio.${format}` });
  return error ? undefined : data?.signedUrl;
}

async function storeWorkshopObject(path: string, bytes: Uint8Array, mime: string, sha256: string) {
  const bucket = workshopStorage();
  const result = await bucket.upload(path, bytes, { upsert: false, contentType: mime, metadata: { sha256 } });
  if (!result.error) return;
  // A lost response may leave the exact object in place. Never overwrite it.
  if (!['409', '400'].includes(String((result.error as { statusCode?: string }).statusCode))
    || !/already exists|duplicate/i.test(result.error.message)) throw new Error('Attachment upload could not be confirmed');
  const existing = await bucket.download(path);
  if (existing.error || !existing.data || existing.data.size !== bytes.length) throw new Error('Existing attachment differs');
  const actual = new Uint8Array(await existing.data.arrayBuffer());
  if (createHash('sha256').update(actual).digest('hex') !== sha256) throw new Error('Existing attachment differs');
}
