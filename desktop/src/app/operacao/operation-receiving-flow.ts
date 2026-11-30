import type { BrowserReceivingReceipt, ProposedReceiving, readReceivingDraftFields } from '@/server/operation/receiving-plan';
import type { ReceivingPhotoType } from '@/shared/operation-receiving';

export type SavedReceiving = NonNullable<ReturnType<typeof readReceivingDraftFields>>;
export type ReceivingFile = File | 'retained' | null;
export type LocalPhoto = { key: string; type: ReceivingPhotoType; comment: string; file: ReceivingFile };
export type ReceivingInput = Omit<SavedReceiving, 'document' | 'photos'> & { document: ReceivingFile; photos: LocalPhoto[] };

export function receivingInput(draft: SavedReceiving): ReceivingInput {
  return { ...draft, document: draft.document ? 'retained' : null,
    photos: draft.photos.map(item => ({ ...item, file: 'retained' as const })) };
}

export class ReceivingProblem extends Error {
  constructor(readonly status: string) { super(status); }
}

export async function receivingRequest<T>(phase: 'buscar' | 'preparar' | 'arquivo' | 'confirmar', body: object | FormData) {
  const multipart = body instanceof FormData;
  const response = await fetch(`/operacao/recebimento/${phase}`, { method: 'POST', cache: 'no-store', redirect: 'error',
    ...(multipart ? {} : { headers: { 'Content-Type': 'application/json' } }), body: multipart ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(phase === 'arquivo' ? 120_000 : 38_000) });
  const value = await response.json();
  if (!response.ok || value.status !== 'ok') throw new ReceivingProblem(value.status ?? 'unavailable');
  return value as T;
}

type Draft = {
  proposal: ProposedReceiving;
  files: Map<string, File>;
  uploaded: Set<string>;
  ticket?: string;
  opening?: string;
  pending?: boolean;
};

export async function prepareReceiving(input: ReceivingInput, intent: 'draft' | 'submit'): Promise<Draft> {
  const files = new Map<string, File>();
  async function prepare(value: Exclude<ReceivingFile, null>): Promise<NonNullable<ProposedReceiving['document']>> {
    if (value === 'retained') return { retained: true as const };
    const mime = value.type;
    if (mime !== 'application/pdf' && mime !== 'image/jpeg' && mime !== 'image/png') throw new ReceivingProblem('format');
    const id = crypto.randomUUID();
    const hash = await crypto.subtle.digest('SHA-256', await value.arrayBuffer());
    const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    files.set(id, value);
    return { id, mime, size: value.size, sha256 };
  }
  const document = input.document ? await prepare(input.document) : null;
  const photos: ProposedReceiving['photos'] = [];
  for (const item of input.photos) {
    if (!item.file) continue;
    const file = await prepare(item.file);
    const photo = { key: item.key, type: item.type, comment: item.comment };
    if ('retained' in file) photos.push({ ...photo, file });
    else {
      const { mime } = file;
      if (mime === 'application/pdf') throw new ReceivingProblem('format');
      photos.push({ ...photo, file: { ...file, mime } });
    }
  }
  const proposal = { ...input, intent, saveId: crypto.randomUUID(), document, photos };
  return { proposal, files, uploaded: new Set() };
}

export async function sendReceiving(draft: Draft, progress: (message: string) => void,
  onOpened: () => void): Promise<{ receipt: BrowserReceivingReceipt } | { draft: SavedReceiving }> {
  const { intent, protocol } = draft.proposal;
  if (!draft.ticket) {
    const prepared = await receivingRequest<{ ticket: string }>('preparar', draft.proposal);
    if (!prepared.ticket) throw new ReceivingProblem('unavailable');
    draft.ticket = prepared.ticket;
  }
  const ticket = draft.ticket;
  if (intent === 'submit' && !draft.opening) {
    progress('Confirmando abertura…');
    const result = await receivingRequest<{ opening: string; pending: boolean }>('confirmar', { phase: 'open', ticket });
    if (!result.opening) throw new ReceivingProblem('unavailable');
    draft.opening = result.opening;
    draft.pending = result.pending;
    onOpened();
  }
  if (draft.pending !== false) {
    for (const [asset, file] of draft.files) {
      if (draft.uploaded.has(asset)) continue;
      const body = new FormData();
      body.set('ticket', ticket);
      if (draft.opening) body.set('opening', draft.opening);
      body.set('asset', asset);
      body.set('file', file);
      progress(`Enviando arquivo ${draft.uploaded.size + 1} de ${draft.files.size}…`);
      const result = await receivingRequest<{ asset: string }>('arquivo', body);
      if (result.asset !== asset) throw new ReceivingProblem('unavailable');
      draft.uploaded.add(asset);
    }
  }
  if (intent === 'draft') {
    progress('Salvando rascunho no banco…');
    const result = await receivingRequest<{ draft: SavedReceiving }>('confirmar', { phase: 'save', ticket });
    if (result.draft?.protocol !== protocol || result.draft.revision !== draft.proposal.revision + 1) throw new ReceivingProblem('unavailable');
    return result;
  }
  progress('Conferindo o recebimento no banco…');
  const result = await receivingRequest<{ receipt: BrowserReceivingReceipt }>('confirmar', { phase: 'complete', ticket, opening: draft.opening });
  if (result.receipt?.protocol !== protocol) throw new ReceivingProblem('unavailable');
  return result;
}
