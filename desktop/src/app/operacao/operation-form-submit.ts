import type { ProposedField, ProposedForm } from '@/server/operation/form-evidence';
import type { EvidenceValue } from './operation-form-evidence';

export type FormEvidenceDraft = Omit<ProposedField, 'evidence'> & { evidence?: EvidenceValue[] };
export type FormReceipt = { id: string; protocol: string; pending: number; code: string | null; status: 'direcionado' | 'em_an_lise' | 'concluido' };
type Draft = {
  proposal: ProposedForm;
  files: Map<string, File>;
  plan?: string;
  uploaded: Map<string, string>;
};
export class FormSubmissionProblem extends Error {
  constructor(readonly status: string) { super(status); }
}

export async function prepareFormDraft(input: Omit<ProposedForm, 'fields' | 'protocol'>, fields: FormEvidenceDraft[]): Promise<Draft> {
  const files = new Map<string, File>();
  const prepared: ProposedField[] = [];
  for (const { evidence, ...answer } of fields) {
    if (!evidence) { prepared.push(answer); continue; }
    const assets: NonNullable<ProposedField['evidence']> = [];
    for (const value of evidence) {
      if (!value) continue;
      if (!(value instanceof File)) { assets.push(value); continue; }
      const mime = value.type;
      if (mime !== 'image/jpeg' && mime !== 'image/png') throw new FormSubmissionProblem('format');
      const id = crypto.randomUUID();
      const bytes = await value.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      assets.push({ id, mime, size: value.size, sha256 });
      files.set(id, value);
    }
    prepared.push({ ...answer, evidence: assets });
  }
  return { proposal: { ...input, protocol: crypto.randomUUID(), fields: prepared }, files, uploaded: new Map() };
}

async function request(phase: string, body: string | FormData) {
  const response = await fetch(`/operacao/formularios/envio/${phase}`, { method: 'POST', cache: 'no-store', redirect: 'error',
    ...(typeof body === 'string' && { headers: { 'Content-Type': 'application/json' } }), body,
    signal: AbortSignal.timeout(phase === 'arquivo' ? 120_000 : 35_000) });
  const result = await response.json();
  if (!response.ok || result.status !== 'ok') throw new FormSubmissionProblem(result.status ?? 'unavailable');
  return result;
}

export async function sendFormDraft(draft: Draft, progress: (uploaded: number, total: number) => void): Promise<FormReceipt> {
  if (!draft.plan) {
    const result = await request('preparar', JSON.stringify(draft.proposal));
    if (typeof result.plan !== 'string' || !result.plan) throw new FormSubmissionProblem('unavailable');
    draft.plan = result.plan;
  }
  const ticket = draft.plan;
  if (!ticket) throw new FormSubmissionProblem('unavailable');
  for (const [asset, file] of draft.files) {
    if (draft.uploaded.has(asset)) continue;
    const form = new FormData();
    form.set('plan', ticket);
    form.set('asset', asset);
    form.set('file', file);
    progress(draft.uploaded.size, draft.files.size);
    const result = await request('arquivo', form);
    if (result.asset !== asset || typeof result.receipt !== 'string') throw new FormSubmissionProblem('unavailable');
    draft.uploaded.set(asset, result.receipt);
  }
  progress(draft.uploaded.size, draft.files.size);
  const { receipt } = await request('confirmar', JSON.stringify({ plan: ticket, assets: [...draft.uploaded.values()] }));
  if (receipt?.protocol !== draft.proposal.protocol || typeof receipt.id !== 'string'
    || (draft.proposal.recordId ? receipt.id !== draft.proposal.recordId : typeof receipt.code !== 'string')) {
    throw new FormSubmissionProblem('unavailable');
  }
  return receipt;
}
