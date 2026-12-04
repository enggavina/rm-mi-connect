import { inspectionIssue, inspectionIssues } from './inspection-pending';
import type { Answer, DraftContext } from './types';
import type { FormDraftDefinition, FormDraftSave } from './form-draft-store';

const endpoint = 'https://em-web-production.up.railway.app/api/mobile/formularios/rascunho';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type FormDraftCommand = { action: 'read' } | FormDraftSave;

export interface FormDraftAck {
  id: string; submission_id: string; revision: number; updated_at: string;
}
export interface RemoteFormDraft extends FormDraftAck {
  workshop_id: string; operator_id: string; form_id: string; started_at: string;
  model_snapshot: FormDraftDefinition; answers: Answer[];
}

export async function sendFormDraft(session: { device: string; operator: string; workshop: string; actor: string },
  context: DraftContext, command: FormDraftCommand, request = fetch): Promise<RemoteFormDraft | FormDraftAck | null> {
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await request(endpoint, { method: 'POST', redirect: 'error', signal: controller.signal,
      headers: { Authorization: `Bearer ${session.device}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operatorToken: session.operator, workshopOrigin: session.workshop,
        context: { projectId: context.projeto_id, cellId: context.celula_id, formId: context.form_id }, command }) });
    const data = await response.json().catch(() => undefined);
    if (!response.ok) {
      const issue = response.status === 409 ? inspectionIssue(data?.reason) ?? 'form_conflict' : undefined;
      throw Object.assign(new Error(issue ? `${inspectionIssues[issue]}. As respostas foram preservadas.`
        : 'O rascunho continua salvo no dispositivo.'),
      { code: response.status === 409 ? 'PT409' : `HTTP_${response.status}`, details: issue });
    }
    if (data === null && command.action === 'read') return null;
    if (!uuid.test(data?.id) || !uuid.test(data?.submission_id) || !Number.isInteger(data?.revision) || data.revision < 1
      || typeof data.updated_at !== 'string' || !Number.isFinite(Date.parse(data.updated_at))) throw new Error('Recibo de rascunho inválido.');
    if (command.action === 'save') {
      if (data.id !== command.draftId || data.submission_id !== command.submissionId || data.revision !== command.expectedRevision + 1) {
        throw new Error('O servidor não confirmou o salvamento esperado.');
      }
    } else if (data.workshop_id !== session.workshop || data.operator_id !== session.actor || data.form_id !== context.form_id
      || data.model_snapshot?.model !== context.form_id || !Array.isArray(data.model_snapshot?.questions)
      || !Array.isArray(data.model_snapshot?.items) || !Array.isArray(data.answers) || !Number.isFinite(Date.parse(data.started_at))) {
      throw new Error('O rascunho não corresponde ao operador e ao formulário atuais.');
    }
    return data;
  } finally { clearTimeout(timeout); }
}
