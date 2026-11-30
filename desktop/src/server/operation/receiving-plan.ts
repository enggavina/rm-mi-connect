import { createHash } from 'node:crypto';
import { z } from 'zod';
import { openSso, sealSso, FORM_PLAN_ENVELOPE } from '../web/sso-crypto';
import { MAX_PROJECT_ATTACHMENT_BYTES } from '../web/project-dossier-policy';
import { nativeMediaStoragePath, nativeMediaUpload } from './media-upload-policy';
import { MAX_OPERATION_PHOTO_BYTES } from '../../shared/operation-photo';
import { RECEIVING_PHOTO_TITLES, RECEIVING_PLATE, receivingPhotoTitle } from '../../shared/operation-receiving';

const id = z.uuid();
const text = (max: number) => z.string().max(max).refine(value => !value.includes('\u0000'));
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const owner = z.object({ workshop: id, device: id, operator: id }).strict();
type Actor = z.infer<typeof owner>;
const projectId = id.nullable();
export const receivingLookup = z.object({ kind: z.enum(['clients', 'client_id', 'project']), query: text(100).trim() }).strict()
  .refine(value => value.kind === 'clients' || value.query.length > 0);
export type ReceivingLookup = z.infer<typeof receivingLookup>;
export const receivingChoice = z.object({ id, name: z.string() });
export const receivingProject = z.object({ id, number: z.string().nullable(), name: z.string().nullable(), equipment: z.string().nullable(),
  client_id: id.nullable(), client: z.string().nullable() });
export type ReceivingChoice = z.infer<typeof receivingChoice>;
export type ReceivingProject = z.infer<typeof receivingProject>;
export const receivingDraft = z.object({ id, revision, state: z.enum(['draft', 'finalized']), payload: z.record(z.string(), z.unknown()),
  result: z.unknown().optional() });
export type ReceivingDraft = z.infer<typeof receivingDraft>;

const photoMime = z.enum(['image/jpeg', 'image/png']);
const file = z.object({ id: z.uuidv4(), mime: z.enum(['image/jpeg', 'image/png', 'application/pdf']),
  size: z.number().int().positive().max(MAX_PROJECT_ATTACHMENT_BYTES), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const photoFile = file.extend({ mime: photoMime, size: z.number().int().positive().max(MAX_OPERATION_PHOTO_BYTES) });
const retained = z.object({ retained: z.literal(true) }).strict();
const photoType = z.enum(RECEIVING_PHOTO_TITLES.map(option => option.value));
const plate = z.enum(RECEIVING_PLATE.map(option => option.value));
const photoKey = text(150).min(1).refine(value => value !== 'nota-fiscal');
const photo = z.object({ key: photoKey, type: photoType, comment: text(2000), file: z.union([photoFile, retained]) }).strict();
export const proposedReceiving = z.object({ protocol: id, revision, intent: z.enum(['draft', 'submit']), step: z.number().int().min(0).max(2),
  projectId, customerId: id, arrival: z.iso.datetime({ offset: true }), invoice: text(180), description: text(5000),
  plate, events: text(5000), document: z.union([file, retained]).nullable(), photos: z.array(photo).max(50), saveId: z.uuidv4() }).strict()
  .refine(value => value.intent === 'draft' || value.photos.length > 0)
  .refine(value => new Set(value.photos.map(item => item.key)).size === value.photos.length);
export type ProposedReceiving = z.infer<typeof proposedReceiving>;
const manifestAsset = file.extend({ kind: z.enum(['photo', 'document']) });
type Asset = z.infer<typeof manifestAsset>;
export const receivingPlanTicket = z.string().min(1).max(FORM_PLAN_ENVELOPE);
const planSchema = z.object({ owner, protocol: id, revision, intent: z.enum(['draft', 'submit']), saveId: id, projectId,
  customerId: id, snapshot: z.record(z.string(), z.unknown()), assets: z.array(manifestAsset).max(51) }).strict();
export type ReceivingPlan = z.infer<typeof planSchema>;
export const openingProof = z.string().min(1).max(1024);
export const receivingPlanAction = z.object({ phase: z.enum(['open', 'save', 'complete']), ticket: receivingPlanTicket,
  opening: openingProof.optional() }).strict();
const receiptSchema = z.object({ project: id, equipment: id, protocol: id }).strict();
export type BrowserReceivingReceipt = z.infer<typeof receiptSchema>;
const openingSchema = receiptSchema.extend({ digest: z.string() });
const digest = (ticket: string) => createHash('sha256').update(ticket).digest('hex');

export function issueReceivingOpening(ticket: string, receipt: BrowserReceivingReceipt) {
  return sealSso({ ...receipt, digest: digest(ticket) }, 'operation-receiving-opening');
}

export function readReceivingOpening(ticket: string, proof: string | undefined) {
  if (!proof) return null;
  try {
    const receipt = openingSchema.parse(openSso(proof, 'operation-receiving-opening'));
    return receipt.digest === digest(ticket) ? receipt : null;
  } catch { return null; }
}
const fileExtension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' } as const;
const localReference = (asset: Asset) => `file:///browser-receiving/${asset.id}.${fileExtension[asset.mime]}`;
const sourceUrl = z.string().max(2048).regex(/^https:\/\//);
const storedPhoto = z.object({ id: photoKey, tipo: photoType, uri: sourceUrl, comentario: text(2000).optional() });
const savedPhotos = z.array(storedPhoto).max(50);
const savedText = (value: unknown) => typeof value === 'string' ? value : '';

export function readReceivingDraftFields(draft: ReceivingDraft) {
  const raw = draft.payload;
  const photos = savedPhotos.safeParse(raw.fotos ?? []);
  const paper = raw.arquivoNotaFiscal ? sourceUrl.safeParse(raw.arquivoNotaFiscal) : null;
  const arrival = z.iso.datetime({ offset: true }).safeParse(raw.chegada);
  if (raw.version !== 2 || raw.id !== draft.id || draft.state !== 'draft' || !photos.success || paper?.success === false) return null;
  return {
    protocol: draft.id, revision: draft.revision, step: z.number().int().min(0).max(2).safeParse(raw.step).data ?? 0,
    projectId: id.safeParse(raw.projeto_id).data ?? null, customerId: id.safeParse(raw.cliente).data ?? '',
    arrival: arrival.data ?? '', invoice: savedText(raw.notaFiscal), description: savedText(raw.descricaoEquipamento),
    plate: plate.parse(plate.safeParse(raw.placaMotor).data ?? ''), events: savedText(raw.eventualidades),
    document: paper?.success === true,
    photos: photos.data.map(item => ({ key: item.id, type: item.tipo, comment: item.comentario ?? '' })),
  };
}

export function receivingDraftMedia(draft: ReceivingDraft, slot: string) {
  if (slot === 'nota-fiscal') return sourceUrl.safeParse(draft.payload.arquivoNotaFiscal).data;
  const photos = savedPhotos.safeParse(draft.payload.fotos);
  return photos.success ? photos.data.find(photo => photo.id === slot)?.uri : undefined;
}

export function prepareReceivingPlan(proposal: ProposedReceiving, actor: Actor, draft: ReceivingDraft | null) {
  if (draft && (!readReceivingDraftFields(draft) || draft.id !== proposal.protocol || draft.revision !== proposal.revision)) return null;
  const previous = draft?.payload ?? {};
  if (previous.projeto_id && previous.projeto_id !== proposal.projectId) return null;
  const assets: Asset[] = [];
  function take(reference: ProposedReceiving['document'], kind: Asset['kind'], url?: string) {
    if (!reference) return '';
    if ('retained' in reference) return url ?? '';
    const asset = { ...reference, kind };
    assets.push(asset);
    return localReference(asset);
  }
  const paper = take(proposal.document, 'document', draft ? receivingDraftMedia(draft, 'nota-fiscal') : undefined);
  const photos = proposal.photos.map(photo => {
    const uri = take(photo.file, 'photo', draft ? receivingDraftMedia(draft, photo.key) : undefined);
    return { id: photo.key, uri, tipo: photo.type, comentario: photo.comment };
  });
  if ((!paper && proposal.document) || photos.some(photo => !photo.uri) || new Set(assets.map(asset => asset.id)).size !== assets.length) return null;
  const snapshot = { ...previous, version: 2, id: proposal.protocol, step: proposal.step, submitted: false, cliente: proposal.customerId,
    chegada: proposal.arrival, notaFiscal: proposal.invoice, arquivoNotaFiscal: paper, descricaoEquipamento: proposal.description,
    placaMotor: proposal.plate, eventualidades: proposal.events, fotos: photos, ...(proposal.projectId && { projeto_id: proposal.projectId }) };
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 900_000) return null;
  return sealSso(planSchema.parse({ owner: actor, protocol: proposal.protocol, revision: proposal.revision, intent: proposal.intent,
    saveId: proposal.saveId, projectId: proposal.projectId, customerId: proposal.customerId, snapshot, assets }), 'operation-receiving-plan');
}

export function openReceivingPlan(ticket: string, actor: Actor): ReceivingPlan | null {
  try {
    const plan = planSchema.parse(openSso(ticket, 'operation-receiving-plan'));
    return plan.owner.device === actor.device && plan.owner.operator === actor.operator && plan.owner.workshop === actor.workshop ? plan : null;
  } catch { return null; }
}

export function receivingUpload(plan: ReceivingPlan, assetId: string) {
  const asset = plan.assets.find(item => item.id === assetId);
  if (!asset) return null;
  const reference = localReference(asset);
  const { id: media, ...metadata } = asset;
  return nativeMediaUpload.parse({ ...metadata, asset: media, workshopOrigin: plan.owner.workshop, submission: plan.protocol,
    operation: 'receiving_draft', reference, payload: { p_receiving_draft_id: plan.protocol, p_operador_id: plan.owner.operator,
      p_cliente_id: plan.customerId, p_projeto_id: plan.projectId, ...(asset.kind === 'document'
        ? { p_arquivo_nota_fiscal_url: reference } : { p_fotos_recebimento: [{ foto_url: reference }] }) } });
}

export function receivingSnapshot(plan: ReceivingPlan, origin?: string) {
  const urls = new Map(origin ? plan.assets.map(asset => [localReference(asset),
    `${origin}/storage/v1/object/authenticated/rm-documentos/${nativeMediaStoragePath({
      workshopOrigin: plan.owner.workshop, submission: plan.protocol, asset: asset.id, mime: asset.mime,
    })}`]) : []);
  const resolve = (value: string) => urls.get(value) ?? value;
  const photos = (plan.snapshot.fotos as { id: string; uri: string; tipo: string; comentario: string }[])
    .map(photo => ({ ...photo, uri: resolve(photo.uri) }));
  return { ...plan.snapshot, fotos: photos, arquivoNotaFiscal: resolve(savedText(plan.snapshot.arquivoNotaFiscal)) };
}

export function receivingPayload(plan: ReceivingPlan, origin?: string) {
  const snapshot: Record<string, unknown> = receivingSnapshot(plan, origin);
  const equipment: Record<string, unknown> = { ...z.record(z.string(), z.unknown()).safeParse(snapshot.equipamento).data,
    descricao: savedText(snapshot.descricaoEquipamento).trim(), placa_motor: snapshot.placaMotor || null };
  for (const key of ['fp', 'fs', 'numero_cabos']) {
    const raw = equipment[key];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const value = Number(raw.replace(',', '.'));
    if (Number.isFinite(value) && (key !== 'numero_cabos' || (Number.isInteger(value) && value >= 0))) equipment[key] = value;
  }
  const photos = snapshot.fotos as ReturnType<typeof receivingSnapshot>['fotos'];
  const payload: Record<string, unknown> = { p_operador_id: plan.owner.operator, p_cliente_id: plan.customerId,
    p_chegada_equipamento: snapshot.chegada, p_nota_fiscal: savedText(snapshot.notaFiscal).trim() || null,
    p_arquivo_nota_fiscal_url: snapshot.arquivoNotaFiscal || null, p_descricao_equipamento: equipment.descricao, p_eventualidades: snapshot.eventualidades,
    p_equipamento: equipment, p_fotos_recebimento: photos.map((photo, index) => ({ foto_url: photo.uri,
      titulo: receivingPhotoTitle(photo.tipo), tipo_recebimento: photo.tipo, legenda: photo.comentario.trim() || null,
      numero: index + 1, categoria_foto: 'obrigat_ria' })),
    p_receiving_draft_id: plan.protocol, p_receiving_draft_revision: plan.revision,
    p_receiving_draft_save_id: null, p_receiving_draft_snapshot: snapshot,
  };
  for (const [local, remote] of [['tipo', 'p_tipo_equipamento_id'], ['numero', 'p_numero_projeto'], ['nome', 'p_nome_projeto'],
    ['contato', 'p_contato'], ['proprietario', 'p_proprietario'], ['projeto_id', 'p_projeto_id'], ['qr', 'p_qrcode_value']] as const) {
    if (snapshot[local]) payload[remote] = snapshot[local];
  }
  return payload;
}
