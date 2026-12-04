import { fetchFormHistory, type FormHistoryQuery } from './project-cache';
import 'react-native-url-polyfill/auto';
import { AppState, Image, Platform } from 'react-native';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import NetInfo from '@react-native-community/netinfo';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import { LocalDatabase } from './database';
import { submittedFormRecord } from '../domain/forms';
import { cacheIdentity, forgetCachedIdentity, offlineIdentity, prepareIdentityVerifier, refreshCachedIdentity, secureStorage } from './secure';
import { assertFormDraftDefinition, assertFormDraftReservation, FORM_DRAFT_CONFLICT_LABEL, FORM_DRAFT_REMOTE_SQL, PRIOR_FORM_SUBMISSION_SQL, formDraftDefinition, formDraftStamp, inheritedAnswersMatch, sameFormDraftContent, removeConfirmedInspectionDraft, type FormDraftDefinition, type FormDraftRemoteState, type FormDraftReservation, type FormDraftState, type PendingFormDraftSave } from './form-draft-store';
import { sendFormDraft, type RemoteFormDraft } from './form-draft-network';
import { applyOperatorContext } from './operator-policy';
import { operatorWorkshopDenied, readWorkshopOperatorCells } from './operator-workshop';
import { androidUpdateBuild, requestAndroidUpdate, type AndroidUpdate } from './android-update';
import { needsWorkshopCatalogReconciliation, operatorCatalogKey, operatorScopedCatalogTable, pullWorkshopCatalogTables, readWorkshopCatalogPage, visibleOperatorCatalogRows, type CatalogCursor, type CatalogSession } from './catalog-workshop';
import { sendWorkshopMutation } from './mutation-workshop';
import { assertReceivingDraftUnchanged, ReceivingDraftCoordinator, receivingDraftMeta, type ReceivingDraftEntry, type ReceivingDraftMeta, type ReceivingDraftRemote, type ReceivingDraftTransport } from './receiving-drafts';
import { newReceiving, receivingPayload, restoreReceiving, type Receiving } from '../domain/receiving';
import { documentFileName, documentType, MAX_DOCUMENT_BYTES, privateDocumentPath } from './document-policy';
import { prefetchWithSpaceReserve } from './media-cache-policy';
import { readWorkshopMedia, readWorkshopMediaThumbnails, workshopMediaCacheKey, workshopMediaThumbnailCacheKey } from './media-workshop';
import { mediaUploadMime, queuedMediaIntents, queuedWorkshopMediaTransfer, receivingMediaTransfer, sendWorkshopMediaUpload, uploadSubmissionMedia, type AuthorizedMediaTransfer, type MediaIntent } from './media-upload-workshop';
import { hadPendingAtOfflineObservation, knownConnection, nextSyncRecovery, syncRecoveryKey } from './sync-recovery';
import { EXECUTION_RPC, executionCacheKey, parseExecutionParams, parseExecutionReceipt, parseExecutionSnapshot, type ExecutionSnapshot } from './execution';
import { EXECUTION_CONTEXT_SQL, EXECUTION_OPERATIONS_SQL, acceptExecutionRead, executionContextKeys, executionContexts, executionEpoch, executionEpochKey, executionLocalView, executionReadRefused, parseExecutionCache, refreshExecutionRead, type ExecutionEpoch, type ExecutionLocalView, type ExecutionScope } from './execution-cache';
import { invalidateExecutionRead, storeExecutionAck, storeExecutionFailure, storeExecutionIntention } from './execution-store';
import { readWorkshopExecution } from './execution-workshop';
import { RECEIVING_OPEN_RPC, ReceivingOpeningCoordinator, parseReceivingOpeningState, receivingOpeningKey, storeReceivingOpening, type ReceivingOpeningState } from './receiving-opening';
import { sendScopedReceiving, sendWorkshopReceivingDraft, type ReceivingDraftCommand } from './receiving-workshop';
import { displayProjectNumber } from '../domain/project-number';
import { inspectionIssue, inspectionIssues, inspectionQueueKey, nextInspectionQueueStep, type CellFormPending, type InspectionIssue } from './inspection-pending';
import { canonicalJson, isConnectivityError, isLocalUri, outboundFailureDelay, OutboundRetryTimer, OutboxSender, replaceMedia, resolveMutationMedia, uploadThenMutate, validateAnswers } from './sync-policy';
import { startPerformanceTrace } from './performance-trace';
import { fetchProjectPage, fetchProjectSnapshot, OFFLINE_PROJECT_FRESH_MS, projectPageKey, ProjectCacheReadError, saveProjectCover,
  type ProjectOfflineStatus, type ProjectPage, type ProjectPageQuery, type ProjectSection, type ProjectSnapshot } from './project-cache';
import { cellIsDenied, denyCell, denyProject, loadProjectPage, loadStoredSection, projectIsDenied, projectIsPinned, pruneProjectCache, setProjectPin,
  storeProjectPage, storeSection, touchStoredProject, unpreparedPins } from './project-cache-store';
import { canAccessCell, cellInCatalog, cellWorkReason } from '../domain/journey';
import type { CellPhotoSubmission } from '../domain/photo-draft';
import { queueMatchesWorkshop, type QueueScope } from './workshop-queue-scope';
import { WorkshopRestartRequired, workshopDatabaseName } from './workshop-database';
import { TABLES, RPC_NAMES, type Answer, type AppSnapshot, type Bucket, type CatalogFilter, type CatalogTable, type Draft, type DraftContext, type MediaRow, type Operator, type OutboxRow, type Row, type RpcName } from './types';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
const deviceSignedOutKey = 'rm.device.signed-out';
const deviceAuthStorageKey = () => `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
const identifyRpcUrl = `${url.replace(/\/+$/, '')}/rest/v1/rpc/rm_authenticate_operator_v1`;
const scopedReceiving = process.env.EXPO_PUBLIC_EM_SCOPED_RECEIVING === 'true';
const scopedOperatorCells = process.env.EXPO_PUBLIC_EM_SCOPED_OPERATOR_CELLS === 'true';
const scopedCatalog = scopedOperatorCells && process.env.EXPO_PUBLIC_EM_SCOPED_CATALOG === 'true';
const nativeProjectCache = scopedCatalog && process.env.EXPO_PUBLIC_EM_PROJECT_CACHE === 'true';
const referenceTables: readonly CatalogTable[] = ['rm_celulas', 'rm_celulas_projeto', 'rm_clientes', 'rm_users', 'rm_tipos_equipamento', 'rm_cadastro_fotos'];
const legacyProjectSnapshotKey = 'project-cache:legacy-complete';
const scopedMutations = scopedCatalog && process.env.EXPO_PUBLIC_EM_SCOPED_MUTATIONS === 'true';
const scopedMedia = scopedCatalog && process.env.EXPO_PUBLIC_EM_SCOPED_MEDIA === 'true';
const scopedUploads = scopedMedia && scopedMutations && process.env.EXPO_PUBLIC_EM_SCOPED_UPLOADS === 'true';
const scopedDrafts = scopedCatalog && process.env.EXPO_PUBLIC_EM_SCOPED_DRAFTS === 'true';
const scopedDraftMedia = scopedDrafts && scopedUploads && scopedReceiving;
const scopedInspectionDrafts = scopedUploads && process.env.EXPO_PUBLIC_EM_FORM_DRAFTS === 'true';
const scopedExecution = scopedMutations && process.env.EXPO_PUBLIC_EM_SCOPED_EXECUTION === 'true';
const androidBuild = Platform.OS === 'android' && scopedDraftMedia && scopedExecution && Constants.expoConfig?.version
  && Constants.expoConfig.android?.versionCode ? `${Constants.expoConfig.version}/${Constants.expoConfig.android.versionCode}` : undefined;
const installedAndroidUpdateBuild = Platform.OS === 'android'
  ? androidUpdateBuild(Constants.expoConfig?.version, Constants.expoConfig?.android?.versionCode) : null;
const mediaDirectory = `${FileSystem.documentDirectory}rm-media/`;
const timestamp = () => new Date().toISOString();
const errorText = (error: unknown) => error instanceof Error ? error.message : typeof error === 'object' && error && 'message' in error ? String(error.message) : String(error);
type OperatorWorkshop = QueueScope & { owner: string; token: string; assertCurrent(): void };
type InspectionAsset = { draft: Draft; kind: 'photo' | 'signature' };
type OutboxBatch = { owner: string; scope: OperatorWorkshop | null; rows: readonly OutboxRow[];
  session: { access_token: string; expires_at?: number } };

class MobileService {
  private database = new LocalDatabase();
  private client: SupabaseClient | null = null;
  private snapshot: AppSnapshot = {
    ready: false, configured: /^https:\/\//.test(url) && anonKey.length > 20,
    online: false, connectionKnown: false, syncing: false, syncRecovery: false, sessionUserId: null, operator: null,
    pendingMedia: 0, pendingMutations: 0, lastSync: null, error: null, mediaCacheNotice: null, revision: 0,
  };
  private listeners = new Set<() => void>();
  private initialized?: Promise<void>;
  private syncPromise?: Promise<void>;
  private countRefresh = Promise.resolve();
  private readonly outbox = new OutboxSender(force => this.runOutbox(force));
  private readonly outboundRetry = new OutboundRetryTimer(() => this.scheduleOutbound());
  private readonly draftUploads = new OutboxSender(force => this.runDraftUploads(force));
  private readonly mediaTransfers = new Map<string, Promise<string | undefined>>();
  private operatorToken: string | null = null;
  private tabletUserId: string | null = null;
  private localWorkshop: string | null = null;
  private debounce?: ReturnType<typeof setTimeout>;
  private identityBusy = false;
  private identifyDeviceSession?: { owner: string; accessToken: string; expiresAt: number };
  private identifyRequest?: { signal: AbortSignal; markDispatched(): void };
  private mediaWork = new Set<Promise<string>>();
  private scopedDownloads = new Map<string, Promise<string>>();
  private commentPull: Promise<void> = Promise.resolve();
  private catalogRevision = 0;
  private projectCacheRevision = 0;
  private projectServerRevision = 0;
  private projectPageReads = new Map<string, Promise<ProjectPage>>();
  private projectSectionReads = new Map<string, Promise<ProjectSnapshot>>();
  private offlinePrepares = new Map<string, Promise<void>>();
  private offlineErrors = new Map<string, string>();
  private resumeOfflinePins?: Promise<void>;
  private receivingDebounce?: ReturnType<typeof setTimeout>;
  private inspectionDebounce?: ReturnType<typeof setTimeout>;
  private inspectionSaves = new Map<string, Promise<void>>();
  private finalizingInspections = new Map<string, Promise<string>>();
  private receivingDrafts = new ReceivingDraftCoordinator({
    load: async actor => { await this.database.idle(); return this.readReceivingEntry(this.database.connection(), actor); },
    change: async (actor, change) => this.database.write(async db => {
      const next = change(await this.readReceivingEntry(db, actor));
      await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', `recebimento:${actor}`, JSON.stringify(next.data));
      await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', `receiving-sync:${actor}`, JSON.stringify(next.meta));
      return next;
    }),
    archive: async (actor, entry) => this.database.saveLocal(`receiving-recovery:${actor}:${entry.data.id}:${Crypto.randomUUID()}`, entry),
  }, () => Crypto.randomUUID());
  private receivingOpenings = new ReceivingOpeningCoordinator({
    assertOwner: owner => { if (this.snapshot.sessionUserId !== owner) throw new Error('A conta mudou durante a abertura. O recebimento original foi preservado.'); },
    list: () => this.listQueue(),
    read: async (owner, row) => parseReceivingOpeningState(await this.database.local(receivingOpeningKey(owner, row.actor_id, row.id)), owner, row.actor_id, row.id),
    write: async (row, state) => {
      await this.database.write(async db => {
        if (this.snapshot.sessionUserId !== state.owner) throw new Error('A conta mudou durante a abertura.');
        await storeReceivingOpening(db, row, state);
        if (this.snapshot.sessionUserId !== state.owner) throw new Error('A conta mudou durante a abertura.');
      });
      if (state.receipt?.opening_created) {
        if (this.projectCacheEnabled) this.projectServerRevision++;
        else this.scheduleCatalog();
      }
      this.update({});
    },
    send: async (owner, row, params) => {
      const scope = scopedCatalog ? await this.operatorWorkshop() : null;
      if (scope && (scope.owner !== owner || !queueMatchesWorkshop(row, scope))) throw new Error('Confirme o operador e a oficina do recebimento original.');
      const { data: auth, error: authError } = await this.supabase().auth.getSession();
      if (authError || !auth.session || auth.session.user.id !== owner || owner !== await secureStorage.getItem('rm.device.owner') || this.snapshot.sessionUserId !== owner) throw new Error('Renove o login da conta original para solicitar a abertura. O recebimento permanece salvo.');
      const token = await secureStorage.getItem(row.token_key);
      if (!token) throw new Error('Identifique novamente o operador responsável para autorizar a abertura.');
      if (this.snapshot.sessionUserId !== owner) throw new Error('A conta mudou durante a abertura.');
      scope?.assertCurrent();
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 20_000);
      try {
        if (scopedReceiving) return await sendScopedReceiving({
          deviceToken: auth.session.access_token, operatorToken: token, submission: row.id, phase: 'open',
          payload: params, workshopOrigin: row.workshop_id ?? undefined,
        }, controller.signal);
        const { data, error } = await this.supabase().rpc(RECEIVING_OPEN_RPC, { p_client_submission_id: row.id, p_params: params, p_operator_token: token }).abortSignal(controller.signal);
        if (error) throw error; return data;
      } finally { clearTimeout(timeout); }
    },
  });

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.snapshot;
  // Autosave, network notices and upload counters do not invalidate catalog reads.
  getCatalogRevision = () => this.snapshot.ready ? this.catalogRevision : -1;
  get projectCacheEnabled() { return nativeProjectCache && this.snapshot.operator?.workshop_project_cache === true; }
  getProjectCacheRevision = () => this.projectCacheRevision;
  getProjectServerRevision = () => this.projectServerRevision;
  private notifyProjectCache() { this.projectCacheRevision++; this.update({}); }
  private update(patch: Partial<AppSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 };
    this.listeners.forEach(listener => listener());
  }
  private supabase() { if (!this.client) throw new Error('Configure o Supabase em mobile/.env antes de entrar.'); return this.client; }
  initialize = (): Promise<void> => {
    if (!this.initialized) this.initialized = this.start().catch(error => {
      this.initialized = undefined;
      this.update({ ready: false, error: errorText(error) });
      throw error;
    });
    return this.initialized;
  };
  private async start() {
    const [owner, signedOut] = await Promise.all([
      secureStorage.getItem('rm.device.owner'),
      secureStorage.getItem(deviceSignedOutKey),
    ]);
    const workshop = owner ? await secureStorage.getItem(`rm.workshop.device.${owner}`) : null;
    const baseOffice = owner ? await secureStorage.getItem(`rm.workshop.local-base.${owner}`) : null;
    await this.database.initialize(workshopDatabaseName(workshop, baseOffice));
    this.localWorkshop = workshop;
    await FileSystem.makeDirectoryAsync(mediaDirectory, { intermediates: true });
    this.tabletUserId = await secureStorage.getItem('rm.device.rm_user');
    const lastSync = await this.database.local<string>('last_sync');
    if (nativeProjectCache && await this.database.local(legacyProjectSnapshotKey) === null) {
      await this.database.saveLocal(legacyProjectSnapshotKey, lastSync ?? false);
    }
    this.update({ sessionUserId: signedOut ? null : owner, lastSync });
    if (this.snapshot.configured) {
      const storageKey = deviceAuthStorageKey();
      if (signedOut) await secureStorage.removeItem(storageKey);
      this.client = createClient(url, anonKey, {
        auth: { storage: secureStorage, storageKey, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
        global: {
          headers: { 'X-Client-Info': 'rm-mi-connect-mobile/1.0' },
          fetch: (resource, options) => {
            const identifying = this.identifyRequest;
            if (identifying && options?.signal === identifying.signal && String(resource) === identifyRpcUrl) identifying.markDispatched();
            return fetch(resource, options);
          },
        },
      });
      this.client.auth.onAuthStateChange((event, session) => {
        this.identifyDeviceSession = session?.expires_at
          ? { owner: session.user.id, accessToken: session.access_token, expiresAt: session.expires_at * 1000 } : undefined;
        if (event === 'TOKEN_REFRESHED') setTimeout(() => this.scheduleSync(), 0);
      });
      this.client.channel('rm-mobile-updates').on('postgres_changes', { event: '*', schema: 'public' }, () => this.scheduleSync()).subscribe();
      AppState.addEventListener('change', state => {
        if (state === 'active') { if (this.snapshot.sessionUserId) this.client?.auth.startAutoRefresh(); this.scheduleSync(); }
        else { void this.syncReceivingDraft().catch(() => undefined); this.client?.auth.stopAutoRefresh(); }
      });
    }
    NetInfo.addEventListener(state => {
      const online = knownConnection(state);
      if (online === null) return;
      const changed = !this.snapshot.connectionKnown || this.snapshot.online !== online;
      this.update({ online, connectionKnown: true });
      if (changed) void this.refreshCounts().catch(() => undefined);
      if (online) this.scheduleSync();
      else this.outboundRetry.clear();
    });
    setInterval(() => { if (this.snapshot.online && AppState.currentState === 'active') this.scheduleSync(); }, 30_000);
    await this.refreshCounts();
    this.update({ ready: true });
    this.scheduleSync();
  }
  private scheduleSync() {
    this.scheduleOutbound();
    this.scheduleCatalog();
    if (this.snapshot.online && this.projectCacheEnabled) this.resumeProjectPins();
  }
  private scheduleOutbound() {
    void this.requestOutbound().catch(error => this.update({ error: errorText(error) }));
  }
  private scheduleCatalog() {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = undefined;
      void this.refreshCatalog().catch(error => this.update({ error: errorText(error) }));
    }, 600);
  }
  async login(email: string, password: string) {
    const existingOwner = await secureStorage.getItem('rm.device.owner');
    const { data, error } = await this.supabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    if (existingOwner && existingOwner !== data.user.id) {
      await this.supabase().auth.signOut({ scope: 'local' });
      this.update({ operator: null });
      throw new Error('Este dispositivo contém dados de outra conta. Entre com a conta original para preservar os rascunhos e a fila.');
    }
    const { data: rmUser, error: userError } = await this.supabase().from('rm_users').select('id,status').eq('auth_user_id', data.user.id).single();
    if (userError || !rmUser || rmUser.status !== 'ativo') throw new Error('A conta precisa estar vinculada a um usuário RM ativo no Supabase.');
    this.tabletUserId = rmUser.id;
    await secureStorage.setItem('rm.device.owner', data.user.id);
    await secureStorage.setItem('rm.device.rm_user', rmUser.id);
    await secureStorage.removeItem(deviceSignedOutKey);
    this.update({ sessionUserId: data.user.id, error: null });
    void this.supabase().auth.startAutoRefresh();
    this.scheduleSync();
  }
  async logout() {
    const { auth } = this.supabase();
    // Keep the device owner and workshop keys so the same account can reopen its local database.
    await secureStorage.setItem(deviceSignedOutKey, '1');
    try {
      await auth.stopAutoRefresh();
      if (this.snapshot.online) await auth.signOut({ scope: 'local' }).catch(() => undefined);
    } finally {
      try { await secureStorage.removeItem(deviceAuthStorageKey()); }
      finally {
        this.operatorToken = null;
        this.identifyDeviceSession = undefined;
        this.outboundRetry.clear();
        this.update({ sessionUserId: null, operator: null, error: null, syncRecovery: false });
      }
    }
  }
  async identify(matricula: string, password: string) {
    if (this.identityBusy) throw new Error('Aguarde a validação em andamento.');
    const owner = this.snapshot.sessionUserId;
    if (!owner) throw new Error('Entre primeiro com a conta do dispositivo.');
    this.identityBusy = true;
    const trace = startPerformanceTrace('operator_login');
    let activated = false;
    try {
      let identity: {operator: Operator; token: string};
      let verifiedWorkshop: string | undefined;
      if (this.snapshot.online || !this.snapshot.connectionKnown) {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 12_000);
          this.identifyRequest = { signal: controller.signal, markDispatched: () => trace.mark('authenticate_fetch_start') };
          trace.mark('authenticate_start');
          const rpc = this.supabase().rpc('rm_authenticate_operator_v1', {
            p_matricula: matricula.trim(), p_palavra_chave: password,
            p_tablet_user_id: this.tabletUserId, p_local: 'EM / MI Electric Brasil',
          }).abortSignal(controller.signal);
          const { data, error } = await Promise.resolve(rpc).finally(() => clearTimeout(timeout));
          trace.mark('authenticate_end');
          if (controller.signal.aborted) throw new Error('O servidor demorou para validar o operador. Tente novamente.');
          if (error) throw error;
          if (data?.authenticated === false) throw new Error(data.error ?? 'Credenciais inválidas.');
          if (!data?.operator_token || !data?.operador_id) throw new Error('A migração 006 de autenticação e sincronização precisa estar aplicada.');
          const { operator_token: token, ...operator } = data;
          identity = { operator: operator as Operator, token: String(token) };
          trace.mark('offline_verifier_start');
          const verifier = prepareIdentityVerifier(password).then(value => { trace.mark('offline_verifier_end'); return value; });
          void verifier.catch(() => undefined); // The scope check can fail before the verifier is awaited.
          if (scopedOperatorCells) {
            try {
              const scoped = await this.scopeOperator(owner, identity.operator, identity.token, true, trace);
              identity.operator = scoped.operator;
              verifiedWorkshop = scoped.workshopId;
            } catch (failure) {
              if (operatorWorkshopDenied(failure)) await this.forgetWorkshopOperator(owner, identity.operator);
              throw failure;
            }
          }
          await cacheIdentity(identity.operator, identity.token, await verifier, owner);
          if (verifiedWorkshop) await secureStorage.setItem(`rm.workshop.operator.${owner}.${identity.operator.operador_id}`, verifiedWorkshop);
          trace.mark('offline_cache_ready');
        } catch (error) {
          if (!isConnectivityError(error)) throw error;
          identity = await offlineIdentity(matricula,password,owner);
          trace.mark('offline_identity_verified');
        }
      } else {
        identity = await offlineIdentity(matricula, password, owner);
        trace.mark('offline_identity_verified');
      }
      if (scopedOperatorCells && !verifiedWorkshop) {
        const [office, confirmed, suspended] = await Promise.all([
          secureStorage.getItem(`rm.workshop.device.${owner}`),
          secureStorage.getItem(`rm.workshop.operator.${owner}.${identity.operator.operador_id}`),
          secureStorage.getItem(`rm.workshop.suspended.${owner}`),
        ]);
        if (!office || office !== confirmed || office !== this.localWorkshop || suspended) {
          throw new Error('Conecte-se para confirmar a oficina deste operador. Os trabalhos salvos foram preservados.');
        }
        verifiedWorkshop = office;
      }
      if (this.snapshot.sessionUserId !== owner) throw new Error('A conta do dispositivo mudou durante a identificação.');
      await this.database.write(async db => {
        const o = identity.operator;
        await db.runAsync(`INSERT INTO local_operator_session(operador_id,matricula,nome,cargo,perfil,perfil_assinante_json,equipe_id,celulas_vinculadas_json,authenticated_at)
          VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(operador_id) DO UPDATE SET nome=excluded.nome,perfil=excluded.perfil,perfil_assinante_json=excluded.perfil_assinante_json,celulas_vinculadas_json=excluded.celulas_vinculadas_json,authenticated_at=excluded.authenticated_at`,
          o.operador_id, o.matricula, o.nome, o.cargo ?? null, o.perfil, JSON.stringify(o.perfil_assinante ?? []), o.equipe_id ?? null, JSON.stringify(o.celulas_vinculadas ?? []), o.authenticated_at);
      });
      // Refresh only this actor's queued grants. Other operators retain their original attribution.
      const actor = identity.operator.operador_id;
      const pending = await this.database.connection().getAllAsync<Pick<OutboxRow, 'actor_id' | 'token_key' | 'workshop_id'>>(
        `SELECT m.actor_id,m.token_key,m.workshop_id FROM local_rpc_outbox o JOIN local_queue_meta m USING(id)
          WHERE o.status<>'completed' AND m.actor_id=?
          AND NOT EXISTS(SELECT 1 FROM local_form_draft_outbox_reviews r WHERE r.protocol=o.id)`, actor);
      const workshop = verifiedWorkshop;
      const grants = scopedCatalog ? pending.filter(row => workshop && queueMatchesWorkshop(row, { actor, workshop })) : pending;
      for (let offset = 0; offset < grants.length; offset += 8) {
        await Promise.all(grants.slice(offset, offset + 8).map(item => secureStorage.setItem(item.token_key, identity.token)));
      }
      trace.mark('local_grants_ready');
      if (this.snapshot.sessionUserId !== owner) throw new Error('A conta do dispositivo mudou durante a identificação.');
      this.operatorToken = identity.token;
      this.identityBusy = false;
      this.catalogRevision++;
      this.update({ operator: identity.operator, error: null });
      activated = true;
    } finally {
      this.identifyRequest = undefined;
      this.identityBusy = false;
      trace.finish(activated ? 'success' : 'error');
      if (activated) this.scheduleSync();
      // After a process restart, scoped rows are invisible until their author
      // identifies again. Restore the recovery notice from that durable queue.
      void this.refreshCounts(Boolean(this.snapshot.operator)).catch(() => undefined);
    }
  }
  async switchOperator() {
    await Promise.allSettled([...this.mediaWork]);
    await this.database.idle();
    this.operatorToken = null; this.update({ operator: null, error: null });
    await this.refreshCounts();
  }
  async readOperatorActivity(touch: boolean) {
    const token = this.operatorToken;
    const operator = this.snapshot.operator;
    if (!token || !operator || !this.snapshot.online) return;
    const { data, error } = await this.supabase().rpc('rm_mobile_operator_activity_v1', {
      p_operator_token: token, p_touch: touch,
    });
    if (token !== this.operatorToken || this.snapshot.operator?.operador_id !== operator.operador_id) return;
    if (error) throw error;
    if (data?.enabled && !data.expired && typeof data.expires_at === 'string' && data.expires_at !== this.snapshot.operator?.token_expires_at) {
      this.update({ operator: { ...this.snapshot.operator!, token_expires_at: data.expires_at } });
    }
    return data as { enabled: boolean; expired?: boolean; remaining_ms?: number } | undefined;
  }

  async expireOperatorActivity(operatorId: string, authenticatedAt: string | undefined) {
    if (this.snapshot.operator?.operador_id !== operatorId || this.snapshot.operator.authenticated_at !== authenticatedAt) return;
    this.operatorToken = null;
    this.update({ operator: null, error: 'Sua sessão foi encerrada devido a 10 minutos de inatividade. Identifique-se novamente.' });
    await this.refreshCounts();
  }
  list = async (table: string, filter?: CatalogFilter) => {
    const rows = await this.database.list(table, filter);
    return this.visibleCatalogRows(table, rows);
  };

  private async projectScope(cellId?: string) {
    if (!this.projectCacheEnabled) throw new ProjectCacheReadError(503);
    const operator = this.actor();
    const scope = await this.operatorWorkshop();
    const assertCurrent = () => {
      scope.assertCurrent();
      if (!this.projectCacheEnabled || cellId && !canAccessCell(this.snapshot.operator, cellId)) throw new ProjectCacheReadError(403);
    };
    if (scope.actor !== operator.operador_id) throw new ProjectCacheReadError(403);
    assertCurrent();
    return { ...scope, assertCurrent };
  }

  async cachedProjectPage(query: ProjectPageQuery): Promise<ProjectPage | null> {
    const scope = await this.projectScope(query.cellId);
    if (await cellIsDenied(this.database.connection(), scope, query.cellId)) throw new ProjectCacheReadError(403);
    const page = await loadProjectPage(this.database.connection(), scope, query, !this.snapshot.online);
    scope.assertCurrent();
    return page;
  }

  async refreshProjectPage(query: ProjectPageQuery): Promise<ProjectPage> {
    const scope = await this.projectScope(query.cellId);
    if (!this.snapshot.online) throw new ProjectCacheReadError(503);
    const epoch = this.projectServerRevision;
    const key = JSON.stringify([scope.token, query.cellId, projectPageKey(query), epoch]);
    const active = this.projectPageReads.get(key);
    if (active) return active;
    const startedAt = Date.now();
    const work = (async () => {
      const session = await this.projectNetworkScope(scope);
      try {
        const page = await fetchProjectPage(session, query);
        scope.assertCurrent();
        if (epoch !== this.projectServerRevision) throw new ProjectCacheReadError(503);
        await this.database.write(async db => {
          scope.assertCurrent();
          if (epoch !== this.projectServerRevision) throw new ProjectCacheReadError(503);
          if (query.projectId && !page.items.length) await denyProject(db, scope, query.cellId, query.projectId, startedAt);
          await storeProjectPage(db, scope, query, page, startedAt);
          scope.assertCurrent();
        });
        this.notifyProjectCache();
        return page;
      } catch (error) {
        if (epoch === this.projectServerRevision) await this.rememberProjectDenial(scope, query.cellId, query.projectId, startedAt, error);
        throw error;
      }
    })().finally(() => this.projectPageReads.delete(key));
    this.projectPageReads.set(key, work);
    return work;
  }

  async readProjectSection(cellId: string, projectId: string, section: ProjectSection): Promise<ProjectSnapshot | null> {
    const scope = await this.projectScope(cellId);
    if (await cellIsDenied(this.database.connection(), scope, cellId)) throw new ProjectCacheReadError(403);
    const stored = await loadStoredSection(this.database.connection(), scope, cellId, projectId, section);
    scope.assertCurrent();
    if (!stored) return null;
    if (Date.now() - stored.accessedAt > 60_000) {
      void this.database.write(db => touchStoredProject(db, scope, cellId, projectId, Date.now())).catch(() => undefined);
    }
    return stored.snapshot;
  }

  async setProjectCover(cellId: string, projectId: string, photoId: string) {
    if (!this.snapshot.online) throw new Error('Conecte-se à internet para trocar a capa do projeto.');
    const scope = await this.projectScope(cellId);
    const session = await this.projectNetworkScope(scope);
    await saveProjectCover(session, cellId, projectId, photoId);
    scope.assertCurrent();
    this.projectServerRevision++;
    this.update({});
  }

  async projectFormHistory(cellId: string, projectId: string, query: FormHistoryQuery) {
    const scope = await this.projectScope(cellId);
    if (!this.snapshot.online) throw new ProjectCacheReadError(503);
    const session = await this.projectNetworkScope(scope);
    const result = await fetchFormHistory(session, cellId, projectId, query);
    scope.assertCurrent();
    return result;
  }

  async refreshProjectSection(cellId: string, projectId: string, section: ProjectSection): Promise<ProjectSnapshot> {
    const scope = await this.projectScope(cellId);
    if (!this.snapshot.online) throw new ProjectCacheReadError(503);
    const epoch = this.projectServerRevision;
    const key = JSON.stringify([scope.token, cellId, projectId, section, epoch]);
    const active = this.projectSectionReads.get(key);
    if (active) return active;
    const startedAt = Date.now();
    const work = (async () => {
      const previous = await loadStoredSection(this.database.connection(), scope, cellId, projectId, section, true);
      const session = await this.projectNetworkScope(scope);
      try {
        const snapshot = await fetchProjectSnapshot(session, cellId, projectId, section, previous?.snapshot);
        scope.assertCurrent();
        if (epoch !== this.projectServerRevision) throw new ProjectCacheReadError(503);
        await this.database.write(async db => {
          scope.assertCurrent();
          if (epoch !== this.projectServerRevision) throw new ProjectCacheReadError(503);
          await storeSection(db, scope, snapshot, startedAt);
          if (snapshot !== previous?.snapshot) await pruneProjectCache(db, scope, cellId, projectId);
          scope.assertCurrent();
        });
        this.notifyProjectCache();
        return snapshot;
      } catch (error) {
        if (epoch === this.projectServerRevision) await this.rememberProjectDenial(scope, cellId, projectId, startedAt, error);
        throw error;
      }
    })().finally(() => this.projectSectionReads.delete(key));
    this.projectSectionReads.set(key, work);
    return work;
  }

  private async rememberProjectDenial(scope: OperatorWorkshop, cellId: string, projectId: string | undefined, checkedAt: number, error: unknown) {
    if (!(error instanceof ProjectCacheReadError) || error.status !== 403 && error.status !== 404) return;
    await this.database.write(db => {
      scope.assertCurrent();
      return projectId ? denyProject(db, scope, cellId, projectId, checkedAt) : denyCell(db, scope, cellId, checkedAt);
    });
    this.notifyProjectCache();
  }

  private async projectNetworkScope(scope: OperatorWorkshop): Promise<CatalogSession> {
    const session = await this.syncSession(scope.owner);
    scope.assertCurrent();
    return { deviceToken: session.access_token, operatorId: scope.actor, operatorToken: scope.token, workshopId: scope.workshop };
  }

  get installedAndroidUpdateBuild() { return installedAndroidUpdateBuild; }

  async androidUpdate(signal: AbortSignal, expected?: AndroidUpdate) {
    if (!installedAndroidUpdateBuild || !this.snapshot.online) throw new Error('Conecte-se à internet para consultar atualizações.');
    const scope = await this.operatorWorkshop();
    const session = await this.projectNetworkScope(scope);
    const result = await requestAndroidUpdate(session, installedAndroidUpdateBuild, url, signal, expected);
    scope.assertCurrent();
    return result;
  }

  async prepareForAndroidInstall() {
    const scope = await this.operatorWorkshop();
    await this.database.idle();
    scope.assertCurrent();
    if (this.snapshot.syncing || this.outbox.running || this.draftUploads.running || this.mediaTransfers.size) {
      throw new Error('O EM está enviando registros. Aguarde o envio atual e tente novamente.');
    }
  }

  private projectPreparationKey(scope: OperatorWorkshop, cellId: string, projectId: string) {
    return JSON.stringify([scope.workshop, scope.actor, cellId, projectId]);
  }

  async projectOfflineStatus(cellId: string, projectId: string): Promise<ProjectOfflineStatus> {
    const scope = await this.projectScope(cellId);
    const key = this.projectPreparationKey(scope, cellId, projectId);
    const db = this.database.connection();
    const [pinned, saved] = await Promise.all([projectIsPinned(db, scope, cellId, projectId), loadStoredSection(db, scope, cellId, projectId, 'offline', true)]);
    scope.assertCurrent();
    return { ready: !!saved, pinned, preparing: this.offlinePrepares.has(key), error: this.offlineErrors.get(key) };
  }

  async prepareProjectOffline(cellId: string, projectId: string, pin = false): Promise<void> {
    const scope = await this.projectScope(cellId);
    if (pin) {
      await this.database.write(db => { scope.assertCurrent(); return setProjectPin(db, scope, cellId, projectId, true, Date.now()); });
      this.notifyProjectCache();
    }
    if (!this.snapshot.online) return;
    const key = this.projectPreparationKey(scope, cellId, projectId);
    const active = this.offlinePrepares.get(key);
    if (active) return active;
    const work = Promise.resolve().then(async () => {
      await this.outbox.waitUntilIdle();
      scope.assertCurrent();
      if (!this.snapshot.online) return;
      const previous = await loadStoredSection(this.database.connection(), scope, cellId, projectId, 'offline', true);
      if (previous && Date.now() - previous.savedAt < OFFLINE_PROJECT_FRESH_MS) return;
      await this.refreshProjectSection(cellId, projectId, 'offline');
    }).catch(error => {
      this.offlineErrors.set(key, error instanceof ProjectCacheReadError ? error.message : 'O projeto ainda está sendo preparado. Confira a conexão e tente novamente.');
      throw error;
    }).finally(() => { this.offlinePrepares.delete(key); this.notifyProjectCache(); });
    this.offlineErrors.delete(key);
    this.offlinePrepares.set(key, work);
    this.notifyProjectCache();
    return work;
  }

  async unpinProjectOffline(cellId: string, projectId: string): Promise<void> {
    const scope = await this.projectScope(cellId);
    await this.database.write(db => { scope.assertCurrent(); return setProjectPin(db, scope, cellId, projectId, false, Date.now()); });
    this.notifyProjectCache();
  }

  private resumeProjectPins() {
    this.resumeOfflinePins ??= this.projectScope().then(async scope => {
      for (const pin of await unpreparedPins(this.database.connection(), scope)) {
        scope.assertCurrent();
        if (!this.snapshot.online || AppState.currentState !== 'active') return;
        if (canAccessCell(this.snapshot.operator, pin.cell)) await this.prepareProjectOffline(pin.cell, pin.project).catch(() => undefined);
      }
    }).catch(() => undefined).finally(() => { this.resumeOfflinePins = undefined; });
  }

  async legacyProjectAvailable(cellId: string, projectId: string): Promise<boolean> {
    const scope = await this.projectScope(cellId);
    const db = this.database.connection();
    if (await cellIsDenied(db, scope, cellId) || await projectIsDenied(db, scope, cellId, projectId)) return false;
    const [baseline, project, allocations] = await Promise.all([
      this.database.local<string | false>(legacyProjectSnapshotKey), this.get('rm_projetos', projectId),
      this.list('rm_celulas_projeto', { field: 'projeto_id', value: projectId }),
    ]);
    scope.assertCurrent();
    const allocation = allocations.find(row => row.celula_id === cellId && cellInCatalog(row));
    if (!baseline || !project || !allocation
      || !(Date.parse(project.updated_at) <= Date.parse(baseline)) || !(Date.parse(allocation.updated_at) <= Date.parse(baseline))) return false;
    const models = Array.isArray(allocation.forms_ids) ? allocation.forms_ids as string[] : [];
    const present = await Promise.all(models.map(id => this.database.get('rm_forms', id)));
    scope.assertCurrent();
    return present.every(Boolean);
  }

  async resolveProjectQr(cellId: string, projectId: string): Promise<boolean> {
    if (this.snapshot.online) {
      const page = await this.refreshProjectPage({ cellId, projectId, page: 1 });
      return page.items.length === 1 && page.items[0].project_id === projectId;
    }
    return !!await this.readProjectSection(cellId, projectId, 'offline') || this.legacyProjectAvailable(cellId, projectId);
  }

  async refreshComments(): Promise<void> {
    if (!this.snapshot.online || !this.snapshot.ready || !this.client) return;
    if (this.projectCacheEnabled) return;
    if (!scopedCatalog) return this.sync();
    const scope = await this.operatorWorkshop();
    const { data, error } = await this.supabase().auth.getSession();
    scope.assertCurrent();
    if (error || data.session?.user.id !== scope.owner) throw new Error('Renove o acesso do dispositivo para consultar os comentários.');
    await this.pullComments({ deviceToken: data.session.access_token, operatorToken: scope.token,
      operatorId: scope.actor, workshopId: scope.workshop });
  }

  private pullComments(scope: CatalogSession): Promise<void> {
    // Opening the history and the bulk pull share one cursor and reconciliation.
    const work = this.commentPull.catch(() => undefined).then(async () => {
      if (!this.snapshot.online || this.operatorToken !== scope.operatorToken) return;
      try { await this.pullWorkshopCatalog('rm_comentarios', scope); }
      finally {
        if (this.operatorToken === scope.operatorToken) {
          this.catalogRevision++;
          this.update({});
        }
      }
    });
    this.commentPull = work;
    return work;
  }
  get = async (table: string, id: string) => {
    const row = await this.database.get(table, id);
    return row ? (await this.visibleCatalogRows(table, [row]))[0] ?? null : null;
  };

  private async visibleCatalogRows(table: string, rows: Row[]): Promise<Row[]> {
    if (!scopedCatalog) return rows;
    const operator = this.snapshot.operator;
    const scope = await this.operatorWorkshop().catch(() => null);
    if (!scope || operator?.operador_id !== scope.actor) return [];
    if (!operatorScopedCatalogTable(table)) return rows;
    const manifest = await this.database.local<string[]>(operatorCatalogKey(scope.workshop, scope.actor, table));
    scope.assertCurrent();
    return visibleOperatorCatalogRows(table, rows, operator, manifest ?? null);
  }
  getLocal = <T = unknown>(key: string) => this.database.local<T>(key);
  async saveLocal(key: string, value: unknown) { await this.database.saveLocal(key, value); this.update({}); }
  private async readReceivingEntry(db: ReturnType<LocalDatabase['connection']>, actor: string): Promise<ReceivingDraftEntry | null> {
    const rows = await db.getAllAsync<{key: string; value: string}>('SELECT key,value FROM local_meta WHERE key IN (?,?)', `recebimento:${actor}`, `receiving-sync:${actor}`);
    const raw = rows.find(row => row.key === `recebimento:${actor}`);
    if (!raw) return null;
    const data = restoreReceiving(JSON.parse(raw.value), '', timestamp());
    const stored = rows.find(row => row.key === `receiving-sync:${actor}`);
    const meta = stored ? JSON.parse(stored.value) as ReceivingDraftMeta : null;
    return { data, meta: meta?.id === data.id ? meta : receivingDraftMeta(data) };
  }
  private receivingTransport(token: string): ReceivingDraftTransport {
    const invoke = async (args: ReceivingDraftCommand): Promise<ReceivingDraftRemote | null> => {
      const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), scopedDrafts ? 25_000 : 8_000);
      try {
        let data;
        if (scopedDrafts) {
          const scope = await this.operatorWorkshop();
          const session = await this.supabase().auth.getSession();
          scope.assertCurrent();
          if (session.error || !session.data.session || session.data.session.user.id !== scope.owner || scope.token !== token) {
            throw new Error('Confirme o operador original para sincronizar o rascunho.');
          }
          data = await sendWorkshopReceivingDraft({ deviceToken: session.data.session.access_token, operatorToken: token,
            workshopOrigin: scope.workshop, args }, controller.signal);
          scope.assertCurrent();
        } else {
          const params = args.action === 'save' ? { p_payload: args.payload, p_expected_revision: args.expectedRevision, p_save_id: args.saveId } : {};
          const result = await this.supabase().rpc('rm_receiving_draft_v1', { p_operator_token: token, p_action: args.action,
            p_draft_id: args.draftId, ...params }).abortSignal(controller.signal);
          if (result.error) throw result.error;
          data = result.data;
        }
        if (data == null) return null;
        if (typeof data.id !== 'string' || !Number.isSafeInteger(data.revision) || data.revision < 1 || !['draft', 'finalized'].includes(data.state) || data.payload?.id !== data.id) throw new Error('Resposta de rascunho inválida.');
        return { ...data, payload: restoreReceiving(data.payload, '', timestamp()) } as ReceivingDraftRemote;
      } finally { clearTimeout(timeout); }
    };
    return {
      read: id => invoke({ action: 'read', draftId: id }),
      save: async (id, request) => {
        const saved = await invoke({ action: 'save', draftId: id, payload: request.payload,
          expectedRevision: request.expectedRevision, saveId: request.saveId });
        if (!saved) throw new Error('O banco não confirmou o salvamento do rascunho.');
        return saved;
      },
    };
  }
  async openReceivingDraft(): Promise<Receiving> {
    const actor = this.actor(), token = this.operatorToken!;
    const origin = await this.receivingDraftOrigin(actor.operador_id);
    const entry = await this.receivingDrafts.open(actor.operador_id, () => newReceiving(Crypto.randomUUID(), timestamp()),
      this.snapshot.online ? this.receivingTransport(token) : undefined, origin);
    if (await this.operation(entry.data.id)) {
      entry.data = { ...entry.data, submitted: true };
      await this.database.saveLocal(`recebimento:${actor.operador_id}`, entry.data);
    }
    this.scheduleReceivingSync(); this.update({});
    return entry.data;
  }
  async saveReceivingDraft(data: Receiving, operatorId = this.snapshot.operator?.operador_id): Promise<void> {
    // Local writes keep the actor captured when editing began, even if the turn
    // expires or the operator changes while SQLite is draining pending writes.
    if (!operatorId) throw new Error('O responsável pelo rascunho não foi identificado.');
    await this.receivingDrafts.save(operatorId, data, await this.receivingDraftOrigin(operatorId));
    this.update({}); this.scheduleReceivingSync();
  }
  private async receivingDraftOrigin(actor: string): Promise<ReceivingDraftMeta['origin']> {
    if (!scopedDraftMedia || this.snapshot.operator?.operador_id !== actor) return undefined;
    const scope = await this.operatorWorkshop().catch(() => null);
    if (scope?.actor === actor) return { workshop: scope.workshop, device: scope.owner };
  }
  private async assertReceivingDraftOrigin(actor: string, entry?: ReceivingDraftEntry | null) {
    if (!scopedDraftMedia || !entry?.meta.origin) return;
    const current = await this.receivingDraftOrigin(actor);
    if (current?.workshop !== entry.meta.origin.workshop || current.device !== entry.meta.origin.device) {
      throw new Error('O rascunho pertence à oficina ou ao dispositivo original. Os dados continuam salvos.');
    }
  }
  async receivingDraftInfo(): Promise<ReceivingDraftMeta | null> {
    const actor = this.snapshot.operator;
    if (!actor) return null;
    await this.database.idle();
    return (await this.readReceivingEntry(this.database.connection(), actor.operador_id))?.meta ?? null;
  }
  async recoverReceivingDraft(): Promise<Receiving> {
    const actor = this.actor(), token = this.operatorToken!;
    if (!this.snapshot.online) throw new Error('Conecte para consultar a versão do banco. Seu rascunho local está salvo.');
    await this.database.idle();
    const local = await this.readReceivingEntry(this.database.connection(), actor.operador_id);
    if (local && await this.operation(local.data.id)) throw new Error('Consulte o recebimento já colocado na fila antes de trocar o rascunho.');
    const entry = await this.receivingDrafts.recover(actor.operador_id, this.receivingTransport(token), await this.receivingDraftOrigin(actor.operador_id));
    this.update({}); return entry.data;
  }
  private scheduleReceivingSync() {
    if (this.receivingDebounce) clearTimeout(this.receivingDebounce);
    this.receivingDebounce = setTimeout(() => {
      void (scopedDraftMedia ? this.draftUploads.run() : this.syncReceivingDraft()).catch(() => undefined);
    }, 1_200);
  }
  private async syncReceivingDraft(): Promise<void> {
    const actor = this.snapshot.operator, token = this.operatorToken;
    if (!actor || !token || !this.snapshot.online || !this.client) return;
    // A newly opened slot can coexist locally with an older confirmed receiving
    // in FIFO. Let those receipts finalize first instead of treating its still
    // active cloud draft as a permanent version conflict for the new slot.
    if ((await this.listQueue()).some(row => row.actor_id === actor.operador_id && row.rpc_name === 'rm_submit_recebimento_v1')) return;
    const media = await this.database.connection().getAllAsync<{local_uri: string; public_url: string}>("SELECT local_uri,public_url FROM local_media_upload_queue WHERE status='uploaded'");
    const uploaded = new Map(media.map(row => [row.local_uri, row.public_url]));
    try {
      if (scopedDraftMedia) await this.assertReceivingDraftOrigin(actor.operador_id, await this.readReceivingEntry(this.database.connection(), actor.operador_id));
      await this.receivingDrafts.sync(actor.operador_id, this.receivingTransport(token), value => replaceMedia(value, uploaded), async id => !!await this.operation(id));
    } finally { this.update({}); }
  }
  async submitReceivingDraft(): Promise<string> {
    const actor = this.actor();
    return this.receivingDrafts.submission(actor.operador_id, async entry => {
      if (this.snapshot.operator?.operador_id !== actor.operador_id) throw new Error('O operador mudou. Retome com o responsável antes de enviar.');
      if (await this.operation(entry.data.id)) return entry.data.id;
      await this.assertReceivingDraftOrigin(actor.operador_id, entry);
      if (this.snapshot.online) {
        const transport = this.receivingTransport(this.operatorToken!);
        const cloud = await transport.read(entry.data.id).catch(() => null);
        if (cloud?.state === 'finalized') {
          await this.receivingDrafts.open(actor.operador_id, () => entry.data, transport);
          this.update({});
          throw Object.assign(new Error('Este recebimento já foi concluído no banco. O protocolo original foi preservado.'), { code: 'RECEIVING_FINALIZED' });
        }
      }
      if (this.snapshot.operator?.operador_id !== actor.operador_id) throw new Error('O operador mudou. Retome com o responsável antes de enviar.');
      return this.enqueue('rm_submit_recebimento_v1', { ...receivingPayload(entry.data), p_receiving_draft_id: entry.data.id,
        p_receiving_draft_revision: entry.meta.revision, p_receiving_draft_save_id: entry.meta.pending?.saveId ?? null,
        p_receiving_draft_snapshot: { ...entry.data, submitted: false } }, entry.data.id, undefined, entry);
    });
  }
  private actor() {
    if (!this.snapshot.operator || !this.operatorToken) throw new Error('Identifique o operador antes de registrar dados.');
    if (Date.now() - Date.parse(this.snapshot.operator.authenticated_at) >= 86_400_000 || Date.parse(this.snapshot.operator.token_expires_at ?? '') < Date.now()) {
      this.operatorToken = null;
      this.update({ operator: null });
      throw new Error('A identificação do turno expirou. Identifique-se novamente; seus rascunhos estão preservados.');
    }
    return this.snapshot.operator;
  }
  private async draftProjectSection(context: DraftContext): Promise<ProjectSnapshot | null> {
    if (!this.projectCacheEnabled) return null;
    const snapshot = await this.readProjectSection(context.celula_id, context.projeto_id, 'forms');
    if (!snapshot) {
      if (await this.legacyProjectAvailable(context.celula_id, context.projeto_id)) return null;
      throw new Error('Abra o formulário com conexão para carregar as perguntas. Seu rascunho foi preservado.');
    }
    const allocation = snapshot.tables.rm_celulas_projeto?.find(row => row.celula_id === context.celula_id && row.projeto_id === context.projeto_id && cellInCatalog(row));
    if (!Array.isArray(allocation?.forms_ids) || !allocation.forms_ids.includes(context.form_id)) {
      throw new Error('Este formulário não está vinculado ao projeto nesta célula. O rascunho foi preservado.');
    }
    const reason = cellWorkReason(allocation);
    if (reason) throw new Error(reason);
    return snapshot;
  }
  private priorLocalFormSubmission(db: ReturnType<LocalDatabase['connection']>, project: string, cell: string, form: string, protocol?: string) {
    return db.getFirstAsync<{id: string}>(PRIOR_FORM_SUBMISSION_SQL, protocol ?? null, protocol ?? null, project, cell, form);
  }

  private async draftDefinition(context: DraftContext, snapshot: ProjectSnapshot | null): Promise<FormDraftDefinition> {
    const [form, questions, items, project] = snapshot ? [
      snapshot.tables.rm_forms?.find(row => row.id === context.form_id), snapshot.tables.rm_questoes ?? [],
      snapshot.tables.rm_itens_questoes ?? [], snapshot.tables.rm_projetos?.find(row => row.id === context.projeto_id),
    ] : await Promise.all([this.get('rm_forms', context.form_id), this.list('rm_questoes', { field: 'form_id', value: context.form_id }),
      this.list('rm_itens_questoes'), this.get('rm_projetos', context.projeto_id)]);
    if (!form || !project) throw new Error('Modelo e projeto ainda não estão disponíveis neste dispositivo.');
    const definition = formDraftDefinition(form, questions, items, project.equipamento_id ?? null);
    if (!definition.questions.some(question => question.tipo !== 'subt_tulo')) throw new Error('Sincronize as perguntas antes de iniciar o preenchimento.');
    return definition;
  }

  async findDraft(context: DraftContext) {
    const local = await this.accessDraft(context, false);
    if (!scopedInspectionDrafts || !this.snapshot.online || context.registro_formulario_id
      || local?.status === 'ready_to_sync' || local?.status === 'synced'
      || local && (!local.state?.remote || local.state.remote.pending || local.state.remote.synced_local_revision !== local.state.local_revision)) return local;
    const remote = await this.readInspectionFromServer(context).catch(() => null);
    return remote ? this.accessDraft(context, true, remote) : local;
  }

  async readInspectionFromServer(context: DraftContext): Promise<RemoteFormDraft | null> {
    if (!scopedInspectionDrafts || !this.snapshot.online || context.registro_formulario_id) return null;
    const scope = await this.operatorWorkshop();
    const device = await this.syncSession(scope.owner);
    scope.assertCurrent();
    const remote = await sendFormDraft({ device: device.access_token, actor: scope.actor, workshop: scope.workshop, operator: scope.token }, context, { action: 'read' });
    scope.assertCurrent();
    return remote as RemoteFormDraft | null;
  }

  async useServerInspection(context: DraftContext, remote: RemoteFormDraft, previousId: string) {
    const draft = await this.accessDraft(context, true, remote, previousId);
    if (!draft || draft.draft_id !== remote.id || draft.state?.remote?.remote_revision !== remote.revision) {
      throw new Error('A versão do servidor não foi aplicada. O rascunho local foi preservado.');
    }
    return draft;
  }

  async preservedInspection(context: DraftContext): Promise<Pick<Draft, 'answers' | 'started_at'> | null> {
    if (!scopedInspectionDrafts) return null;
    const scope = await this.operatorWorkshop();
    await this.draftProjectSection(context);
    await this.database.idle();
    scope.assertCurrent();
    const row = await this.database.connection().getFirstAsync<{ snapshot: string }>(`SELECT snapshot FROM local_form_draft_conflicts
      WHERE workshop_id=? AND actor_id=? AND project_id=? AND cell_id=? AND form_id=? ORDER BY saved_at DESC LIMIT 1`,
    scope.workshop, scope.actor, context.projeto_id, context.celula_id, context.form_id);
    scope.assertCurrent();
    return row ? JSON.parse(row.snapshot) : null;
  }

  async getDraft(context: DraftContext): Promise<Draft> {
    const draft = await this.accessDraft(context, true);
    if (!draft) throw new Error('Rascunho indisponível.');
    if (!context.registro_formulario_id && draft.status === 'in_progress') this.scheduleInspectionSave();
    return draft;
  }

  private async accessDraft(context: DraftContext, create: boolean, remote?: RemoteFormDraft, previousId?: string): Promise<Draft | null> {
    const actor = this.actor();
    const token = this.operatorToken;
    const scope = scopedCatalog ? await this.operatorWorkshop() : null;
    const snapshot = await this.draftProjectSection(context);
    if (!context.registro_formulario_id) {
      const records = snapshot ? snapshot.tables.rm_registros_formulario ?? []
        : await this.list('rm_registros_formulario', { field: 'projeto_id', value: context.projeto_id });
      if (submittedFormRecord(records, context.projeto_id, context.celula_id, context.form_id)) {
        throw new Error('Este formulário já foi respondido. Consulte as respostas enviadas.');
      }
    }
    const sourceRecord = create && context.registro_formulario_id ? snapshot
      ? snapshot.tables.rm_registros_formulario?.find(record => record.id === context.registro_formulario_id)
      : await this.get('rm_registros_formulario', context.registro_formulario_id) : null;
    const definition = remote?.model_snapshot ?? (create && !context.registro_formulario_id ? await this.draftDefinition(context, snapshot) : null);
    const originals = create && context.registro_formulario_id ? (snapshot
      ? (snapshot.tables.rm_respostas ?? []).filter(r => r.registro_formulario_id === context.registro_formulario_id)
      : await this.list('rm_respostas', { field: 'registro_formulario_id', value: context.registro_formulario_id })) : [];
    return this.database.write(async db => {
      scope?.assertCurrent();
      if (token !== this.operatorToken || actor.operador_id !== this.snapshot.operator?.operador_id || !canAccessCell(actor, context.celula_id)) {
        throw new Error('O acesso deste operador à célula precisa ser confirmado.');
      }
      let draft = await db.getFirstAsync<Omit<Draft, 'answers'>>(`SELECT d.*, c.registro_formulario_id
        FROM local_form_drafts d LEFT JOIN local_draft_context c USING(draft_id)
        WHERE projeto_id=? AND celula_id=? AND form_id=? AND operador_id=?`,
        context.projeto_id, context.celula_id, context.form_id, actor.operador_id);
      if (!context.registro_formulario_id &&
          await this.priorLocalFormSubmission(db, context.projeto_id, context.celula_id, context.form_id, draft?.client_submission_id)) {
        throw new Error('Já existe um envio deste formulário neste dispositivo. Aguarde a confirmação para consultar as respostas.');
      }
      const loadState = (id: string) => db.getFirstAsync<Omit<FormDraftState, 'definition'> & { definition: string }>(
        'SELECT workshop_id, definition, updated_at, local_revision FROM local_form_draft_state WHERE draft_id=?', id);
      let state = draft ? await loadState(draft.draft_id) : null;
      if (state && state.workshop_id !== (scope?.workshop ?? null)) throw new Error('O rascunho pertence à oficina original. Os dados foram preservados.');
      if (remote && (remote.operator_id !== actor.operador_id || remote.workshop_id !== scope?.workshop
        || !inheritedAnswersMatch(remote.answers, remote.model_snapshot))) {
        throw new Error('Não foi possível conferir o rascunho recebido do servidor.');
      }
      if (previousId && remote && scope && draft?.draft_id === previousId && state && draft.status === 'in_progress') {
        const sync = await db.getFirstAsync<FormDraftRemoteState>(FORM_DRAFT_REMOTE_SQL, previousId);
        if (sync?.conflict) {
          const versions = await db.getAllAsync<{ payload: string }>('SELECT payload FROM local_answer_payload WHERE draft_id=?', previousId);
          const backup = { ...draft, state, answers: versions.map(row => JSON.parse(row.payload)) };
          await db.runAsync(`INSERT INTO local_form_draft_conflicts
            (id,draft_id,revision,workshop_id,actor_id,project_id,cell_id,form_id,saved_at,snapshot) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          Crypto.randomUUID(), previousId, state.local_revision, scope.workshop, scope.actor, context.projeto_id, context.celula_id, context.form_id, timestamp(), JSON.stringify(backup));
          await db.runAsync('DELETE FROM local_form_drafts WHERE draft_id=?', previousId);
          draft = state = null;
        }
      }
      const version = draft && sourceRecord ? await db.getFirstAsync<{ value: string }>('SELECT value FROM local_meta WHERE key=?', `draft_version:${draft.draft_id}`) : null;
      const nextRevision = draft?.status === 'synced' && sourceRecord?.status === 'direcionado' && sourceRecord.updated_at !== (version ? JSON.parse(version.value) : null);
      if (draft && ((draft.registro_formulario_id ?? null) !== (context.registro_formulario_id ?? null) || nextRevision)) {
        if (!create) return null;
        if (draft.status !== 'synced') throw new Error('Há um rascunho ou envio pendente deste formulário. Conclua o preenchimento atual primeiro.');
        await db.runAsync('DELETE FROM local_form_drafts WHERE draft_id=?', draft.draft_id);
        draft = state = null;
      }
      const canRestore = remote && (!draft || draft.status === 'in_progress' && draft.draft_id === remote.id && state
        && await db.getFirstAsync(`SELECT 1 FROM local_form_draft_remote
          WHERE draft_id=? AND pending IS NULL AND conflict=0 AND synced_local_revision=? AND remote_revision<?`,
        draft.draft_id, state.local_revision, remote.revision));
      if (!draft) {
        if (!create) return null;
        const id = remote?.id ?? Crypto.randomUUID(), started = remote?.started_at ?? timestamp();
        draft = { ...context, draft_id: id, client_submission_id: remote?.submission_id ?? Crypto.randomUUID(), operador_id: actor.operador_id, started_at: started, status: 'in_progress' };
        await db.runAsync('INSERT INTO local_form_drafts(draft_id,client_submission_id,projeto_id,celula_id,form_id,operador_id,started_at) VALUES (?,?,?,?,?,?,?)',
          id, draft.client_submission_id, context.projeto_id, context.celula_id, context.form_id, actor.operador_id, started);
        await db.runAsync('INSERT INTO local_draft_context(draft_id,registro_formulario_id) VALUES (?,?)', id, context.registro_formulario_id ?? null);
        if (sourceRecord) await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?)', `draft_version:${id}`, JSON.stringify(sourceRecord.updated_at ?? null));
        for (const answer of originals.filter(row => typeof row.questao_id === 'string' && !!row.questao_id)) {
          await this.putFormAnswer(db, id, { ...answer, resposta_id: answer.id, is_na: answer.resposta === 'N/A' } as unknown as Answer, started);
        }
      }
      if (remote && canRestore) {
        await db.runAsync('DELETE FROM local_answer_payload WHERE draft_id=?', draft.draft_id);
        await db.runAsync('DELETE FROM local_respostas_draft WHERE draft_id=?', draft.draft_id);
        for (const answer of remote.answers) await this.putFormAnswer(db, draft.draft_id, answer, remote.updated_at);
        await db.runAsync(`INSERT INTO local_form_draft_remote(draft_id,remote_revision,synced_local_revision)
          VALUES (?,?,?) ON CONFLICT(draft_id) DO UPDATE SET remote_revision=excluded.remote_revision,
          synced_local_revision=excluded.synced_local_revision`, draft.draft_id, remote.revision, state?.local_revision ?? 0);
        if (state) {
          await db.runAsync('UPDATE local_form_draft_state SET updated_at=? WHERE draft_id=?', remote.updated_at, draft.draft_id);
          state.updated_at = remote.updated_at;
        }
      }
      const rows = await db.getAllAsync<{ payload: string }>('SELECT payload FROM local_answer_payload WHERE draft_id=?', draft.draft_id);
      const answers = rows.map(row => JSON.parse(row.payload) as Answer);
      if (definition && !state && draft.status === 'in_progress') {
        if (!inheritedAnswersMatch(answers, definition)) throw new Error('O rascunho anterior usa perguntas ou opções diferentes. As respostas foram preservadas.');
        const last = await db.getFirstAsync<{ at: string | null }>('SELECT max(updated_at) as at FROM local_respostas_draft WHERE draft_id=?', draft.draft_id);
        state = { workshop_id: scope?.workshop ?? null, definition: JSON.stringify(definition), updated_at: remote?.updated_at ?? last?.at ?? draft.started_at, local_revision: 0 };
        await db.runAsync('INSERT INTO local_form_draft_state(draft_id,workshop_id,definition,updated_at) VALUES (?,?,?,?)',
          draft.draft_id, state.workshop_id, state.definition, state.updated_at);
      }
      if (state && scopedInspectionDrafts) await db.runAsync('INSERT OR IGNORE INTO local_form_draft_remote(draft_id) VALUES (?)', draft.draft_id);
      const sync = state && scopedInspectionDrafts ? await db.getFirstAsync<FormDraftRemoteState>(FORM_DRAFT_REMOTE_SQL, draft.draft_id) : null;
      return { ...draft, answers, ...(state && { state: { ...state, remote: sync ?? undefined, definition: JSON.parse(state.definition) as FormDraftDefinition } }) };
    });
  }
  async saveAnswer(draftId: string, answer: Answer) {
    const actor = this.actor();
    const workshop = scopedCatalog ? this.localWorkshop : null;
    const saved = await this.database.write(async db => {
      const draft = await db.getFirstAsync<{status: string; operador_id: string; workshop_id: string | null; definition: string | null}>(`SELECT d.status,d.operador_id,s.workshop_id,s.definition
        FROM local_form_drafts d LEFT JOIN local_form_draft_state s USING(draft_id) WHERE draft_id=?`, draftId);
      if (draft?.operador_id !== actor.operador_id) throw new Error('Este rascunho pertence a outro operador.');
      if (draft.status !== 'in_progress') throw new Error('Este formulário já foi colocado na fila de envio.');
      if (draft.definition && (draft.workshop_id !== workshop || !inheritedAnswersMatch([answer], JSON.parse(draft.definition)))) {
        throw new Error('A resposta não corresponde à oficina ou à versão do rascunho.');
      }
      const at = timestamp();
      await this.putFormAnswer(db, draftId, answer, at);
      await db.runAsync('UPDATE local_form_draft_state SET local_revision=local_revision+1,updated_at=? WHERE draft_id=?', at, draftId);
      return at;
    });
    this.scheduleInspectionSave();
    return saved;
  }

  private async putFormAnswer(db: ReturnType<LocalDatabase['connection']>, draftId: string, answer: Answer, at: string) {
    await db.runAsync(`INSERT INTO local_answer_payload(draft_id,questao_id,payload) VALUES (?,?,?) ON CONFLICT(draft_id,questao_id) DO UPDATE SET payload=excluded.payload`, draftId, answer.questao_id, JSON.stringify(answer));
      await db.runAsync(`INSERT INTO local_respostas_draft(id,draft_id,questao_id,indice,enunciado,tipo,dimensoes,resposta,itens_json,itens_questoes_ids_json,local_fotos_uris_json,uploaded_fotos_urls_json,local_assinatura_uri,uploaded_assinatura_url,date_inicio,data_fim,hora,is_na,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(draft_id,questao_id) DO UPDATE SET resposta=excluded.resposta,itens_json=excluded.itens_json,itens_questoes_ids_json=excluded.itens_questoes_ids_json,local_fotos_uris_json=excluded.local_fotos_uris_json,uploaded_fotos_urls_json=excluded.uploaded_fotos_urls_json,local_assinatura_uri=excluded.local_assinatura_uri,uploaded_assinatura_url=excluded.uploaded_assinatura_url,date_inicio=excluded.date_inicio,data_fim=excluded.data_fim,hora=excluded.hora,is_na=excluded.is_na,updated_at=excluded.updated_at`,
        Crypto.randomUUID(), draftId, answer.questao_id, answer.indice, answer.enunciado, answer.tipo, answer.dimensoes ?? null, answer.resposta ?? null, JSON.stringify(answer.itens ?? []), JSON.stringify(answer.itens_questoes_ids ?? []),
        JSON.stringify((answer.fotos_urls ?? []).filter(isLocalUri)), JSON.stringify((answer.fotos_urls ?? []).filter(u => !isLocalUri(u))),
        answer.assinatura_url && isLocalUri(answer.assinatura_url) ? answer.assinatura_url : null,
        answer.assinatura_url && !isLocalUri(answer.assinatura_url) ? answer.assinatura_url : null,
        answer.date_inicio ?? null, answer.data_fim ?? null, answer.hora ?? null, answer.is_na ? 1 : 0, at);
  }
  saveDraft = (draftId: string, answer: Answer) => this.saveAnswer(draftId, answer);

  private async inspectionMetadata(db: ReturnType<LocalDatabase['connection']>, draftId: string, scope: OperatorWorkshop) {
    scope.assertCurrent();
    return db.getFirstAsync<Omit<Draft, 'answers' | 'state'> &
      { definition: string; updated_at: string; local_revision: number }>(`SELECT d.*,s.definition,s.updated_at,s.local_revision
      FROM local_form_drafts d JOIN local_form_draft_state s USING(draft_id) LEFT JOIN local_draft_context c USING(draft_id)
      WHERE d.draft_id=? AND d.operador_id=? AND s.workshop_id=? AND c.registro_formulario_id IS NULL AND d.status='in_progress'`,
    draftId, scope.actor, scope.workshop);
  }

  async inspectionSyncLabel(draftId: string) {
    if (!scopedInspectionDrafts || !this.snapshot.operator) return 'Salvo no dispositivo';
    const scope = await this.operatorWorkshop();
    await this.database.idle();
    const db = this.database.connection();
    const draft = await this.inspectionMetadata(db, draftId, scope);
    const remote = draft ? await db.getFirstAsync<FormDraftRemoteState>(FORM_DRAFT_REMOTE_SQL, draftId) : null;
    scope.assertCurrent();
    if (remote?.conflict || remote?.reason) {
      const issue = inspectionIssue(remote.reason);
      return issue ? inspectionIssues[issue] + '. As respostas foram preservadas.' : FORM_DRAFT_CONFLICT_LABEL;
    }
    if (remote && remote.synced_local_revision === draft?.local_revision && !remote.pending) return 'Rascunho sincronizado';
    return 'Aguardando sincronização do rascunho';
  }

  private scheduleInspectionSave() {
    if (!scopedInspectionDrafts || !this.snapshot.online) return;
    if (this.inspectionDebounce) clearTimeout(this.inspectionDebounce);
    this.inspectionDebounce = setTimeout(() => { void this.flushInspections().catch(() => undefined); }, 900);
  }

  private async flushInspections(force = false) {
    if (!scopedInspectionDrafts || !this.snapshot.online || !this.snapshot.operator) return;
    const scope = await this.operatorWorkshop();
    await this.database.idle();
    scope.assertCurrent();
    const rows = await this.database.connection().getAllAsync<{ draft_id: string }>(`SELECT d.draft_id FROM local_form_drafts d
      JOIN local_form_draft_state s USING(draft_id) JOIN local_form_draft_remote r USING(draft_id)
      WHERE d.operador_id=? AND s.workshop_id=? AND d.status='in_progress' AND r.conflict=0
      AND (r.pending IS NOT NULL OR r.synced_local_revision<s.local_revision) ORDER BY s.updated_at`, scope.actor, scope.workshop);
    for (const row of rows) {
      scope.assertCurrent();
      await this.syncInspection(row.draft_id, force);
    }
  }

  private syncInspection(id: string, force: boolean): Promise<void> {
    if (!scopedInspectionDrafts || !this.snapshot.online || this.finalizingInspections.has(id)) return Promise.resolve();
    const existing = this.inspectionSaves.get(id);
    if (existing) return force ? existing.then(() => this.syncInspection(id, true)) : existing;
    const run = this.pushInspectionDraft(id, force).catch(() => undefined).finally(() => {
      this.inspectionSaves.delete(id);
      this.update({});
    });
    this.inspectionSaves.set(id, run);
    return run;
  }

  private async pushInspectionDraft(id: string, force: boolean) {
    const scope = await this.operatorWorkshop();
    while (this.snapshot.online && !this.finalizingInspections.has(id)) {
      // Capture the answer contents and generation together, before uploading files.
      const draft = await this.database.write(async db => {
        const row = await this.inspectionMetadata(db, id, scope);
        if (!row) return null;
        const remote = await db.getFirstAsync<FormDraftRemoteState>(FORM_DRAFT_REMOTE_SQL, id);
        if (!remote || remote.conflict || (!remote.pending && remote.synced_local_revision >= row.local_revision)) return null;
        const rows = await db.getAllAsync<{ payload: string }>('SELECT payload FROM local_answer_payload WHERE draft_id=? ORDER BY questao_id', id);
        return { ...row, state: { workshop_id: scope.workshop, definition: JSON.parse(row.definition) as FormDraftDefinition,
          updated_at: row.updated_at, local_revision: row.local_revision, remote }, answers: rows.map(a => JSON.parse(a.payload) as Answer) };
      });
      if (!draft) return;
      const { remote, definition, local_revision } = draft.state;
      let intent = remote.pending;
      if (!intent) {
        const answers = await this.prepareInspectionAssets(draft, scope, force);
        intent = JSON.stringify({ localRevision: local_revision, command: {
          action: 'save', draftId: id, submissionId: draft.client_submission_id, expectedRevision: remote.remote_revision,
          saveId: Crypto.randomUUID(), startedAt: draft.started_at, equipmentId: definition.equipment,
          modelStamp: formDraftStamp(definition), answers,
        } } satisfies PendingFormDraftSave);
        await this.database.write(async db => {
          scope.assertCurrent();
          await db.runAsync('UPDATE local_form_draft_remote SET pending=? WHERE draft_id=? AND pending IS NULL', intent, id);
        });
      }
      const pending = JSON.parse(intent) as PendingFormDraftSave;
      const device = await this.syncSession(scope.owner);
      scope.assertCurrent();
      try {
        const ack = await sendFormDraft({ device: device.access_token, operator: scope.token, actor: scope.actor, workshop: scope.workshop }, draft, pending.command);
        if (!ack) throw new Error('O servidor não confirmou o rascunho.');
        await this.database.write(async db => {
          scope.assertCurrent();
          await db.runAsync(`UPDATE local_form_draft_remote SET remote_revision=?,synced_local_revision=?,pending=NULL
            WHERE draft_id=? AND pending=?`, ack.revision, pending.localRevision, id, intent);
        });
        if (!force) {
          this.scheduleInspectionSave();
          return;
        }
      } catch (error) {
        const rejection = error as { code?: string; details?: unknown };
        if (rejection.code !== 'PT409') throw error;
        const reason = inspectionIssue(rejection.details) ?? 'form_conflict';
        await this.database.write(async db => {
          scope.assertCurrent();
          const saved = await db.runAsync('UPDATE local_form_draft_remote SET conflict=1 WHERE draft_id=? AND pending=?', id, intent);
          if (saved.changes) await this.saveInspectionIssue(db, id, reason);
        });
        return;
      }
    }
  }

  private async prepareInspectionAssets(draft: Draft, scope: OperatorWorkshop, force: boolean) {
    const refs = new Map<string, InspectionAsset['kind']>();
    for (const answer of draft.answers) {
      for (const photo of answer.fotos_urls ?? []) if (isLocalUri(photo)) refs.set(photo, 'photo');
      if (answer.assinatura_url && isLocalUri(answer.assinatura_url)) refs.set(answer.assinatura_url, 'signature');
    }
    const files = await this.mediaForUris([...refs.keys()]);
    const uploaded = new Map<string, string>();
    for (const file of files) {
      const kind = refs.get(file.local_uri);
      if (!kind) continue;
      const url = await this.uploadQueuedMedia(file.id, force, scope.owner, scope, undefined, undefined, { draft, kind });
      if (url) uploaded.set(file.local_uri, url);
    }
    if (refs.size !== uploaded.size) throw new Error('Ainda há evidências sem confirmação no rascunho.');
    // Definitive identifiers belong only to the existing revision workflow.
    return replaceMedia(draft.answers.map(({ resposta_id: _id, revisar: _revisar, ...answer }) => answer), uploaded);
  }

  async confirmLocalFormDraft(draftId: string) {
    const owner = this.actor().operador_id;
    const workshop = scopedCatalog ? this.localWorkshop : null;
    const at = await this.database.write(async db => {
      const row = await db.getFirstAsync<{ operador_id: string; workshop_id: string | null; status: string }>(
        `SELECT d.operador_id,s.workshop_id,d.status FROM local_form_drafts d JOIN local_form_draft_state s USING(draft_id)
         WHERE draft_id=?`, draftId);
      if (!row || row.operador_id !== owner || row.workshop_id !== workshop || row.status !== 'in_progress') {
        throw new Error('O rascunho não está disponível para edição nesta oficina.');
      }
      const at = timestamp();
      await db.runAsync('UPDATE local_form_draft_state SET local_revision=local_revision+1,updated_at=? WHERE draft_id=?', at, draftId);
      return at;
    });
    await this.syncInspection(draftId, true);
    return { at, sync: await this.inspectionSyncLabel(draftId) };
  }

  submitDraft(draftId: string, revisionRecordId?: string): Promise<string> {
    const existing = this.finalizingInspections.get(draftId);
    if (existing) return existing;
    const run = this.queueInspection(draftId, revisionRecordId).finally(() => this.finalizingInspections.delete(draftId));
    this.finalizingInspections.set(draftId, run);
    return run;
  }

  private async saveInspectionIssue(db: ReturnType<LocalDatabase['connection']>, id: string, reason: InspectionIssue) {
    await db.runAsync('INSERT INTO local_form_draft_issues(draft_id,reason) VALUES (?,?) ON CONFLICT(draft_id) DO UPDATE SET reason=excluded.reason', id, reason);
  }

  private async reconcileInspection(draft: Draft, current: FormDraftDefinition): Promise<Draft> {
    const state = draft.state, sync = state?.remote;
    if (!state || !sync || !this.snapshot.online || !this.projectCacheEnabled) return draft;
    if (!sync.conflict && canonicalJson(formDraftStamp(state.definition)) === canonicalJson(formDraftStamp(current))) return draft;
    const issue = inspectionIssue(sync.reason);
    if (issue === 'form_already_submitted' || issue === 'form_draft_protocol') return draft;

    const scope = await this.operatorWorkshop();
    const remote = await this.readInspectionFromServer(draft);
    const snapshot = await this.refreshProjectSection(draft.celula_id, draft.projeto_id, 'forms');
    const confirmed = submittedFormRecord(snapshot.tables.rm_registros_formulario ?? [], draft.projeto_id, draft.celula_id, draft.form_id);
    if (confirmed) throw new Error('Este formulário já foi respondido. Consulte a aba Respondidos. As respostas locais foram preservadas.');
    current = await this.draftDefinition(draft, await this.draftProjectSection(draft));
    if (!sameFormDraftContent(state.definition, current)) return draft;
    const save = sync.pending ? JSON.parse(sync.pending) as PendingFormDraftSave : null;
    const confirmedSave = remote && save && remote.id === draft.draft_id && remote.submission_id === draft.client_submission_id
      && remote.revision === save.command.expectedRevision + 1 && sync.remote_revision === save.command.expectedRevision
      && sameFormDraftContent(current, remote.model_snapshot)
      && canonicalJson(formDraftStamp(current)) === canonicalJson(formDraftStamp(remote.model_snapshot))
      && canonicalJson(remote.answers) === canonicalJson(save.command.answers) ? save : null;
    if (remote ? !confirmedSave : sync.remote_revision !== 0 || ![undefined, 'form_catalog_changed', 'form_conflict'].includes(issue)) return draft;

    return this.database.write(async db => {
      scope.assertCurrent();
      if (draft.operador_id !== scope.actor || state.workshop_id !== scope.workshop) throw new Error('Retome o rascunho na oficina original.');
      const changed = await db.runAsync(`UPDATE local_form_draft_state SET definition=?,local_revision=local_revision+1
        WHERE draft_id=? AND local_revision=? AND workshop_id=? AND EXISTS(
          SELECT 1 FROM local_form_drafts WHERE draft_id=? AND operador_id=? AND status='in_progress')`,
        JSON.stringify(current), draft.draft_id, state.local_revision, scope.workshop, draft.draft_id, scope.actor);
      if (!changed.changes) throw new Error('O rascunho mudou durante a conferência. Abra novamente para enviar.');
      const recovered = { remote_revision: remote?.revision ?? 0, synced_local_revision: confirmedSave?.localRevision ?? -1, pending: null, conflict: 0 };
      const updated = await db.runAsync(`UPDATE local_form_draft_remote SET remote_revision=?,synced_local_revision=?,pending=NULL,conflict=0
        WHERE draft_id=? AND remote_revision=? AND conflict=? AND pending IS ?`,
        recovered.remote_revision, recovered.synced_local_revision, draft.draft_id, sync.remote_revision, sync.conflict, sync.pending);
      if (!updated.changes) throw new Error('O envio mudou durante a conferência. Tente novamente.');
      await db.runAsync('DELETE FROM local_form_draft_issues WHERE draft_id=?', draft.draft_id);
      return { ...draft, state: { ...state, local_revision: state.local_revision+1, definition: current, remote: recovered } };
    });
  }

  private async queueInspection(draftId: string, revisionRecordId?: string) {
    await this.inspectionSaves.get(draftId);
    const actor = this.actor().operador_id;
    await this.database.idle();
    const row = await this.database.connection().getFirstAsync<DraftContext>('SELECT d.*, c.registro_formulario_id FROM local_form_drafts d LEFT JOIN local_draft_context c USING(draft_id) WHERE draft_id=? AND operador_id=?', draftId, actor);
    if (!row) throw new Error('Rascunho não encontrado.');
    if (revisionRecordId && revisionRecordId !== row.registro_formulario_id) throw new Error('A revisão não corresponde ao rascunho.');
    let draft = await this.getDraft(row);
    if (draft.draft_id !== draftId || draft.operador_id !== actor || this.actor().operador_id !== actor) throw new Error('Retome o rascunho com o operador original.');
    if (draft.status !== 'in_progress') return draft.client_submission_id;
    let snapshot = await this.draftProjectSection(draft);
    const recordId = revisionRecordId ?? draft.registro_formulario_id;
    if (!recordId && draft.state) {
      const current = await this.draftDefinition(draft, snapshot);
      const previous = draft;
      draft = await this.reconcileInspection(draft, current);
      if (draft !== previous) snapshot = await this.draftProjectSection(draft);
      try { assertFormDraftDefinition(draft.state!.definition, await this.draftDefinition(draft, snapshot)); }
      catch (error) {
        if (draft.state?.remote) await this.database.write(db => this.saveInspectionIssue(db, draftId, 'form_catalog_changed'));
        this.update({});
        throw error;
      }
    }
    const questions = snapshot ? (snapshot.tables.rm_questoes ?? []).filter(question => question.form_id === draft.form_id)
      : await this.list('rm_questoes', { field: 'form_id', value: draft.form_id });
    if (!questions.length) throw new Error('As perguntas do formulário ainda não estão disponíveis. O rascunho foi preservado.');
    if (draft.state?.remote?.conflict) {
      const reason = inspectionIssue(draft.state.remote.reason) ?? 'form_conflict';
      throw new Error(inspectionIssues[reason] + '. Suas respostas foram preservadas.');
    }
    const submittedAnswers = recordId ? draft.answers.filter(a => a.revisar === true) : draft.answers;
    const submittedQuestions = recordId ? questions.filter(q => submittedAnswers.some(a => a.questao_id === q.id)) : questions;
    const missing = validateAnswers(submittedQuestions, submittedAnswers);
    if (missing.length) throw new Error(`Preencha as questões obrigatórias: ${missing.join(', ')}`);
    if (recordId && !submittedAnswers.length) throw new Error('Não há respostas devolvidas para correção neste registro. Sincronize o formulário.');
    const rpc: RpcName = recordId ? 'rm_submit_form_revision_v1' : 'rm_submit_form_inspection_v1';
    const params: Record<string, unknown> = recordId ? { p_registro_formulario_id: recordId, p_respostas_corrigidas: submittedAnswers }
      : { p_client_submission_id: draft.client_submission_id, p_projeto_id: draft.projeto_id, p_celula_id: draft.celula_id, p_form_id: draft.form_id, p_tablet_user_id: this.tabletUserId, p_tempo_de_vida: Math.max(0, Math.floor((Date.now() - Date.parse(draft.started_at)) / 1000)), p_respostas: draft.answers };
    if (!recordId && scopedInspectionDrafts && draft.state?.remote) {
      const { remote, definition } = draft.state;
      const pending = remote.pending ? (JSON.parse(remote.pending) as PendingFormDraftSave).command : null;
      Object.assign(params, { p_form_draft_id: draftId, p_form_draft_revision: remote.remote_revision,
        p_form_draft_save_id: pending?.saveId, p_form_draft_model_stamp: formDraftStamp(definition),
        p_form_draft_equipment_id: definition.equipment });
    }
    if (this.actor().operador_id !== actor) throw new Error('Retome o rascunho com o operador original.');
    return this.enqueue(rpc, params, draft.client_submission_id, draftId, undefined,
      draft.state ? { draftId, actor, revision: draft.state.local_revision } : undefined);
  }
  async enqueue(rpc: RpcName, params: Record<string, unknown>, id = Crypto.randomUUID(), draftId?: string, receiving?: ReceivingDraftEntry, form?: FormDraftReservation) {
    await this.enqueueOperations(rpc, [{ id, params }], draftId, receiving, form);
    return id;
  }

  async enqueueCellPhotos(photos: readonly CellPhotoSubmission[]) {
    if (!photos.length || (photos.length > 1 && photos.some(({ params }) =>
      params.p_foto_id !== null || params.p_categoria_foto !== 'complementar'))) {
      throw new Error('O envio de várias fotos está disponível apenas para fotos complementares.');
    }
    await this.enqueueOperations('rm_record_cell_photo_v1', photos);
  }

  private async enqueueOperations(rpc: RpcName, entries: readonly { id: string; params: Record<string, unknown> }[],
    draftId?: string, receiving?: ReceivingDraftEntry, form?: FormDraftReservation) {
    if (!(RPC_NAMES as readonly string[]).includes(rpc)) throw new Error('Operação não permitida.');
    const trace = startPerformanceTrace('enqueue', rpc);
    const actor = this.actor(), token = this.operatorToken!, owner = this.snapshot.sessionUserId;
    const startedOffline = this.snapshot.connectionKnown && !this.snapshot.online;
    const scope = scopedCatalog ? await this.operatorWorkshop() : null;
    await this.database.write(async db => {
      for (const { id, params } of entries) {
        scope?.assertCurrent();
        const payload = { ...params, p_operador_id: actor.operador_id };
        const already = await db.getFirstAsync<{id: string; form_review: number; rpc_name: string; params_json: string; actor_id: string | null; draft_id: string | null; workshop_id: string | null}>(
          `SELECT o.id,o.rpc_name,o.params_json,m.actor_id,m.draft_id,m.workshop_id,
          EXISTS(SELECT 1 FROM local_form_draft_outbox_reviews r WHERE r.protocol=o.id) AS form_review
          FROM local_rpc_outbox o LEFT JOIN local_queue_meta m USING(id) WHERE o.id=?`, id);
        const resuming = !!already && already.form_review === 1 && rpc === 'rm_submit_form_inspection_v1'
          && already.rpc_name === rpc && form && already.draft_id === form.draftId && already.actor_id === actor.operador_id
          && scope && already.workshop_id === scope.workshop;
        if (already && !resuming) {
          if (already.rpc_name !== rpc || canonicalJson(JSON.parse(already.params_json)) !== canonicalJson(payload) || rpc === EXECUTION_RPC && already.actor_id !== actor.operador_id) throw new Error('Este protocolo já foi enviado com outros dados. Consulte o envio antes de alterar o registro.');
          continue;
        }
        scope?.assertCurrent();
        if (form) {
          const state = await db.getFirstAsync<{ operador_id: string; status: string; local_revision: number | null }>(`SELECT d.operador_id,d.status,s.local_revision
            FROM local_form_drafts d LEFT JOIN local_form_draft_state s USING(draft_id) WHERE draft_id=?`, form.draftId);
          assertFormDraftReservation(form, state);
        }
        if (rpc === 'rm_submit_form_inspection_v1') {
          const { p_projeto_id: project, p_celula_id: cell, p_form_id: form } = params;
          if (typeof project !== 'string' || typeof cell !== 'string' || typeof form !== 'string') throw new Error('Vínculo do formulário inválido.');
          if (await this.priorLocalFormSubmission(db, project, cell, form, id)) {
            throw new Error('Este formulário já tem um envio neste dispositivo. Consulte o registro existente.');
          }
        }
        if (receiving) {
          if (rpc !== 'rm_submit_recebimento_v1' || receiving.data.id !== id) throw new Error('Contexto de recebimento inválido.');
          assertReceivingDraftUnchanged(await this.readReceivingEntry(db, actor.operador_id), receiving);
        }
        const tokenKey = `rm.operation.${id}`;
        await secureStorage.setItem(tokenKey, token);
        if (rpc === EXECUTION_RPC) {
          if (!owner) throw new Error('A conta do dispositivo não está disponível.');
          await storeExecutionIntention(db, { id, owner, actor: actor.operador_id, tokenKey, params: payload, createdAt: timestamp() });
        } else if (resuming) {
          await db.runAsync("UPDATE local_rpc_outbox SET status='pending',params_json=?,attempts=0,last_error=NULL WHERE id=?", JSON.stringify(payload), id);
          await db.runAsync('UPDATE local_queue_meta SET token_key=?,next_retry_at=0,result_json=NULL WHERE id=?', tokenKey, id);
          await db.runAsync('DELETE FROM local_form_draft_outbox_reviews WHERE protocol=?', id);
        } else {
          await db.runAsync('INSERT INTO local_rpc_outbox(id,rpc_name,params_json,created_at) VALUES (?,?,?,?)', id, rpc, JSON.stringify(payload), timestamp());
          await db.runAsync('INSERT INTO local_queue_meta(id,actor_id,token_key,draft_id) VALUES (?,?,?,?)', id, actor.operador_id, tokenKey, draftId ?? null);
        }
        if (scope) {
          scope.assertCurrent();
          await db.runAsync('UPDATE local_queue_meta SET workshop_id=? WHERE id=?', scope.workshop, id);
        }
        if (draftId) await db.runAsync("UPDATE local_form_drafts SET status='ready_to_sync' WHERE draft_id=?", draftId);
        if (receiving) await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', `recebimento:${actor.operador_id}`, JSON.stringify({ ...receiving.data, submitted: true }));
        if (owner && (startedOffline || (this.snapshot.connectionKnown && !this.snapshot.online))) {
          await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
            syncRecoveryKey(owner, actor.operador_id, scope?.workshop ?? null), JSON.stringify(id));
        }
      }
    }).catch(error => { trace.finish('error'); throw error; });
    trace.finish('success');
    this.scheduleOutbound();
    void this.refreshCounts().catch(() => undefined);
  }
  /** Execution intentions live only in the atomic outbox+author transaction.
   * There is no independent submitted marker that can get ahead of the queue. */
  async recordExecutionEvent(params: unknown, submissionId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(submissionId)) throw new Error('Protocolo de apontamento inválido.');
    return this.enqueue(EXECUTION_RPC, parseExecutionParams(params), submissionId);
  }
  private async executionState(db: ReturnType<LocalDatabase['connection']>, scope: ExecutionScope) {
    const cacheKey = executionCacheKey(scope.owner, scope.operatorId, scope.allocationId, scope.workshopId);
    const epochKey = executionEpochKey(scope.owner, scope.operatorId);
    const values = await db.getAllAsync<{ key: string; value: string }>('SELECT key,value FROM local_meta WHERE key IN (?,?)', cacheKey, epochKey);
    const epoch = executionEpoch(values.some(r => r.key === epochKey) ? JSON.parse(values.find(r => r.key === epochKey)!.value) : null);
    const cache = parseExecutionCache(values.some(r => r.key === cacheKey) ? JSON.parse(values.find(r => r.key === cacheKey)!.value) : null, scope);
    const office = scope.workshopId ?? null;
    const operations = await db.getAllAsync<OutboxRow>(EXECUTION_OPERATIONS_SQL,
      EXECUTION_RPC, scope.operatorId, office, office, EXECUTION_RPC, scope.operatorId, office, office);
    const rows = await db.getAllAsync<{ key: string; value: string }>(EXECUTION_CONTEXT_SQL, JSON.stringify(executionContextKeys(scope, cache, operations)));
    return { cache, epoch, view: executionLocalView(cache, epoch, operations, executionContexts(rows, scope, epoch)) };
  }
  async executionSnapshot(allocationId: string, refresh = true): Promise<ExecutionLocalView> {
    const operator = this.snapshot.operator, owner = this.snapshot.sessionUserId, token = this.operatorToken;
    if (!operator || !owner || !token) throw new Error('Identifique o operador para consultar seus apontamentos.');
    const office = scopedExecution ? await this.operatorWorkshop() : null;
    const actorId = operator.operador_id, scope = { owner, operatorId: actorId, allocationId, workshopId: office?.workshop };
    const current = () => this.snapshot.sessionUserId === owner && this.snapshot.operator?.operador_id === actorId && this.operatorToken === token;
    const guard = () => {
      if (!current()) throw new Error('O operador mudou durante a consulta. Seus registros foram preservados.');
      office?.assertCurrent();
    };
    const read = () => this.database.write(async db => { guard(); const state = await this.executionState(db, scope); guard(); return state.view; });
    if (!refresh || !this.snapshot.online) return read();
    return refreshExecutionRead(read, async () => {
      guard();
      try {
        if (office) {
          const { data, error } = await this.supabase().auth.getSession();
          guard();
          if (error || !data.session || data.session.user.id !== owner) throw Object.assign(new Error('Renove a sessão original do dispositivo.'), { code: '28000' });
          const result = await readWorkshopExecution({ deviceToken: data.session.access_token, operatorToken: token,
            workshopOrigin: office.workshop, operatorId: actorId, allocation: allocationId });
          guard();
          return result;
        }
        const { data, error } = await this.supabase().rpc('rm_mobile_execution_snapshot_v1', { p_operator_token: token, p_allocation_id: allocationId });
        guard();
        if (error) throw error;
        return parseExecutionSnapshot(data, actorId, allocationId);
      } catch (error) {
        if (executionReadRefused(error)) {
          await this.database.write(async db => { guard(); await invalidateExecutionRead(db, owner, actorId); guard(); });
          this.update({}); // SQLite-only consumers see the persistent read fence.
        }
        throw error;
      }
    }, (ticket: ExecutionEpoch, parsed: ExecutionSnapshot) => this.database.write(async db => {
      guard(); const state = await this.executionState(db, scope); guard();
      const accepted = acceptExecutionRead(state.cache, state.epoch, ticket, parsed, scope);
      if (accepted && accepted !== state.cache) await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        executionCacheKey(owner, actorId, allocationId, scope.workshopId), JSON.stringify(accepted));
      guard();
      const committed = await this.executionState(db, scope); guard();
      return committed.view;
    }));
  }
  async listCellFormPendencies(cellId: string): Promise<CellFormPending[]> {
    const scope = await this.operatorWorkshop();
    if (!canAccessCell(this.actor(), cellId)) return [];
    await this.database.idle();
    scope.assertCurrent();
    const db = this.database.connection();
    const rows = await db.getAllAsync<{ project: string; form: string; protocol: string; status: string; reason: string | null; error: string | null }>(`
      SELECT d.projeto_id project,d.form_id form,d.client_submission_id protocol,
        CASE WHEN review.protocol IS NOT NULL THEN 'review_form' ELSE coalesce(o.status,d.status) END status,
        coalesce(i.reason,CASE WHEN json_valid(m.result_json) THEN json_extract(m.result_json,'$.reason') END,
          CASE WHEN review.protocol IS NOT NULL OR r.conflict=1 THEN 'form_conflict' END) reason,
        o.last_error error
      FROM local_form_drafts d
      LEFT JOIN local_form_draft_state s USING(draft_id)
      LEFT JOIN local_form_draft_remote r USING(draft_id)
      LEFT JOIN local_form_draft_issues i USING(draft_id)
      LEFT JOIN local_rpc_outbox o ON o.id=d.client_submission_id
      LEFT JOIN local_queue_meta m ON m.id=o.id
      LEFT JOIN local_form_draft_outbox_reviews review ON review.protocol=o.id
      WHERE d.operador_id=? AND d.celula_id=? AND (s.workshop_id=? OR s.draft_id IS NULL)
        AND (m.workshop_id IS NULL OR m.workshop_id=? AND m.actor_id=?)
        AND d.status IN ('in_progress','ready_to_sync')
        AND coalesce(o.status,'')<>'completed'
        AND (o.id IS NOT NULL OR EXISTS(SELECT 1 FROM local_answer_payload a WHERE a.draft_id=d.draft_id))
      ORDER BY (i.reason IS NOT NULL OR review.protocol IS NOT NULL OR o.status='failed') DESC,
        coalesce(s.updated_at,d.started_at) DESC,d.draft_id`, scope.actor, cellId, scope.workshop, scope.workshop, scope.actor);
    const snapshots = new Map<string, ProjectSnapshot | null>();
    const items: CellFormPending[] = [];
    for (const row of rows) {
      scope.assertCurrent();
      if (!snapshots.has(row.project)) snapshots.set(row.project,
        (await loadStoredSection(db, scope, cellId, row.project, 'forms'))?.snapshot ?? null);
      const snapshot = snapshots.get(row.project);
      const project = snapshot?.tables.rm_projetos?.find(item => item.id === row.project)
        ?? await this.database.get('rm_projetos', row.project);
      const form = snapshot?.tables.rm_forms?.find(item => item.id === row.form)
        ?? await this.database.get('rm_forms', row.form);
      const allocation = snapshot?.tables.rm_celulas_projeto?.find(item => item.projeto_id === row.project && item.celula_id === cellId);
      items.push({ projectId: row.project, formId: row.form, protocol: row.protocol, status: row.status,
        projectLabel: displayProjectNumber(project?.numero) || project?.nome || project?.descricao_equipamento || row.project,
        formTitle: form?.titulo || row.form, lastError: row.error ?? undefined,
        issue: allocation?.status === 'finalizado' ? 'cell_work_locked' : inspectionIssue(row.reason) });
    }
    scope.assertCurrent();
    return items;
  }

  private async pendingQueue(includeClosedForms = false): Promise<OutboxRow[]> {
    return this.database.connection().getAllAsync<OutboxRow>(`SELECT o.*,m.next_retry_at,m.actor_id,m.token_key,m.draft_id,m.result_json,m.workshop_id
      FROM local_rpc_outbox o JOIN local_queue_meta m USING(id) WHERE status<>'completed'
      AND (? OR coalesce(json_extract(m.result_json,'$.reason'),'') not in ('form_already_submitted','stage_movement_changed'))
      AND NOT EXISTS(SELECT 1 FROM local_form_draft_outbox_reviews r WHERE r.protocol=o.id)
      ORDER BY o.created_at,o.rowid`, includeClosedForms ? 1 : 0);
  }
  async listQueue(): Promise<OutboxRow[]> {
    if (!scopedCatalog) return this.pendingQueue(true);
    const scope = await this.operatorWorkshop().catch(() => null);
    if (!scope) return [];
    const rows = await this.pendingQueue(true);
    scope.assertCurrent();
    return rows.filter(row => queueMatchesWorkshop(row, scope));
  }
  async operation(id: string): Promise<(OutboxRow & { result?: unknown }) | null> {
    return (await this.operations([id]))[0] ?? null;
  }
  async operations(ids: readonly string[]): Promise<(OutboxRow & { result?: unknown })[]> {
    const scope = scopedCatalog ? await this.operatorWorkshop().catch(() => null) : null;
    if (scopedCatalog && !scope) return [];
    const rows = await this.database.connection().getAllAsync<OutboxRow & { form_review: number }>(`SELECT o.*,m.next_retry_at,m.actor_id,m.token_key,m.draft_id,m.result_json,m.workshop_id,
      EXISTS(SELECT 1 FROM local_form_draft_outbox_reviews r WHERE r.protocol=o.id) AS form_review
      FROM local_rpc_outbox o JOIN local_queue_meta m USING(id) WHERE o.id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids));
    scope?.assertCurrent();
    return rows.filter(row => !scope || queueMatchesWorkshop(row, scope)).map(row => ({ ...row, status: row.form_review === 1 ? 'review_form' as const : row.status, result: row.result_json ? JSON.parse(row.result_json) : undefined }));
  }
  async commentReceipts(allocationId: string): Promise<OutboxRow[]> {
    const owner = this.snapshot.sessionUserId, actor = this.snapshot.operator?.operador_id;
    if (!owner || !actor) return [];
    const scope = scopedCatalog ? await this.operatorWorkshop() : null;
    const rows = await this.database.connection().getAllAsync<OutboxRow>(`SELECT o.*,m.next_retry_at,m.actor_id,m.token_key,m.draft_id,m.result_json,m.workshop_id
      FROM local_rpc_outbox o JOIN local_queue_meta m USING(id)
      WHERE o.rpc_name='rm_add_cell_comment_v1' AND o.status='completed' AND m.actor_id=?
        AND CASE WHEN json_valid(o.params_json) THEN json_extract(o.params_json,'$.p_celula_projeto_id') END=?
      ORDER BY o.created_at DESC,o.rowid DESC`, actor, allocationId);
    scope?.assertCurrent();
    if (this.snapshot.sessionUserId !== owner || this.snapshot.operator?.operador_id !== actor) return [];
    return scope ? rows.filter(row => queueMatchesWorkshop(row, scope)) : rows;
  }
  async receivingOpeningInfo(id: string): Promise<ReceivingOpeningState | null> {
    const owner = this.snapshot.sessionUserId, actor = this.snapshot.operator?.operador_id;
    if (!owner || !actor) return null;
    const row = await this.operation(id);
    if (!row || row.rpc_name !== 'rm_submit_recebimento_v1' || row.actor_id !== actor) return null;
    const raw = await this.database.local(receivingOpeningKey(owner, actor, id));
    if (this.snapshot.sessionUserId !== owner || this.snapshot.operator?.operador_id !== actor) return null;
    return parseReceivingOpeningState(raw, owner, actor, id);
  }
  private async prioritizeReceivingOpenings(force = false): Promise<void> {
    const owner = this.snapshot.sessionUserId;
    if (!owner || !this.snapshot.ready || !this.snapshot.online || !this.client) return;
    return this.receivingOpenings.run(owner, force);
  }
  addMedia(uri: string, bucket: Bucket): Promise<string> {
    const work = this.persistMedia(uri,bucket);
    this.mediaWork.add(work);
    void work.finally(() => this.mediaWork.delete(work)).catch(() => undefined);
    return work;
  }
  addDocument(uri: string, name: string, mimeType?: string): Promise<string> {
    const work = this.persistDocument(uri, name, mimeType);
    this.mediaWork.add(work);
    void work.finally(() => this.mediaWork.delete(work)).catch(() => undefined);
    return work;
  }
  private async persistDocument(uri: string, name: string, mimeType?: string): Promise<string> {
    this.actor();
    if (!this.snapshot.sessionUserId) throw new Error('Entre com a conta do dispositivo.');
    const type = documentType(name, mimeType), id = Crypto.randomUUID();
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || !info.size) throw new Error('O arquivo está vazio ou indisponível.');
    if (info.size > MAX_DOCUMENT_BYTES) throw new Error('O arquivo deve ter até 20 MB.');
    const destination = `${mediaDirectory}${id}.${type.extension}`;
    await FileSystem.copyAsync({ from: uri, to: destination });
    await this.database.write(async db => {
      await db.runAsync('INSERT INTO local_media_upload_queue(id,bucket,local_uri,remote_path,created_at,mime_type,file_name) VALUES (?,?,?,?,?,?,?)', id, 'rm-documentos', destination, `${this.snapshot.sessionUserId}/${id}.${type.extension}`, timestamp(), type.mimeType, name);
      await db.runAsync('INSERT INTO local_queue_meta(id) VALUES (?)', id);
    });
    await this.database.saveLocal(`document:${destination}`, { name, mimeType: type.mimeType });
    await this.refreshCounts();
    this.scheduleOutbound();
    return destination;
  }
  async documentInfo(uri: string): Promise<{name: string; mimeType?: string}> {
    return await this.database.local<{name: string; mimeType?: string}>(`document:${uri}`) ?? { name: documentFileName(uri) };
  }
  private async resolveDocumentUrl(uri: string): Promise<string> {
    const path = privateDocumentPath(uri, url);
    if (!path) return uri;
    const { data, error } = await this.supabase().storage.from('rm-documentos').createSignedUrl(path, 300);
    if (error || !data?.signedUrl) throw error ?? new Error('Não foi possível acessar o documento.');
    return data.signedUrl;
  }
  async getDocumentFile(uri: string): Promise<string> {
    const cached = await this.cachedMediaFile(uri);
    if (cached) return cached;
    if (!this.snapshot.online) throw new Error('Este documento ainda não foi baixado. Conecte uma vez para disponibilizá-lo offline.');
    if (!/^https:\/\//.test(uri)) throw new Error('Endereço de documento inválido.');
    if (scopedMedia) return this.downloadAuthorizedMedia(uri, true);
    const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, uri);
    const suffix = documentFileName(uri).match(/\.(pdf|png|jpe?g|docx?|xlsx?|txt|xml)$/i)?.[1] ?? 'pdf';
    const target = `${mediaDirectory}document-${hash}.${suffix}`;
    const result = await FileSystem.downloadAsync(await this.resolveDocumentUrl(uri), target);
    if (result.status < 200 || result.status >= 300) throw new Error('Não foi possível baixar o documento. Tente novamente com conexão.');
    await this.database.saveLocal(`media:${uri}`, target);
    const mimeType = result.headers?.['Content-Type'] ?? result.headers?.['content-type'];
    await this.database.saveLocal(`document:${target}`, { name: documentFileName(uri), mimeType: mimeType?.split(';')[0] });
    this.update({});
    return target;
  }
  private async persistMedia(uri: string, bucket: Bucket): Promise<string> {
    this.actor();
    if (!this.snapshot.sessionUserId) throw new Error('A sessão do dispositivo é obrigatória.');
    const id = Crypto.randomUUID(), signature = bucket === 'rm-assinaturas';
    const destination = `${mediaDirectory}${id}.${signature ? 'png' : 'jpg'}`;
    let input = uri;
    if (/^data:image\/png;base64,/.test(uri)) {
      await FileSystem.writeAsStringAsync(destination, uri.split(',')[1], { encoding: FileSystem.EncodingType.Base64 });
      input = destination;
    } else if (signature) await FileSystem.copyAsync({ from: input, to: destination });
    if (!signature) {
      const size = await new Promise<{width: number; height: number}>((resolve, reject) => Image.getSize(input, (width, height) => resolve({ width, height }), reject));
      const actions = Math.max(size.width, size.height) > 1800
        ? [{ resize: size.width >= size.height ? { width: 1800 } : { height: 1800 } }] : [];
      const image = await ImageManipulator.manipulateAsync(input, actions, { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG });
      await FileSystem.copyAsync({ from: image.uri, to: destination });
    }
    const info = await FileSystem.getInfoAsync(destination);
    if (!info.exists || !info.size) throw new Error('Não foi possível salvar a mídia no dispositivo.');
    if (info.size > (signature ? 5 : 15) * 1024 * 1024) throw new Error('A mídia excede o limite de tamanho.');
    await this.database.write(async db => {
      await db.runAsync('INSERT INTO local_media_upload_queue(id,bucket,local_uri,remote_path,created_at) VALUES (?,?,?,?,?)', id, bucket, destination, `${this.snapshot.sessionUserId}/${id}.${signature ? 'png' : 'jpg'}`, timestamp());
      await db.runAsync('INSERT INTO local_queue_meta(id) VALUES (?)', id);
    });
    await this.refreshCounts();
    this.scheduleOutbound();
    return destination;
  }
  private async operatorWorkshop() {
    const owner = this.snapshot.sessionUserId, actor = this.snapshot.operator?.operador_id, token = this.operatorToken;
    if (!owner || !actor || !token || this.identityBusy) throw new Error('Identifique o operador para confirmar a oficina.');
    const [workshop, confirmed, suspended] = await Promise.all([
      secureStorage.getItem(`rm.workshop.device.${owner}`),
      secureStorage.getItem(`rm.workshop.operator.${owner}.${actor}`),
      secureStorage.getItem(`rm.workshop.suspended.${owner}`),
    ]);
    const assertCurrent = () => {
      if (!workshop || this.identityBusy || this.snapshot.sessionUserId !== owner
        || this.snapshot.operator?.operador_id !== actor || this.operatorToken !== token) throw new Error('O vínculo do operador com a oficina mudou.');
    };
    if (!workshop || workshop !== confirmed || workshop !== this.localWorkshop || suspended) {
      throw new Error('Confirme a oficina deste dispositivo e operador.');
    }
    assertCurrent();
    return { owner, actor, token, workshop, assertCurrent };
  }
  private async locateMedia(key: string) {
    const local = await this.database.local<string>(key);
    return local && (await FileSystem.getInfoAsync(local)).exists ? local : null;
  }
  async cachedMediaFile(uri: string): Promise<string | null> {
    if (!uri) return null;
    if (isLocalUri(uri)) return uri;
    if (!scopedMedia) return this.locateMedia(`media:${uri}`);
    const scope = await this.operatorWorkshop();
    const local = await this.locateMedia(workshopMediaCacheKey(scope.workshop, scope.actor, uri));
    scope.assertCurrent();
    return local;
  }
  private async mediaLinks(scope: Awaited<ReturnType<MobileService['operatorWorkshop']>>, urls: string[]) {
    const { data, error } = await this.supabase().auth.getSession();
    scope.assertCurrent();
    if (error || !data.session || data.session.user.id !== scope.owner) throw new Error('Renove a sessão para abrir o arquivo.');
    const links = await readWorkshopMedia({ deviceToken: data.session.access_token, operatorToken: scope.token, workshopId: scope.workshop }, urls, url);
    scope.assertCurrent();
    return links;
  }
  private async saveAuthorizedMedia(scope: Awaited<ReturnType<MobileService['operatorWorkshop']>>, reference: string, source: string, document = false) {
    const key = workshopMediaCacheKey(scope.workshop, scope.actor, reference);
    const existing = this.scopedDownloads.get(key);
    if (existing) return existing;
    const download = (async () => {
      const cached = await this.locateMedia(key) ?? await this.locateMedia(`media:${reference}`);
      scope.assertCurrent();
      if (cached) {
        await this.database.saveLocal(key, cached);
        scope.assertCurrent();
        return cached;
      }
      const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);
      const extension = document ? '.' + (documentFileName(reference).match(/\.(pdf|png|jpe?g|docx?|xlsx?|txt|xml)$/i)?.[1] ?? 'pdf') : '';
      const target = `${mediaDirectory}workshop-${hash}${extension}`;
      const result = await FileSystem.downloadAsync(source, target);
      if (result.status < 200 || result.status >= 300) {
        await FileSystem.deleteAsync(target, { idempotent: true });
        throw new Error('Não foi possível baixar o arquivo da oficina.');
      }
      scope.assertCurrent();
      if (document) {
        const mimeType = result.headers?.['Content-Type'] ?? result.headers?.['content-type'];
        await this.database.saveLocal(`document:${target}`, { name: documentFileName(reference), mimeType: mimeType?.split(';')[0] });
      }
      await this.database.saveLocal(key, target);
      scope.assertCurrent();
      return target;
    })().finally(() => this.scopedDownloads.delete(key));
    this.scopedDownloads.set(key, download);
    return download;
  }
  private async downloadAuthorizedMedia(reference: string, document = false) {
    const scope = await this.operatorWorkshop();
    const link = (await this.mediaLinks(scope, [reference])).get(reference);
    if (!link) throw new Error('Arquivo indisponível para este operador na oficina.');
    return this.saveAuthorizedMedia(scope, reference, link, document);
  }
  async getMediaUrl(uri: string): Promise<string> {
    const cached = await this.cachedMediaFile(uri);
    if (cached || !scopedMedia) return cached ?? uri;
    return uri && this.snapshot.online ? this.downloadAuthorizedMedia(uri) : '';
  }
  async getMediaThumbnail(reference: string): Promise<string> {
    if (!reference || !FileSystem.cacheDirectory) return '';
    const scope = await this.projectScope();
    const key = workshopMediaThumbnailCacheKey(scope.workshop, scope.actor, reference);
    const active = this.scopedDownloads.get(key);
    if (active) return active;
    const work = (async () => {
      const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, key);
      const target = `${FileSystem.cacheDirectory}em-project-thumbnail-${hash}.jpg`;
      const cached = await FileSystem.getInfoAsync(target);
      scope.assertCurrent();
      if (cached.exists && cached.size > 0) return target;
      if (!this.snapshot.online) return '';
      await this.outbox.waitUntilIdle();
      const session = await this.projectNetworkScope(scope);
      const original = (await readWorkshopMediaThumbnails(session, [reference], url)).get(reference);
      if (!original) return '';
      scope.assertCurrent();
      const partial = `${target}.part`;
      try {
        const result = await FileSystem.downloadAsync(original, partial);
        if (result.status < 200 || result.status >= 300) return '';
        scope.assertCurrent();
        await FileSystem.moveAsync({ from: partial, to: target });
        return target;
      } finally { await FileSystem.deleteAsync(partial, { idempotent: true }).catch(() => undefined); }
    })().finally(() => this.scopedDownloads.delete(key));
    this.scopedDownloads.set(key, work);
    return work;
  }
  async sync(force = false): Promise<void> {
    if (force) return this.retryOutbound();
    await Promise.all([this.requestOutbound(), this.refreshCatalog()]);
  }
  retryOutbound(): Promise<void> { return this.requestOutbound(true); }
  private async requestOutbound(force = false): Promise<void> {
    if (!this.snapshot.ready || !this.snapshot.online || !this.client || !this.snapshot.sessionUserId) return;
    // Openings can reach the portal while an earlier submission is uploading.
    void this.prioritizeReceivingOpenings(force).catch(() => undefined);
    const work = this.outbox.run(force);
    if (scopedDraftMedia) void this.draftUploads.run(force).catch(() => undefined);
    if (scopedInspectionDrafts) void this.flushInspections(force).catch(() => undefined);
    return work;
  }
  private async refreshCatalog(): Promise<void> {
    if (!this.snapshot.ready || !this.snapshot.online || !this.client || !this.snapshot.sessionUserId) return;
    this.syncPromise ??= this.outbox.waitUntilIdle().then(() => {
      if (this.snapshot.online) return this.runSync();
    }).finally(() => { this.syncPromise = undefined; });
    return this.syncPromise;
  }
  private async syncSession(owner: string | null) {
    const [{ data, error }, originalOwner] = await Promise.all([
      this.supabase().auth.getSession(), secureStorage.getItem('rm.device.owner'),
    ]);
    if (error || !data.session) throw new Error('Renove o login do dispositivo para sincronizar. Os dados continuam salvos.');
    if (!owner || data.session.user.id !== owner || owner !== originalOwner || owner !== this.snapshot.sessionUserId) {
      throw new Error('A sessão pertence a outra conta.');
    }
    return data.session;
  }
  private async runOutbox(force: boolean) {
    const owner = this.snapshot.sessionUserId;
    if (!owner || !this.snapshot.ready || !this.snapshot.online || !this.client || (scopedOperatorCells && (!this.operatorToken || this.identityBusy))) return;
    try {
      const scope = scopedCatalog ? await this.operatorWorkshop() : null;
      const queued = await this.pendingQueue();
      scope?.assertCurrent();
      const rows = scope ? queued.filter(row => queueMatchesWorkshop(row, scope)) : queued;
      if (scopedDraftMedia && !rows.length) return;
      const session = await this.syncSession(owner);
      scope?.assertCurrent();
      const batch: OutboxBatch = { owner, scope, rows, session };
      if (scopedUploads) {
        if (!scopedDraftMedia) void this.syncReceivingDraft().catch(() => undefined);
        await this.pushMutations(force, batch);
      } else await uploadThenMutate(() => this.pushLegacyMedia(force, owner), () => {
        void this.syncReceivingDraft().catch(() => undefined);
        return this.pushMutations(force, batch);
      });
    } finally { void this.refreshCounts().catch(() => undefined); }
  }
  private async runSync() {
    if (scopedOperatorCells && (!this.operatorToken || this.identityBusy)) return;
    this.update({ syncing: true, error: null });
    try {
      const session = await this.syncSession(this.snapshot.sessionUserId);
      await this.refreshOperatorPermissions();
      if (scopedOperatorCells && (!this.operatorToken || this.identityBusy)) return;
      let catalogSession: CatalogSession | undefined;
      if (scopedCatalog) {
        const operatorToken = this.operatorToken;
        const workshopId = await secureStorage.getItem(`rm.workshop.device.${session.user.id}`);
        const operatorId = this.snapshot.operator?.operador_id;
        if (!operatorToken || !operatorId || !workshopId || this.operatorToken !== operatorToken) throw new Error('Identifique o operador antes de sincronizar o catálogo.');
        catalogSession = { deviceToken: session.access_token, operatorToken, operatorId, workshopId };
      }
      const scopedProjects = !!catalogSession && this.projectCacheEnabled;
      if (catalogSession && scopedProjects) await this.pullProjectReferences(catalogSession);
      else await this.pull(catalogSession);
      const at = timestamp();
      await this.database.saveLocal('last_sync', at);
      if (nativeProjectCache && !scopedProjects) await this.database.saveLocal(legacyProjectSnapshotKey, at);
      this.update({ lastSync: at });
    } catch (error) {
      this.update({ error: errorText(error) });
      throw error;
    } finally { await this.refreshCounts(); this.update({ syncing: false }); }
  }
  private async scopeOperator(owner: string, operator: Operator, token: string, identifying = false,
    trace?: ReturnType<typeof startPerformanceTrace>) {
    trace?.mark('tablet_session_start');
    const cached = this.identifyDeviceSession;
    let accessToken: string;
    if (identifying && cached?.owner === owner && cached.expiresAt > Date.now() + 30_000) {
      accessToken = cached.accessToken;
    } else {
      const { data, error } = await this.supabase().auth.getSession();
      if (error || !data.session || data.session.user.id !== owner) throw Object.assign(new Error('Renove a sessão do dispositivo.'), { code: '28000' });
      accessToken = data.session.access_token;
    }
    trace?.mark('tablet_session_ready');
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 12_000);
    let scoped: Awaited<ReturnType<typeof readWorkshopOperatorCells>>;
    try { scoped = await readWorkshopOperatorCells(owner, accessToken, operator, token, controller.signal, { androidBuild }); }
    finally { clearTimeout(timeout); trace?.mark('workshop_response'); }
    const pinKey = `rm.workshop.device.${owner}`;
    const suspendedKey = `rm.workshop.suspended.${owner}`;
    const baseKey = `rm.workshop.local-base.${owner}`;
    const pinned = await secureStorage.getItem(pinKey);
    const isCurrent = () => this.snapshot.sessionUserId === owner
      && (identifying ? this.identityBusy : !this.identityBusy && this.operatorToken === token);
    if (!isCurrent()) throw new Error('O operador mudou durante a confirmação da oficina.');

    const openedOffice = this.localWorkshop;
    if (openedOffice && openedOffice !== scoped.workshopId) {
      await secureStorage.setItem(suspendedKey, 'true');
      if (identifying && scopedCatalog && isCurrent()) {
        const base = await secureStorage.getItem(baseKey);
        workshopDatabaseName(scoped.workshopId, base ?? openedOffice);
        if (!base) await secureStorage.setItem(baseKey, openedOffice);
        await this.database.idle();
        if (!isCurrent()) throw new Error('O operador mudou durante a confirmação da oficina.');
        await secureStorage.setItem(pinKey, scoped.workshopId);
        // Never change SQLite while autosaves or acknowledgments can still target the open database.
        throw new WorkshopRestartRequired();
      }
      throw Object.assign(new Error('A oficina deste dispositivo mudou. Identifique-se com conexão para confirmar o novo vínculo.'), { code: '42501' });
    }
    if (pinned !== scoped.workshopId) {
      if (!identifying) throw Object.assign(new Error('Identifique-se para confirmar a oficina atual.'), { code: '42501' });
      await secureStorage.setItem(pinKey, scoped.workshopId);
    }
    this.localWorkshop = scoped.workshopId;
    await secureStorage.removeItem(suspendedKey);
    return scoped;
  }
  private async forgetWorkshopOperator(owner: string, operator: Operator) {
    await secureStorage.removeItem(`rm.workshop.operator.${owner}.${operator.operador_id}`);
    await forgetCachedIdentity(operator.matricula);
  }
  private async refreshOperatorPermissions() {
    const operator = this.snapshot.operator, token = this.operatorToken, owner = this.snapshot.sessionUserId;
    if (!operator || !token || !owner || this.identityBusy) return;
    const { data, error } = await this.supabase().rpc('rm_operator_context_v1', { p_operator_token: token });
    // A response for a previous operator must never replace the current identity.
    if (this.operatorToken !== token || this.snapshot.operator?.operador_id !== operator.operador_id) return;
    if (error) {
      if (['28000', '42501'].includes(error.code)) {
        this.operatorToken = null;
        this.update({ operator: null });
        if (scopedOperatorCells) await this.forgetWorkshopOperator(owner, operator);
        else await forgetCachedIdentity(operator.matricula);
      }
      throw error;
    }
    let refreshed = applyOperatorContext(operator, data as Operator);
    if (scopedOperatorCells) {
      try { refreshed = (await this.scopeOperator(owner, refreshed, token)).operator; }
      catch (failure) {
        if (this.operatorToken === token && this.snapshot.operator?.operador_id === operator.operador_id && operatorWorkshopDenied(failure)) {
          this.operatorToken = null;
          this.update({ operator: null });
          await this.forgetWorkshopOperator(owner, operator);
        }
        throw failure;
      }
      if (this.operatorToken !== token || this.snapshot.operator?.operador_id !== operator.operador_id) return;
    }
    await refreshCachedIdentity(refreshed, token, owner);
    await this.database.write(db => db.runAsync(
      'UPDATE local_operator_session SET perfil=?,perfil_assinante_json=?,celulas_vinculadas_json=? WHERE operador_id=?',
      refreshed.perfil, JSON.stringify(refreshed.perfil_assinante ?? []), JSON.stringify(refreshed.celulas_vinculadas), refreshed.operador_id,
    ));
    if (this.operatorToken === token && this.snapshot.operator?.operador_id === operator.operador_id) this.update({ operator: refreshed });
  }
  private async mediaReadyToSend() {
    const scope = await this.operatorWorkshop().catch(() => null);
    const queue = scope ? (await this.pendingQueue()).filter(row => queueMatchesWorkshop(row, scope)) : [];
    const intents = queuedMediaIntents(queue);
    const actor = scope?.actor;
    const entry = actor ? await this.readReceivingEntry(this.database.connection(), actor) : null;
    scope?.assertCurrent();
    const draft = scopedDraftMedia && entry && !entry.data.submitted ? entry : null;
    const cloudDraft = new Set(draft ? [draft.data.arquivoNotaFiscal, ...draft.data.fotos.map(photo => photo.uri)] : []);
    const waitsForReceiving = queue.some(row => row.rpc_name === 'rm_submit_recebimento_v1' && row.actor_id === actor);
    return { intents, scope, draft, cloudDraft, waitsForReceiving, included: (uri: string) => intents.has(uri) || cloudDraft.has(uri) };
  }
  private async resolveScopedMediaTransfer(row: MediaRow, scope: QueueScope & { token: string; assertCurrent(): void },
    intent?: MediaIntent, draft?: ReceivingDraftEntry | null, inspection?: InspectionAsset): Promise<AuthorizedMediaTransfer> {
    scope.assertCurrent();
    if (intent) {
      const transfer = queuedWorkshopMediaTransfer(intent, scope, row.local_uri, scopedDraftMedia);
      const operatorToken = await secureStorage.getItem(intent.row.token_key);
      scope.assertCurrent();
      if (!operatorToken) throw new Error('Identifique o operador do protocolo original para enviar o arquivo.');
      return { ...transfer, workshopOrigin: scope.workshop, operatorToken };
    }
    if (scopedDraftMedia && !intent && draft) {
      await this.assertReceivingDraftOrigin(scope.actor, draft);
      scope.assertCurrent();
      const kind = row.local_uri === draft.data.arquivoNotaFiscal ? 'document' : 'photo';
      return { ...receivingMediaTransfer(draft.data.id, scope.actor, draft.data.cliente, draft.data.projeto_id, row.local_uri, kind),
        workshopOrigin: scope.workshop, operatorToken: scope.token };
    }
    if (scopedInspectionDrafts && inspection) {
      const { draft: form, kind } = inspection;
      if (form.operador_id !== scope.actor || form.state?.workshop_id !== scope.workshop) throw new Error('A evidência pertence a outro operador ou oficina.');
      return { operation: 'rm_submit_form_inspection_v1', submission: form.client_submission_id, kind, workshopOrigin: scope.workshop,
        operatorToken: scope.token, payload: { p_form_draft_id: form.draft_id, p_operador_id: scope.actor, p_projeto_id: form.projeto_id,
          p_celula_id: form.celula_id, p_form_id: form.form_id,
          p_respostas: [kind === 'photo' ? { fotos_urls: [row.local_uri] } : { assinatura_url: row.local_uri }] } };
    }
    throw new Error('Confirme a oficina e o operador do arquivo. O envio continua salvo no dispositivo.');
  }
  private async uploadScopedMedia(row: MediaRow, transfer: AuthorizedMediaTransfer, scope: { owner: string; assertCurrent(): void }, file: Uint8Array<ArrayBuffer>): Promise<string> {
    const { data, error } = await this.supabase().auth.getSession();
    if (error || data.session?.user.id !== scope.owner) {
      throw new Error('Identifique novamente o operador do protocolo original para enviar o arquivo.');
    }
    const mime = mediaUploadMime(row.bucket, row.mime_type);
    const digest = new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, file));
    const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    const name = row.remote_path.split('/').at(-1) || row.id;
    const attachment = { uri: row.local_uri, name, type: mime } as unknown as Blob;
    scope.assertCurrent();
    return sendWorkshopMediaUpload({ ...transfer, deviceToken: data.session.access_token, asset: row.id,
      reference: row.local_uri, mime, size: file.byteLength, sha256 }, attachment, url);
  }
  private async uploadLegacyMedia(row: MediaRow, file: Uint8Array) {
    const bucket = this.supabase().storage.from(row.bucket);
    const { error } = await bucket.upload(row.remote_path, file, { contentType: row.mime_type || (row.bucket === 'rm-assinaturas' ? 'image/png' : 'image/jpeg'), upsert: true });
    if (error) throw error;
    return row.bucket === 'rm-documentos' ? `${url}/storage/v1/object/authenticated/rm-documentos/${row.remote_path}` : bucket.getPublicUrl(row.remote_path).data.publicUrl;
  }
  private async runDraftUploads(force: boolean) {
    await this.outbox.waitUntilIdle();
    if (!this.snapshot.ready || !this.snapshot.online || !this.client || !this.operatorToken || this.identityBusy) return;
    const { scope, draft, cloudDraft, waitsForReceiving, intents } = await this.mediaReadyToSend();
    if (!scope || !draft || waitsForReceiving) return;
    try {
      if (draft.data.cliente || draft.data.projeto_id) {
        const uris = [...cloudDraft].filter(uri => uri && !intents.has(uri));
        const rows = await this.mediaForUris(uris);
        for (const row of rows) {
          await this.outbox.waitUntilIdle();
          if (row.status !== 'uploaded') await this.uploadQueuedMedia(row.id, force, scope.owner, scope, undefined, draft);
        }
      }
      scope.assertCurrent();
      await this.syncReceivingDraft();
    } finally { await this.refreshCounts(); }
  }
  private mediaForUris(uris: readonly string[]): Promise<MediaRow[]> {
    if (!uris.length) return Promise.resolve([]);
    return this.database.connection().getAllAsync<MediaRow>(`SELECT q.*,m.next_retry_at
      FROM local_media_upload_queue q JOIN local_queue_meta m USING(id)
      WHERE q.local_uri IN (SELECT value FROM json_each(?)) ORDER BY q.created_at,q.rowid`, JSON.stringify(uris));
  }
  private async pushLegacyMedia(force: boolean, owner: string) {
    const rows = await this.database.connection().getAllAsync<{ id: string }>("SELECT id FROM local_media_upload_queue WHERE status<>'uploaded' ORDER BY created_at,rowid");
    for (const { id } of rows) await this.uploadQueuedMedia(id, force, owner);
  }
  private uploadQueuedMedia(id: string, force: boolean, owner: string, scope?: OperatorWorkshop, intent?: MediaIntent, draft?: ReceivingDraftEntry, inspection?: InspectionAsset): Promise<string | undefined> {
    const active = this.mediaTransfers.get(id);
    if (active) return active;
    const work = this.transferQueuedMedia(id, force, owner, scope, intent, draft, inspection).finally(() => this.mediaTransfers.delete(id));
    this.mediaTransfers.set(id, work);
    return work;
  }
  private async transferQueuedMedia(id: string, force: boolean, owner: string, scope?: OperatorWorkshop, intent?: MediaIntent, draft?: ReceivingDraftEntry, inspection?: InspectionAsset) {
    const row = await this.database.connection().getFirstAsync<MediaRow>(`SELECT q.*,m.next_retry_at FROM local_media_upload_queue q
      JOIN local_queue_meta m USING(id) WHERE q.id=?`, id);
    if (!row) return;
    if (!this.snapshot.online || owner !== this.snapshot.sessionUserId) throw new Error('O envio do arquivo permanece salvo até confirmar a conexão e a conta original.');
    scope?.assertCurrent();
    if (row.status === 'uploaded') return row.public_url ?? undefined;
    if (!force && row.next_retry_at > Date.now()) {
      this.outboundRetry.schedule(row.next_retry_at);
      throw new Error('Envio de mídia aguardando nova tentativa automática.');
    }
    await this.database.write(db => db.runAsync("UPDATE local_media_upload_queue SET status='uploading' WHERE id=?", row.id));
    const trace = startPerformanceTrace('media_upload', row.bucket);
    try {
      const bytes = await new File(row.local_uri).bytes();
      trace.mark('file_read');
      const transfer = scope ? await this.resolveScopedMediaTransfer(row, scope, intent, draft, inspection) : undefined;
      trace.mark('scope_ready');
      const remoteUrl = transfer && scope ? await this.uploadScopedMedia(row, transfer, scope, bytes) : await this.uploadLegacyMedia(row, bytes);
      trace.mark('upload_confirmed');
      const keys = [`media:${remoteUrl}`];
      if (transfer?.operation === 'receiving_draft' && typeof transfer.payload.p_operador_id === 'string') {
        keys.push(workshopMediaCacheKey(transfer.workshopOrigin, transfer.payload.p_operador_id, remoteUrl));
      }
      await this.database.write(async db => {
        await db.runAsync("UPDATE local_media_upload_queue SET status='uploaded',public_url=?,last_error=NULL WHERE id=?", remoteUrl, row.id);
        const localUri = JSON.stringify(row.local_uri);
        for (const key of keys) await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, localUri);
      });
      trace.finish('success');
      return remoteUrl;
    } catch (error) {
      trace.finish('error');
      await this.fail('local_media_upload_queue', row.id, row.attempts, error);
      throw error;
    }
  }
  private async pushMutations(force: boolean, batch: OutboxBatch) {
    const { owner, scope, rows } = batch;
    const legacyMedia = scopedUploads ? null : new Map((await this.database.connection().getAllAsync<{local_uri: string; public_url: string}>(
      "SELECT local_uri,public_url FROM local_media_upload_queue WHERE status='uploaded'")).map(file => [file.local_uri, file.public_url]));
    const deferred = new Set<string>();
    for (const row of rows) {
      if (!this.snapshot.online || owner !== this.snapshot.sessionUserId) throw new Error('O envio permanece salvo até confirmar a conexão e a conta original.');
      scope?.assertCurrent();
      const key = scope ? inspectionQueueKey(row) : null;
      const step = nextInspectionQueueStep(deferred, key);
      if (step === 'stop') break;
      if (step === 'skip') continue;
      if (!force && row.next_retry_at > Date.now()) {
        this.outboundRetry.schedule(row.next_retry_at);
        if (row.result_json && JSON.parse(row.result_json)?.reason === 'cell_work_locked') continue;
        if (key) { deferred.add(key); continue; }
        break;
      }
      const queueAge = Math.max(0, Date.now() - Date.parse(row.created_at));
      const trace = startPerformanceTrace('outbound', row.rpc_name);
      let syncing = false;
      try {
        if (row.rpc_name === 'rm_submit_recebimento_v1') await this.prioritizeReceivingOpenings(force).catch(() => undefined);
        const uploaded = scopedUploads && scope
          ? await uploadSubmissionMedia(row, uris => this.mediaForUris(uris), (file, intent) => this.uploadQueuedMedia(file.id, force, owner, scope, intent))
          : legacyMedia;
        if (!uploaded) throw new Error('Confirme a oficina original antes de enviar o protocolo.');
        trace.mark('media_ready');
        scope?.assertCurrent();
        await this.database.write(db => db.runAsync("UPDATE local_rpc_outbox SET status='syncing' WHERE id=?", row.id));
        syncing = true;
        scope?.assertCurrent();
        if (owner === this.snapshot.sessionUserId) this.update({});
        const token = await secureStorage.getItem(row.token_key);
        if (!token) throw new Error('Identifique novamente o operador responsável para autorizar o envio.');
        scope?.assertCurrent();
        const raw = JSON.parse(row.params_json);
        const params = resolveMutationMedia(row.rpc_name, raw, uploaded);
        trace.mark('request_ready');
        const data = scopedReceiving && row.rpc_name === 'rm_submit_recebimento_v1'
          ? await this.completeScopedReceiving(owner, row, params, token)
          : await this.sendMutation(row, params, token, batch);
        trace.mark('response_received');
        if (row.rpc_name === EXECUTION_RPC) {
          const receipt = parseExecutionReceipt(data);
          if (receipt.event_id !== row.id || receipt.session_id !== raw.p_session_id) throw new Error('Não foi possível confirmar o protocolo do apontamento. O envio foi preservado para nova tentativa.');
        }
        if (row.rpc_name === 'rm_submit_form_inspection_v1' && row.draft_id
          && typeof data?.registro_formulario_id !== 'string' && data?.resource_deleted !== true) {
          throw new Error('O banco ainda não confirmou o registro definitivo. O formulário foi preservado para nova tentativa.');
        }
        await this.database.write(async db => {
          if (row.rpc_name === EXECUTION_RPC) await storeExecutionAck(db, owner, row.actor_id, row.id, parseExecutionReceipt(data));
          else {
            await db.runAsync("UPDATE local_rpc_outbox SET status='completed',last_error=NULL WHERE id=?", row.id);
            await db.runAsync('UPDATE local_queue_meta SET result_json=? WHERE id=?', JSON.stringify(data), row.id);
          }
          if (row.draft_id && row.rpc_name === 'rm_submit_form_inspection_v1' && data?.resource_deleted !== true) {
            await removeConfirmedInspectionDraft(db, row.draft_id, row.id, row.actor_id);
          } else if (row.draft_id) await db.runAsync("UPDATE local_form_drafts SET status='synced' WHERE draft_id=?", row.draft_id);
          if (row.rpc_name === 'rm_submit_recebimento_v1') {
            const receiving = await this.readReceivingEntry(db, row.actor_id);
            if (receiving?.data.id === row.id) {
              await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', `recebimento:${row.actor_id}`, JSON.stringify({ ...receiving.data, submitted: true }));
              await db.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', `receiving-sync:${row.actor_id}`, JSON.stringify({ ...receiving.meta, state: 'finalized', pending: undefined, error: undefined, result: data }));
            }
          }
        });
        trace.finish('success', queueAge);
        if (this.projectCacheEnabled) this.projectServerRevision++;
        this.update({});
        await secureStorage.removeItem(row.token_key).catch(() => undefined);
        if (row.rpc_name === 'rm_add_cell_comment_v1') void this.refreshComments().catch(() => undefined);
        else this.scheduleCatalog();
      } catch (error) {
        trace.finish('error', queueAge);
        const rejection = error as { code?: string; details?: string };
        const deferKey = this.snapshot.online && owner === this.snapshot.sessionUserId && rejection?.code !== '28000' ? key : null;
        if (!syncing) {
          if (!deferKey) throw error;
          scope?.assertCurrent();
          await this.fail('local_rpc_outbox', row.id, row.attempts, error);
          deferred.add(deferKey);
          continue;
        }
        if (row.rpc_name === 'rm_transition_stage_approval_v1' && rejection?.code === 'PT412') {
          await this.database.write(async db => {
            await db.runAsync("UPDATE local_rpc_outbox SET status='failed',last_error=? WHERE id=?", errorText(error), row.id);
            await db.runAsync('UPDATE local_queue_meta SET result_json=? WHERE id=?',
              JSON.stringify({ reason: 'stage_movement_changed' }), row.id);
          });
          if (this.projectCacheEnabled) this.projectServerRevision++;
          this.update({});
          this.scheduleCatalog();
          continue;
        }
        if (row.rpc_name === 'rm_submit_form_inspection_v1' && rejection?.code === 'PT409' && rejection.details === 'form_already_submitted') {
          await this.database.write(async db => {
            await db.runAsync("UPDATE local_rpc_outbox SET status='failed',last_error=? WHERE id=?",
              'Este formulário já foi respondido. As respostas deste envio foram preservadas no dispositivo.', row.id);
            await db.runAsync('UPDATE local_queue_meta SET result_json=? WHERE id=?',
              JSON.stringify({ reason: 'form_already_submitted' }), row.id);
          });
          if (this.projectCacheEnabled) this.projectServerRevision++;
          this.update({});
          this.scheduleCatalog();
          continue;
        }
        if (rejection?.code === 'PT409' && rejection.details === 'cell_work_locked') {
          await this.fail('local_rpc_outbox', row.id, row.attempts, error);
          await this.database.write(db => db.runAsync('UPDATE local_queue_meta SET result_json=? WHERE id=?',
            JSON.stringify({ reason: 'cell_work_locked' }), row.id));
          if (this.projectCacheEnabled) this.projectServerRevision++;
          this.scheduleCatalog();
          continue;
        }
        const code = rejection?.code;
        if (scope && row.draft_id && row.rpc_name === 'rm_submit_form_inspection_v1'
          && ['PT409', '22023', 'PT422'].includes(code ?? '') && JSON.parse(row.params_json).p_form_draft_id) {
          const reason = inspectionIssue(rejection.details) ?? (code === 'PT409' ? 'form_conflict' : 'form_validation');
          await this.database.write(async db => {
            scope.assertCurrent();
            await db.runAsync("UPDATE local_rpc_outbox SET status='failed',last_error=? WHERE id=?", inspectionIssues[reason] + '. As respostas foram preservadas.', row.id);
            await db.runAsync('INSERT INTO local_form_draft_outbox_reviews(protocol,reason,recorded_at) VALUES (?,?,?)', row.id, reason, timestamp());
            await this.saveInspectionIssue(db, row.draft_id!, reason);
            await db.runAsync("UPDATE local_form_drafts SET status='in_progress' WHERE draft_id=? AND client_submission_id=? AND operador_id=?",
              row.draft_id!, row.id, row.actor_id);
            if (code === 'PT409') await db.runAsync('UPDATE local_form_draft_remote SET conflict=1 WHERE draft_id=?', row.draft_id!);
          });
          this.update({});
          continue;
        }
        if (row.rpc_name === EXECUTION_RPC) {
          const nextRetryAt = Date.now() + outboundFailureDelay(row.attempts + 1, error);
          const fenced = await this.database.write(db => storeExecutionFailure(db, { owner, actor: row.actor_id, eventId: row.id, error, message: errorText(error), nextRetryAt }));
          this.outboundRetry.schedule(nextRetryAt);
          if (fenced) this.update({});
        } else await this.fail('local_rpc_outbox', row.id, row.attempts, error);
        if (deferKey) {
          scope?.assertCurrent();
          deferred.add(deferKey);
          continue;
        }
        throw error;
      }
    }
  }

  private async sendMutation(row: OutboxRow, params: Record<string, unknown>, token: string, { owner, scope, session }: OutboxBatch) {
    if (scopedMutations && row.rpc_name !== 'rm_submit_recebimento_v1') {
      const deviceSession = (session.expires_at ?? 0) > Date.now() / 1_000 + 60 ? session : await this.syncSession(owner);
      scope?.assertCurrent();
      return sendWorkshopMutation({ deviceToken: deviceSession.access_token, operatorToken: token,
        submission: row.id, operation: row.rpc_name, payload: params, workshopOrigin: row.workshop_id ?? undefined });
    }
    const { data, error } = await this.supabase().rpc('rm_mobile_mutate_v1', {
      p_client_submission_id: row.id, p_rpc_name: row.rpc_name, p_params: params, p_operator_token: token,
    });
    if (error) throw error;
    return data;
  }

  private async completeScopedReceiving(owner: string, row: OutboxRow, payload: Record<string, unknown>, operatorToken: string) {
    const { data, error } = await this.supabase().auth.getSession();
    if (error || data.session?.user.id !== owner || this.snapshot.sessionUserId !== owner) {
      throw new Error('Renove a sessão do dispositivo original. O recebimento permanece salvo.');
    }
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await sendScopedReceiving({ deviceToken: data.session.access_token, operatorToken, submission: row.id, phase: 'complete',
        payload, workshopOrigin: row.workshop_id ?? undefined }, controller.signal);
      if (this.snapshot.sessionUserId !== owner) throw new Error('A conta mudou durante o recebimento. O protocolo original permanece salvo.');
      return response;
    } finally { clearTimeout(timeout); }
  }

  private async fail(table: 'local_rpc_outbox' | 'local_media_upload_queue', id: string, attempts: number, error: unknown) {
    const nextRetryAt = Date.now() + outboundFailureDelay(attempts + 1, error);
    await this.database.write(async db => {
      await db.runAsync(`UPDATE ${table} SET status='failed',attempts=attempts+1,last_error=? WHERE id=?`, errorText(error), id);
      await db.runAsync('UPDATE local_queue_meta SET next_retry_at=? WHERE id=?', nextRetryAt, id);
    });
    this.outboundRetry.schedule(nextRetryAt);
  }
  private async pull(scope?: CatalogSession) {
    try {
    if (scope) await pullWorkshopCatalogTables(async table => {
      await this.outbox.waitUntilIdle();
      if (!this.snapshot.online || this.operatorToken !== scope.operatorToken) throw new Error('A conexão ou o operador mudou durante a atualização.');
      await (table === 'rm_comentarios' ? this.pullComments(scope) : this.pullWorkshopCatalog(table, scope));
    }, () => {
      this.catalogRevision++;
      this.update({});
    });
    else for (const table of TABLES) {
      const cursor = await this.database.local<string>(`cursor:${table}`);
      let after: {at: string; id: string} | null = cursor ? { at: new Date(Date.parse(cursor) - 1000).toISOString(), id: '00000000-0000-0000-0000-000000000000' } : null;
      let latest = cursor;
      for (;;) {
        await this.outbox.waitUntilIdle();
        let query = this.supabase().from(table).select('*').order('updated_at').order('id').limit(250);
        if (after) query = query.or(`updated_at.gt.${after.at},and(updated_at.eq.${after.at},id.gt.${after.id})`);
        const { data, error } = await query;
        if (error) throw error;
        const rows = (data ?? []) as Row[];
        if (!rows.length) break;
        await this.database.cache(table, rows);
        for (const record of rows) await this.cacheRecordMedia(table, record);
        const last = rows[rows.length - 1];
        after = { at: last.updated_at, id: last.id }; latest = last.updated_at;
        if (rows.length < 250) break;
      }
      if (latest) await this.database.saveLocal(`cursor:${table}`, latest);
      const reconciled = await this.database.local<number>(`reconciled:${table}`) ?? 0;
      if (table === 'rm_projetos' || Date.now() - reconciled > 15 * 60_000) await this.reconcile(table);
    }
    await this.downloadPendingMedia();
    } finally {
      // A partially successful pull also exposes its durable rows after a later failure.
      this.catalogRevision++;
      this.update({});
    }
  }
  private async pullProjectReferences(scope: CatalogSession) {
    try {
      for (const table of referenceTables) {
        await this.outbox.waitUntilIdle();
        if (!this.snapshot.online || this.operatorToken !== scope.operatorToken || !this.projectCacheEnabled) return;
        await this.pullWorkshopCatalog(table, scope);
      }
    } finally { this.catalogRevision++; this.update({}); }
  }
  private async pullWorkshopCatalog(table: CatalogTable, scope: CatalogSession) {
    const personal = operatorScopedCatalogTable(table);
    const partition = personal ? `${scope.workshopId}:${scope.operatorId}` : scope.workshopId;
    const cursorKey = `workshop-cursor:${partition}:${table}`;
    const reconcileKey = `workshop-reconciled:${partition}:${table}`;
    const manifestKey = personal ? operatorCatalogKey(scope.workshopId, scope.operatorId, table) : null;
    const manifest = manifestKey ? await this.database.local<string[]>(manifestKey) : null;
    const knownIds = Array.isArray(manifest) ? new Set(manifest) : null;
    const incomingIds = new Set<string>();
    const cursor = await this.database.local<CatalogCursor>(cursorKey);
    let after = cursor ? { at: new Date(Date.parse(cursor.at) - 1000).toISOString(), id: '00000000-0000-0000-0000-000000000000' } : null;
    let latest = cursor;
    const verifyOperator = () => {
      if (this.operatorToken !== scope.operatorToken) throw new Error('O operador mudou durante a sincronização do catálogo.');
    };
    for (;;) {
      await this.outbox.waitUntilIdle();
      verifyOperator();
      const { rows, complete } = await readWorkshopCatalogPage(scope, table, after, false);
      verifyOperator();
      if (rows.length) {
        await this.database.cache(table, rows);
        if (personal) for (const row of rows) incomingIds.add(row.id);
        for (const row of rows) await this.cacheRecordMedia(table, row, scope);
        const last = rows[rows.length - 1];
        if (last.id === after?.id && last.updated_at === after.at) throw new Error('O catálogo devolveu a mesma posição de sincronização.');
        after = { at: last.updated_at, id: last.id };
        latest = after;
      }
      if (complete) break;
    }
    verifyOperator();
    if (latest) await this.database.saveLocal(cursorKey, latest);
    const lastReconciled = await this.database.local<number>(reconcileKey) ?? 0;
    if (!needsWorkshopCatalogReconciliation(table, lastReconciled, Date.now(), knownIds, incomingIds)) return;

    const ids = new Set<string>();
    after = null;
    for (;;) {
      await this.outbox.waitUntilIdle();
      verifyOperator();
      const { rows, complete } = await readWorkshopCatalogPage(scope, table, after, true);
      verifyOperator();
      for (const row of rows) {
        if (ids.has(row.id)) throw new Error('O catálogo devolveu um identificador repetido.');
        ids.add(row.id);
      }
      if (complete) break;
      const last = rows[rows.length - 1];
      after = { at: last.updated_at, id: last.id };
    }
    if (manifestKey) await this.database.saveLocal(manifestKey, [...ids]);
    else await this.database.removeMissing(table, ids);
    await this.database.saveLocal(reconcileKey, Date.now());
  }
  private async reconcile(table: CatalogTable) {
    // Lightweight ID manifests remove hard-deleted records without deleting any drafts/outbox.
    const ids = new Set<string>(); let after = '';
    for (;;) {
      let query = this.supabase().from(table).select('id').order('id').limit(1000);
      if (after) query = query.gt('id', after);
      const { data, error } = await query;
      if (error) throw error;
      for (const row of data ?? []) ids.add(row.id);
      if (!data?.length || data.length < 1000) break;
      after = data[data.length - 1].id;
    }
    await this.database.removeMissing(table, ids);
    await this.database.saveLocal(`reconciled:${table}`, Date.now());
  }
  private async cacheRecordMedia(table: CatalogTable, record: Row, scope?: CatalogSession) {
    const urls: string[] = table === 'rm_fotos' ? [record.foto_url] : table === 'rm_respostas' ? [...(record.fotos_urls ?? []), record.assinatura_url] : [];
    // Documents are downloaded on demand; their metadata stays available offline.
    for (const uri of urls.filter(u => typeof u === 'string' && /^https:\/\//.test(u))) {
      const key = scopedMedia && scope ? workshopMediaCacheKey(scope.workshopId, scope.operatorId, uri) : `media:${uri}`;
      if (await this.database.local(key)) continue;
      const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, uri);
      const target = `${mediaDirectory}cache-${hash}`;
      await this.database.write(db => db.runAsync('INSERT OR IGNORE INTO local_media_download_queue(url,local_uri) VALUES (?,?)', uri, target));
    }
  }
  private async downloadPendingMedia() {
    const pending = await this.database.connection().getAllAsync<{url: string; local_uri: string}>(
      `SELECT * FROM local_media_download_queue LIMIT ${scopedMedia ? 25 : 50}`);
    const scope = scopedMedia && pending.length ? await this.operatorWorkshop() : null;
    let links: Promise<Map<string, string>> | undefined;
    const pause = await prefetchWithSpaceReserve(pending, () => FileSystem.getFreeDiskStorageAsync(), async item => {
      await this.outbox.waitUntilIdle();
      if (!this.snapshot.online) return;
      try {
        if (scope) {
          links ??= this.mediaLinks(scope, pending.map(media => media.url));
          const resolved = await links;
          scope.assertCurrent();
          const source = resolved.get(item.url);
          if (source) await this.saveAuthorizedMedia(scope, item.url, source);
        } else {
          const result = await FileSystem.downloadAsync(item.url, item.local_uri);
          if (result.status < 200 || result.status >= 300) return;
          await this.database.saveLocal(`media:${item.url}`, item.local_uri);
        }
        await this.database.write(db => db.runAsync('DELETE FROM local_media_download_queue WHERE url=?', item.url));
      } catch { /* Durable download queue retries on the next synchronization. */ }
    });
    const mediaCacheNotice = pause === 'low_space'
      ? 'Pouco espaço no dispositivo: o download automático de fotos foi pausado para preservar espaço para novas atividades. Os arquivos existentes e os envios pendentes foram mantidos.'
      : pause === 'space_unavailable'
        ? 'Não foi possível verificar o espaço do dispositivo. O download automático de fotos foi pausado; os arquivos existentes e os envios pendentes foram mantidos.'
        : null;
    if (mediaCacheNotice !== this.snapshot.mediaCacheNotice) this.update({ mediaCacheNotice });
  }
  private refreshCounts(_restoring = false): Promise<void> {
    const owner = this.snapshot.sessionUserId, actor = this.snapshot.operator?.operador_id, token = this.operatorToken;
    const workshop = scopedCatalog ? this.localWorkshop : null;
    const offlineObservedAt = this.snapshot.connectionKnown && !this.snapshot.online ? Date.now() : null;
    const current = () => owner === this.snapshot.sessionUserId && actor === this.snapshot.operator?.operador_id
      && token === this.operatorToken && (!scopedCatalog || workshop === this.localWorkshop);
    const refresh = this.countRefresh.catch(() => undefined).then(async () => {
      if (!current()) return;
      const scope = scopedCatalog ? await this.operatorWorkshop().catch(() => null) : null;
      if (!current()) return;
      if (!owner || !actor || (scopedCatalog && (!scope || scope.workshop !== workshop))) {
        this.update({ pendingMedia: 0, pendingMutations: 0, syncRecovery: false });
        return;
      }
      const db = this.database.connection();
      const key = syncRecoveryKey(owner, actor, workshop);
      const marker = await db.getFirstAsync<{ value: string }>('SELECT value FROM local_meta WHERE key=?', key);
      const queued = (await this.pendingQueue()).filter(row => scope ? queueMatchesWorkshop(row, scope) : row.actor_id === actor);
      const pendingMutations = queued.length;
      const candidates = await db.getAllAsync<{ local_uri: string; created_at: string }>("SELECT local_uri,created_at FROM local_media_upload_queue WHERE status<>'uploaded'");
      const selection = scopedUploads && candidates.length ? await this.mediaReadyToSend() : null;
      const legacyIntents = !scopedUploads ? queuedMediaIntents(queued) : null;
      const uploads = candidates.filter(row => selection?.included(row.local_uri) || legacyIntents?.has(row.local_uri));
      const pendingMedia = uploads.length;
      if (!current()) return;
      scope?.assertCurrent();
      const observedOffline = hadPendingAtOfflineObservation(offlineObservedAt, queued) || hadPendingAtOfflineObservation(offlineObservedAt, uploads);
      const syncRecovery = nextSyncRecovery(Boolean(marker), observedOffline, pendingMedia + pendingMutations);
      if (syncRecovery && !marker) {
        await this.database.write(tx => tx.runAsync('INSERT INTO local_meta(key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING', key, JSON.stringify(Crypto.randomUUID())));
      } else if (!syncRecovery && marker) {
        // An offline enqueue can record newer evidence while these counts are read.
        await this.database.write(tx => tx.runAsync('DELETE FROM local_meta WHERE key=? AND value=?', key, marker.value));
      }
      if (current()) this.update({ pendingMedia, pendingMutations, syncRecovery });
    });
    this.countRefresh = refresh;
    return refresh;
  }
}

export const service = new MobileService();
