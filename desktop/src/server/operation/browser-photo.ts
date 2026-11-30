import { createHash } from 'node:crypto';
import { z } from 'zod';
import { MAX_OPERATION_PHOTO_BYTES, MAX_OPERATION_PHOTO_CAPTION, MAX_OPERATION_PHOTO_TITLE } from '../../shared/operation-photo';
import { attachmentSignatureMatches } from '../web/project-dossier-policy';
import { AttachmentBodyTooLarge, boundedAttachmentForm } from '../web/project-dossier-upload';
import { openSso, sealSso } from '../web/sso-crypto';
import { projectAllocationBinding } from './project-activity';
import { nativeMediaUpload } from './media-upload-policy';

const proof = projectAllocationBinding.extend({ slot: z.uuid().nullable() });
type PhotoProof = z.infer<typeof proof>;

export function issuePhotoProof(binding: PhotoProof) {
  return sealSso(proof.parse(binding), 'operation-photo');
}

export function openPhotoProof(value: string, actor: Omit<PhotoProof, 'slot' | 'allocation'>) {
  try {
    const result = proof.parse(openSso(value, 'operation-photo'));
    if (result.device === actor.device && result.operator === actor.operator && result.workshop === actor.workshop
      && result.cell === actor.cell && result.project === actor.project) return result;
  } catch { /* The binding is checked against the authenticated request. */ }
  return null;
}

const write = z.object({
  proof: z.string().min(1).max(2048), protocol: z.uuidv4().transform(id => id.toLowerCase()),
  title: z.string().trim().max(MAX_OPERATION_PHOTO_TITLE).refine(value => !value.includes('\0')),
  caption: z.string().max(MAX_OPERATION_PHOTO_CAPTION).refine(value => !value.includes('\0')),
}).strict();
const mime = z.enum(['image/jpeg', 'image/png']);
const metadataLimit = 64 * 1024;

export async function readBrowserPhotoRequest(request: Request) {
  if (!/^multipart\/form-data;\s*boundary=/i.test(request.headers.get('content-type') ?? '')) return { status: 'format' as const };
  try {
    const form = await boundedAttachmentForm(request, MAX_OPERATION_PHOTO_BYTES + metadataLimit + 16_384);
    const metadata = form.get('input'), file = form.get('file');
    if ([...form.keys()].length !== 2 || form.getAll('input').length !== 1 || form.getAll('file').length !== 1
      || typeof metadata !== 'string' || Buffer.byteLength(metadata) > metadataLimit || !file || typeof file === 'string') {
      return { status: 'invalid' as const };
    }
    const input = write.parse(JSON.parse(metadata));
    if (file.size > MAX_OPERATION_PHOTO_BYTES) return { status: 'tooLarge' as const };
    const type = mime.safeParse(file.type);
    if (file.size < 1 || !type.success) return { status: 'format' as const };
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!attachmentSignatureMatches(bytes, type.data)) return { status: 'format' as const };
    return { status: 'ok' as const, input, bytes, mime: type.data };
  } catch (error) {
    return { status: error instanceof AttachmentBodyTooLarge ? 'tooLarge' as const : 'invalid' as const };
  }
}

type PhotoRequest = Extract<Awaited<ReturnType<typeof readBrowserPhotoRequest>>, { status: 'ok' }>;
export function browserPhotoUpload(binding: PhotoProof, request: PhotoRequest) {
  const { slot, project, cell, allocation, operator, workshop } = binding;
  const { protocol, title, caption } = request.input;
  if (slot ? title !== '' : !title) return null;
  // One asset per browser protocol makes an altered retry conflict in the native upload reservation.
  const reference = `file:///browser-operation/${protocol}.${request.mime === 'image/jpeg' ? 'jpg' : 'png'}`;
  return nativeMediaUpload.parse({ workshopOrigin: workshop, submission: protocol, asset: protocol,
    operation: 'rm_record_cell_photo_v1', kind: 'photo', reference, mime: request.mime, size: request.bytes.length,
    sha256: createHash('sha256').update(request.bytes).digest('hex'),
    payload: { p_foto_id: slot, p_projeto_id: project, p_celula_id: cell, p_celula_projeto_id: allocation,
      p_foto_url: reference, p_legenda: caption, p_titulo: slot ? null : title,
      p_cadastro_foto_id: null, p_categoria_foto: slot ? 'obrigat_ria' : 'complementar', p_operador_id: operator } });
}

const photoReceipt = z.object({ foto_id: z.uuid(), categoria_foto: z.enum(['obrigat_ria', 'complementar']),
  confirmacao: z.object({ projeto_id: z.uuid() }), fotos_obrigatorias_pendentes_na_celula: z.number().int().nonnegative() });

export function confirmedBrowserPhoto(value: unknown, target: Pick<PhotoProof, 'slot' | 'project'>) {
  const parsed = photoReceipt.safeParse(value);
  if (!parsed.success) return null;
  const result = parsed.data;
  if (result.confirmacao.projeto_id !== target.project || (target.slot
    ? result.foto_id !== target.slot || result.categoria_foto !== 'obrigat_ria'
    : result.categoria_foto !== 'complementar')) return null;
  return { photo: result.foto_id, remainingRequired: result.fotos_obrigatorias_pendentes_na_celula };
}
