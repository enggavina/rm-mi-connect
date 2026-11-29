import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { service, type Row } from '../core';
import type { ProjectPage, ProjectPageQuery, ProjectSection, ProjectSnapshot } from '../core/project-cache';
import { canAccessCell } from '../domain/journey';
import { Button, C, Notice, s } from './components';
import { useApp, useRouteFocused } from './state';

const disabledSubscription = () => () => {};
const cacheRevision = () => service.getProjectCacheRevision();
const serverRevision = () => service.getProjectServerRevision();
const unavailable = 'Este conteúdo não está disponível para a célula do operador.';

export function projectScopeKey(state: ReturnType<typeof service.getSnapshot>) {
  const operator = state.operator;
  return JSON.stringify([state.sessionUserId, operator?.operador_id, operator?.authenticated_at,
    operator?.token_expires_at, operator?.celulas_vinculadas.map(cell => cell.celula_id).sort()]);
}

type ResourceState<T> = { key: string; data: T | null };
type ReadState = { key: string; done: boolean; denied?: boolean; error?: string };

function accessRefused(error: unknown) {
  return !!error && typeof error === 'object' && 'status' in error && [401, 403, 404].includes(Number(error.status));
}

function useProjectRead<T>(key: string, enabled: boolean, online: boolean,
  readCached: () => Promise<T | null>, refresh: () => Promise<T>, message: string) {
  const focused = useRouteFocused();
  const subscription = enabled && focused ? service.subscribe : disabledSubscription;
  const localRevision = useSyncExternalStore(subscription, cacheRevision, cacheRevision);
  const remoteRevision = useSyncExternalStore(subscription, serverRevision, serverRevision);
  const [attempt, setAttempt] = useState(0);
  const [cached, setCached] = useState<ReadState | null>(null);
  const [remote, setRemote] = useState<ReadState | null>(null);
  const [result, setResult] = useState<ResourceState<T> | null>(null);
  const settledNetwork = useRef(0);
  const deniedKey = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !focused) return;
    const settledAtStart = settledNetwork.current;
    let active = true;
    void readCached().then(data => {
      if (!active) return;
      if (settledAtStart === settledNetwork.current && deniedKey.current !== key) setResult({ key, data });
      setCached({ key, done: true });
    }).catch(error => {
      if (!active) return;
      if (settledAtStart !== settledNetwork.current) { setCached({ key, done: true }); return; }
      const denied = accessRefused(error);
      if (denied) {
        deniedKey.current = key;
        setResult({ key, data: null });
      }
      setCached({ key, done: true, denied, error: denied ? unavailable : message });
    });
    return () => { active = false; };
  }, [key, enabled, focused, online, localRevision, readCached, message, attempt]);

  useEffect(() => {
    if (!enabled || !focused || !online) return;
    let active = true;
    setRemote({ key, done: false });
    void refresh().then(data => {
      if (!active) return;
      settledNetwork.current++;
      deniedKey.current = null;
      setResult({ key, data });
      setRemote({ key, done: true });
    }).catch(error => {
      if (!active) return;
      const denied = accessRefused(error);
      if (denied) {
        settledNetwork.current++;
        deniedKey.current = key;
        setResult({ key, data: null });
      }
      setRemote({ key, done: true, denied, error: denied ? unavailable : message });
    });
    return () => { active = false; };
  }, [key, enabled, focused, online, remoteRevision, refresh, attempt, message]);

  const denied = deniedKey.current === key;
  const value = enabled && result?.key === key && !denied ? result.data : null;
  const currentRemote = remote?.key === key ? remote : null;
  const currentCache = cached?.key === key ? cached : null;
  const pending = enabled && (!currentCache?.done || (online && !currentRemote?.done));
  return {
    value, loading: pending && !value, refreshing: pending && !!value,
    denied, error: denied ? unavailable : (currentRemote?.done ? currentRemote.error : currentCache?.error) || '',
    retry: useCallback(() => setAttempt(n => n + 1), []),
  };
}

export function useProjectPage({ cellId, page, search, status }: ProjectPageQuery) {
  const app = useApp();
  const scope = projectScopeKey(app);
  const enabled = service.projectCacheEnabled && app.ready && canAccessCell(app.operator, cellId);
  const key = JSON.stringify([scope, cellId, page, search, status]);
  const read = useCallback(() => service.cachedProjectPage({ cellId, page, search, status }), [cellId, page, search, status]);
  const refresh = useCallback(() => service.refreshProjectPage({ cellId, page, search, status }), [cellId, page, search, status]);
  return useProjectRead<ProjectPage>(key, enabled, app.online, read, refresh, 'Não foi possível atualizar os projetos da célula.');
}

export function useProjectSection(cellId?: string, projectId?: string, section?: ProjectSection, fetchOnOpen = true) {
  const app = useApp();
  const enabled = service.projectCacheEnabled && app.ready && !!projectId && !!section && canAccessCell(app.operator, cellId);
  const key = JSON.stringify([projectScopeKey(app), cellId, projectId, section]);
  const read = useCallback(() => service.readProjectSection(cellId!, projectId!, section!), [cellId, projectId, section]);
  const refresh = useCallback(() => service.refreshProjectSection(cellId!, projectId!, section!), [cellId, projectId, section]);
  const result = useProjectRead<ProjectSnapshot>(key, enabled, app.online && fetchOnOpen, read, refresh, 'Não foi possível atualizar esta seção do projeto.');
  const checkLegacy = enabled && app.connectionKnown && !app.online && !result.loading && !result.value && !result.denied;
  const [legacyProof, setLegacyProof] = useState<{ key: string; available: boolean } | null>(null);
  useEffect(() => {
    if (!checkLegacy) return;
    let active = true;
    void service.legacyProjectAvailable(cellId!, projectId!).then(available => {
      if (active) setLegacyProof({ key, available });
    }).catch(() => { if (active) setLegacyProof({ key, available: false }); });
    return () => { active = false; };
  }, [checkLegacy, key, cellId, projectId]);
  const legacy = !service.projectCacheEnabled || (checkLegacy && legacyProof?.key === key && legacyProof.available);
  return { ...result, legacy, loading: result.loading || (enabled && !app.connectionKnown && !result.value) || (checkLegacy && legacyProof?.key !== key) };
}

export function projectRows(section: ProjectSnapshot | null, table: keyof ProjectSnapshot['tables'], legacyRows: Row[]) {
  return section ? section.tables[table] ?? [] : legacyRows;
}

export function ProjectRefreshNotice({ error, cached, retry }: { error: string; cached: boolean; retry: () => void }) {
  if (!error) return null;
  return <View style={{ gap: 8 }}><Notice error>{cached ? 'Mostrando a última cópia salva. ' : ''}{error}</Notice><Button secondary title="Tentar novamente" onPress={retry} /></View>;
}

export function ProjectOfflineControl({ cellId, projectId, compact = false, automatic = false, visible = true }: {
  cellId: string; projectId: string; compact?: boolean; automatic?: boolean; visible?: boolean;
}) {
  const app = useApp();
  const focused = useRouteFocused();
  const key = JSON.stringify([projectScopeKey(app), cellId, projectId]);
  const enabled = service.projectCacheEnabled && focused && visible && canAccessCell(app.operator, cellId);
  const revision = useSyncExternalStore(enabled ? service.subscribe : disabledSubscription, cacheRevision, cacheRevision);
  const [snapshot, setSnapshot] = useState<{ key: string; status: Awaited<ReturnType<typeof service.projectOfflineStatus>> } | null>(null);
  const [pending, setPending] = useState('');
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  const status = snapshot?.key === key ? snapshot.status : null;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void service.projectOfflineStatus(cellId, projectId).then(value => {
      if (active) setSnapshot({ key, status: value });
    }).catch(() => {});
    return () => { active = false; };
  }, [enabled, key, cellId, projectId, revision]);

  useEffect(() => {
    if (enabled && automatic && app.online) void service.prepareProjectOffline(cellId, projectId).catch(() => {});
  }, [enabled, automatic, app.online, key, cellId, projectId]);

  if (!service.projectCacheEnabled) return null;
  const preparing = pending === key || status?.preparing === true;
  const pinned = status?.pinned === true;
  const available = status?.ready === true;
  const release = pinned && available;
  const disabled = !enabled || preparing || (!app.online && !available);
  const action = release ? 'Liberar espaço do projeto offline' : status?.error && !available ? 'Tentar baixar para uso offline' : 'Baixar para uso offline';
  async function toggle(unpin: boolean) {
    setFailure(null);
    setPending(key);
    try {
      if (unpin) await service.unpinProjectOffline(cellId, projectId);
      else await service.prepareProjectOffline(cellId, projectId, true);
    } catch {
      setFailure({ key, text: 'Não foi possível atualizar a cópia offline. Tente novamente com conexão.' });
    } finally { setPending(value => value === key ? '' : value); }
  }

  return <View style={{ gap: 4 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={action} accessibilityState={{ disabled, busy: preparing }} disabled={disabled}
      onPress={() => { void toggle(release); }} style={({ pressed }) => [s.row, { minWidth: 44, minHeight: 44, paddingHorizontal: compact ? 6 : 0, gap: 7,
        alignSelf: 'flex-start', opacity: disabled && !preparing ? .55 : pressed ? .75 : 1 }]}>
      {preparing ? <ActivityIndicator size="small" color={C.primary} /> : <Feather name={available ? 'check-circle' : 'download'} size={19} color={C.primary} />}
      <Text style={{ color: C.primary, fontWeight: '700' }}>{preparing ? 'Preparando…' : available ? 'Disponível offline' : action}</Text>
    </Pressable>
    {!compact && available && <Text style={s.muted}>{pinned ? 'Mantido neste tablet. Toque para permitir a limpeza do cache.' : 'Toque para manter este projeto salvo neste tablet.'}</Text>}
    {!compact && pinned && !available && !preparing && <Pressable accessibilityRole="button" accessibilityLabel="Remover solicitação de download offline"
      onPress={() => { void toggle(true); }} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}><Text style={s.muted}>Remover solicitação de download offline</Text></Pressable>}
    {failure?.key === key && <Text accessibilityLiveRegion="polite" style={s.muted}>{failure.text}</Text>}
  </View>;
}
