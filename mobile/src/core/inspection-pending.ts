import type { OutboxRow } from './types';

export const inspectionIssues = {
  form_catalog_changed: 'O catálogo ou o equipamento mudou',
  form_draft_changed: 'Há duas versões deste rascunho',
  form_draft_protocol: 'O protocolo de salvamento precisa de conferência',
  form_already_submitted: 'Já existe um envio confirmado',
  cell_work_locked: 'A célula está finalizada ou bloqueada',
  form_conflict: 'O rascunho precisa de conferência',
  form_validation: 'O formulário precisa de correção',
} as const;

export type InspectionIssue = keyof typeof inspectionIssues;

export function inspectionIssue(value: unknown): InspectionIssue | undefined {
  return typeof value === 'string' && Object.hasOwn(inspectionIssues, value) ? value as InspectionIssue : undefined;
}

export type CellFormPending = {
  projectId: string; projectLabel: string; formId: string; formTitle: string;
  protocol: string; status: string; issue?: InspectionIssue; lastError?: string;
};

export function inspectionQueueKey(row: Pick<OutboxRow, 'rpc_name' | 'params_json'>): string | null {
  if (row.rpc_name !== 'rm_submit_form_inspection_v1') return null;
  try {
    const p = JSON.parse(row.params_json);
    const key = [p?.p_projeto_id, p?.p_celula_id, p?.p_form_id];
    return key.every(value => typeof value === 'string' && value.length > 0) ? JSON.stringify(key) : null;
  } catch { return null; }
}

/** Preserve order for the same form and for actions that may affect a form's eligibility. */
export function nextInspectionQueueStep(deferred: ReadonlySet<string>, key: string | null) {
  if (!deferred.size) return 'send';
  if (key === null) return 'stop';
  return deferred.has(key) ? 'skip' : 'send';
}
