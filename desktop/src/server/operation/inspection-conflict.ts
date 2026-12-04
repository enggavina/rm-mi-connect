const reasons = new Set(['form_already_submitted', 'cell_work_locked']);

const messages = new Map([
  ['Catálogo ou equipamento mudou. Rascunho preservado.', 'form_catalog_changed'],
  ['O modelo ou o equipamento mudou. O rascunho foi preservado.', 'form_catalog_changed'],
  ['Já existe um preenchimento para este operador e alocação.', 'form_draft_changed'],
  ['O rascunho foi atualizado em outro dispositivo.', 'form_draft_changed'],
  ['O rascunho foi alterado em outro dispositivo. Preserve suas respostas.', 'form_draft_changed'],
  ['O rascunho mudou durante a conclusão.', 'form_draft_changed'],
  ['Protocolo de salvamento divergente.', 'form_draft_protocol'],
  ['Este protocolo já foi concluído.', 'form_draft_protocol'],
  ['O identificador do rascunho já está reservado.', 'form_draft_protocol'],
]);

// The database uses a shared SQLSTATE. Only expose known business reasons.
export function inspectionConflictReason(error: { code?: string; details?: unknown; message?: string }) {
  if (error.code !== 'PT409') return undefined;
  if (typeof error.details === 'string' && reasons.has(error.details)) return error.details;
  return messages.get(error.message ?? '');
}
