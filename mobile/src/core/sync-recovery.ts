import type { AppSnapshot, OutboxRow, RpcName } from './types';

type Connection = { isConnected: boolean | null; isInternetReachable: boolean | null };
export function knownConnection(state: Connection): boolean | null {
  if (state.isConnected === false || state.isInternetReachable === false) return false;
  return state.isConnected === true ? true : null;
}

export function syncRecoveryKey(owner: string, actor: string, workshop: string | null): string {
  return `sync-recovery:${JSON.stringify([owner, actor, workshop])}`;
}

export function hadPendingAtOfflineObservation(observedAt: number | null, rows: readonly { created_at: string }[]): boolean {
  return observedAt !== null && rows.some(row => Date.parse(row.created_at) <= observedAt);
}

/** A queue from normal online delivery is not evidence of an offline interruption. */
export function nextSyncRecovery(savedOffline: boolean, observedOffline: boolean, pending: number): boolean {
  return pending > 0 && (savedOffline || observedOffline);
}

export function showSyncRecovery(state: { online: boolean; connectionKnown: boolean; syncRecovery: boolean; pendingMedia: number; pendingMutations: number }): boolean {
  return state.connectionKnown && state.online && state.syncRecovery && state.pendingMedia + state.pendingMutations > 0;
}

type QueueAccess = Pick<AppSnapshot, 'online' | 'connectionKnown' | 'syncRecovery' | 'pendingMedia' | 'pendingMutations' | 'sessionUserId' | 'operator'>;

export function canOpenSyncQueue(state: QueueAccess): boolean {
  return Boolean(state.sessionUserId && state.operator && state.online && showSyncRecovery(state));
}

const operationLabels: Readonly<Record<RpcName, string>> = {
  rm_submit_recebimento_v1: 'Recebimento',
  rm_submit_form_inspection_v1: 'Formulário',
  rm_submit_form_revision_v1: 'Correção de formulário',
  rm_transition_stage_approval_v1: 'Aprovação de etapa',
  rm_record_cell_photo_v1: 'Registro de foto',
  rm_update_cell_status_v1: 'Atualização de status',
  rm_add_cell_comment_v1: 'Comentário',
  rm_record_execution_event_v1: 'Apontamento de execução',
};

export function syncQueueSummary(row: Pick<OutboxRow, 'id' | 'rpc_name' | 'status' | 'created_at'>) {
  const operation = Object.hasOwn(operationLabels, row.rpc_name) ? operationLabels[row.rpc_name] : 'Registro';
  const status = row.status === 'failed' ? 'Aguardando nova tentativa' : row.status === 'syncing' ? 'Enviando' : 'Aguardando envio';
  return { protocol: row.id, operation, status, createdAt: row.created_at, failed: row.status === 'failed' };
}
