import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Modal, Text, View } from 'react-native';
import { ACTIVITY_INTERVAL_MS, IDLE_MS, WARNING_MS, idlePhase } from '../../../desktop/src/shared/session-inactivity';
import { service } from '../core';
import { Button, Card, s } from './components';
import { useApp } from './state';

const enabled = process.env.EXPO_PUBLIC_EM_IDLE_TIMEOUT === 'true';

export function OperatorActivity({ children }: { children: ReactNode }) {
  const app = useApp();
  const operatorId = app.operator?.operador_id;
  const authenticatedAt = app.operator?.authenticated_at;
  const [warning, setWarning] = useState(false);
  const userAction = useRef<() => void>(() => {});
  const continueSession = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled || !operatorId) return;
    const id = operatorId;
    let live = true;
    let active = true;
    let requestPending = false;
    let lastActivity = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiresAt = Date.now() + IDLE_MS;
    const end = () => {
      if (!live || !active) return;
      active = false;
      clearTimeout(timer);
      setWarning(false);
      void service.expireOperatorActivity(id, authenticatedAt).catch(() => {});
    };
    const observe = () => {
      clearTimeout(timer);
      const left = expiresAt - Date.now();
      if (left <= 0) { end(); return; }
      setWarning(idlePhase(left) === 'warning');
      timer = setTimeout(observe, Math.max(1, left > WARNING_MS ? left - WARNING_MS : left));
    };
    async function request(touch: boolean) {
      if (!live || !active || requestPending || !service.getSnapshot().online) return;
      requestPending = true;
      const started = Date.now();
      if (touch) lastActivity = started;
      try {
        const reply = await service.readOperatorActivity(touch);
        if (!live || !active || !reply) return;
        if (!reply.enabled) { active = false; clearTimeout(timer); setWarning(false); return; }
        if (reply.expired) { end(); return; }
        if (typeof reply.remaining_ms === 'number') {
          expiresAt = started + reply.remaining_ms;
          observe();
        }
      } catch { /* Retain the last deadline confirmed by the server. */ }
      finally { requestPending = false; }
    }
    userAction.current = () => {
      if (AppState.currentState === 'active' && idlePhase(expiresAt - Date.now()) === 'active' &&
        Date.now() - lastActivity >= ACTIVITY_INTERVAL_MS) void request(true);
    };
    continueSession.current = () => { if (expiresAt <= Date.now()) end(); else void request(true); };
    const initial = Date.parse(authenticatedAt || '');
    if (Number.isFinite(initial)) expiresAt = Math.min(expiresAt, initial + IDLE_MS);
    void request(false);
    observe();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && active) {
        observe();
        void request(false);
      }
    });
    return () => {
      live = false;
      clearTimeout(timer);
      subscription.remove();
      userAction.current = () => {};
      continueSession.current = () => {};
      setWarning(false);
    };
  }, [operatorId, authenticatedAt]);

  if (!enabled) return children;
  return <View style={{ flex: 1 }} onTouchStart={() => userAction.current()} onTouchMove={() => userAction.current()}>
    {children}
    {operatorId && <Modal visible={warning} transparent onRequestClose={() => {}}>
      <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#0008' }}>
        <Card><Text style={s.h2}>Sessão próxima do encerramento</Text>
          <Text style={s.body}>Sua sessão será encerrada em instantes devido à inatividade.</Text>
          <Button title="Continuar conectado" onPress={() => continueSession.current()} />
          <Button secondary title="Sair" onPress={() => { void service.switchOperator(); }} />
        </Card>
      </View>
    </Modal>}
  </View>;
}
