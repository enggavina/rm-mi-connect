import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenSyncQueue, hadPendingAtOfflineObservation, knownConnection, nextSyncRecovery, showSyncRecovery, syncQueueSummary, syncRecoveryKey } from '../src/core/sync-recovery';
import { RPC_NAMES, type Operator, type OutboxRow } from '../src/core/types';

function scenario(savedOffline = false) {
  let state = { online: false, connectionKnown: false, syncRecovery: false, pendingMedia: 0, pendingMutations: 0 };
  const refresh = () => {
    savedOffline = nextSyncRecovery(savedOffline, state.connectionKnown && !state.online, state.pendingMedia + state.pendingMutations);
    state.syncRecovery = savedOffline;
  };
  return {
    connection(online: boolean) {
      state = { ...state, online, connectionKnown: true };
      refresh();
    },
    queue(pendingMedia: number, pendingMutations: number) {
      state = { ...state, pendingMedia, pendingMutations };
      refresh();
    },
    visible() { return showSyncRecovery(state); },
    evidence() { return savedOffline; },
  };
}

test('unknown initial connectivity and routine online uploads never show a recovery notice', () => {
  assert.equal(knownConnection({ isConnected: null, isInternetReachable: null }), null);
  assert.equal(knownConnection({ isConnected: true, isInternetReachable: null }), true);
  assert.equal(knownConnection({ isConnected: true, isInternetReachable: false }), false);
  assert.equal(knownConnection({ isConnected: false, isInternetReachable: null }), false);
  const app = scenario();
  assert.equal(app.visible(), false);
  app.connection(true); app.queue(0, 0);
  assert.equal(app.visible(), false);
  app.queue(1, 1); assert.equal(app.visible(), false);
  app.queue(0, 0); assert.equal(app.visible(), false);
});

test('offline work appears on reconnect and remains visible until both media and mutations are confirmed', () => {
  const app = scenario(); app.connection(true); app.connection(false);
  assert.equal(app.visible(), false);
  app.queue(2, 1);
  assert.equal(app.visible(), false, 'the offline indicator is separate from recovery');
  app.connection(true);
  assert.equal(app.visible(), true);
  app.queue(0, 1); assert.equal(app.visible(), true);
  app.queue(0, 1); assert.equal(app.visible(), true, 'backoff or failure must retain recovery');
  app.queue(0, 0); assert.equal(app.visible(), false, 'no need to wait for catalog downloads');
  app.queue(1, 1); assert.equal(app.visible(), false, 'future ordinary online work stays quiet');
});

test('a connection interruption without queued work does not show a reconnect warning', () => {
  const app = scenario(); app.connection(false); app.queue(0, 0);
  assert.equal(app.visible(), false);
  app.connection(true); assert.equal(app.visible(), false);
  app.queue(1, 1); assert.equal(app.visible(), false, 'new online work does not inherit an empty interruption');
  app.queue(0, 0); assert.equal(app.visible(), false);
});

test('reopening online restores only pending work with durable evidence of offline usage', () => {
  for (const [media, mutations] of [[1, 0], [0, 1], [3, 2]]) {
    const beforeRestart = scenario(); beforeRestart.connection(false); beforeRestart.queue(media, mutations);
    const app = scenario(beforeRestart.evidence()); app.queue(media, mutations);
    assert.equal(app.visible(), false, 'unknown initial connectivity does not expose recovery');
    app.connection(true);
    assert.equal(app.visible(), true);
    app.queue(0, 0); assert.equal(app.visible(), false);
    const onlineOnly = scenario(); onlineOnly.queue(media, mutations); onlineOnly.connection(true);
    assert.equal(onlineOnly.visible(), false);
  }
});

test('offline evidence belongs to the original device, operator and workshop', () => {
  const key = syncRecoveryKey('tablet', 'operator', 'BMA');
  const evidence = new Map([[key, true]]);
  for (const [owner, actor, workshop] of [['tablet', 'operator', 'BMA'], ['tablet', 'another', 'BMA'], ['tablet', 'operator', 'BRJ'], ['other-tablet', 'operator', 'BMA']]) {
    const scopeKey = syncRecoveryKey(owner, actor, workshop);
    const app = scenario(evidence.get(scopeKey)); app.queue(0, 1); app.connection(true);
    assert.equal(app.visible(), scopeKey === key);
  }
});

test('pending work already in flight is recovered only when the connection actually changes', () => {
  const app = scenario(); app.connection(true); app.queue(1, 1);
  app.queue(1, 1); assert.equal(app.visible(), false, 'a routine retry while online is an ordinary send');
  app.connection(false); assert.equal(app.visible(), false);
  app.connection(true); assert.equal(app.visible(), true);
  app.queue(0, 0); assert.equal(app.visible(), false);
});

test('a delayed offline refresh cannot attribute a later online enqueue to the interruption', () => {
  const offlineAt = Date.parse('2026-11-29T21:00:00.000Z');
  const existing = { created_at: '2026-11-29T20:59:59.000Z' };
  const afterReconnect = { created_at: '2026-11-29T21:00:02.000Z' };
  assert.equal(hadPendingAtOfflineObservation(offlineAt, [afterReconnect]), false);
  assert.equal(hadPendingAtOfflineObservation(offlineAt, [existing, afterReconnect]), true);
  assert.equal(hadPendingAtOfflineObservation(null, [existing]), false);
});

test('pending protocol details open only for the current device and operator after recovery begins online', () => {
  const operator: Operator = { operador_id: 'operator', matricula: 'operator', nome: 'Operador local', perfil: 'mobile',
    perfil_assinante: [], celulas_vinculadas: [], authenticated_at: '2026-11-27T17:00:00Z' };
  const reconnect = { operator, sessionUserId: 'device', online: true, connectionKnown: true, syncRecovery: true,
    pendingMedia: 0, pendingMutations: 1 };
  assert.equal(canOpenSyncQueue(reconnect), true);
  assert.equal(canOpenSyncQueue({ ...reconnect, pendingMutations: 0, pendingMedia: 1 }), true);
  for (const change of [{ online: false }, { connectionKnown: false }, { syncRecovery: false }, { sessionUserId: null },
    { operator: null }, { pendingMutations: 0 }]) assert.equal(canOpenSyncQueue({ ...reconnect, ...change }), false);
});

test('recovery details preserve each original protocol and omit private queue data', () => {
  const row: OutboxRow = { id: '10cfcc01-3e5d-4d16-a07d-e0893d7cf550', rpc_name: 'rm_submit_recebimento_v1',
    status: 'failed', created_at: '2026-11-27T17:00:00Z', params_json: '{"internal":"payload"}', attempts: 2,
    next_retry_at: 0, actor_id: 'operator', token_key: 'local-token-key', draft_id: null, workshop_id: 'workshop', last_error: 'Raw error' };
  assert.deepEqual(syncQueueSummary(row), { protocol: row.id, operation: 'Recebimento', status: 'Aguardando nova tentativa',
    createdAt: row.created_at, failed: true });
  assert.equal(syncQueueSummary({ ...row, status: 'syncing' }).status, 'Enviando');
  assert.equal(syncQueueSummary({ ...row, status: 'pending' }).status, 'Aguardando envio');
  const labels = RPC_NAMES.map(rpc_name => syncQueueSummary({ ...row, rpc_name }).operation);
  assert.equal(new Set(labels).size, RPC_NAMES.length);
});
