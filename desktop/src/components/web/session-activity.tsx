'use client';

import { useEffect, useRef, useState } from 'react';
import { ACTIVITY_INTERVAL_MS, IDLE_MS, idlePhase } from '@/shared/session-inactivity';

type ActivityReply = { enabled: boolean; expired?: boolean; remaining_ms?: number };

export function SessionActivity({ scope }: { scope: string }) {
  const [phase, setPhase] = useState<ReturnType<typeof idlePhase>>('active');
  const [retry, setRetry] = useState(false);
  const signal = useRef<(mode: 'status' | 'atividade') => void>(() => {});
  const warning = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(`em:idle:${scope}`) : null;
    let lastSent = -Infinity;
    let deadline: number | undefined;
    let expiry: number | undefined;
    let enabled = true;
    let live = true;
    let inFlight = false;
    const expire = () => {
      if (!live) return;
      setPhase('expired');
      try { sessionStorage.removeItem(`em:nav:${scope}`); } catch { /* browser storage unavailable */ }
      window.location.replace('/login?erro=inatividade');
    };
    const check = () => {
      if (expiry === undefined || !live) return;
      const remaining = expiry - Date.now();
      const next = idlePhase(remaining);
      setPhase(next);
      if (next === 'expired') void send('status');
      else deadline = window.setTimeout(check, Math.max(1, remaining > 60_000 ? remaining - 60_000 : remaining));
    };
    const schedule = (value: number) => {
      expiry = value;
      window.clearTimeout(deadline);
      const remaining = expiry - Date.now();
      setPhase(idlePhase(remaining));
      deadline = window.setTimeout(check, Math.max(0, remaining > 60_000 ? remaining - 60_000 : remaining));
    };
    async function send(mode: 'status' | 'atividade') {
      if (!enabled || !live || inFlight) return;
      if (mode === 'atividade') lastSent = Date.now();
      inFlight = true;
      const started = Date.now();
      try {
        const response = await fetch('/auth/atividade', { method: 'POST', body: mode, credentials: 'same-origin',
          cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error();
        const value = await response.json() as ActivityReply;
        if (!live) return;
        enabled = value.enabled;
        setRetry(false);
        if (!enabled) { window.clearTimeout(deadline); setPhase('active'); return; }
        if (value.expired) {
          channel?.postMessage({ expired: true });
          expire();
        } else if (typeof value.remaining_ms === 'number' && value.remaining_ms > 0 && value.remaining_ms <= IDLE_MS) {
          const confirmed = started + value.remaining_ms;
          schedule(confirmed);
          channel?.postMessage({ deadline: confirmed });
        }
      } catch {
        if (!live) return;
        if (expiry !== undefined && expiry <= Date.now()) expire();
        else setRetry(true);
      } finally { inFlight = false; }
    }
    signal.current = mode => { void send(mode); };
    const interact = (event: Event) => {
      if (!event.isTrusted || document.visibilityState !== 'visible' || Date.now() - lastSent < ACTIVITY_INTERVAL_MS ||
        warning.current?.open) return;
      void send('atividade');
    };
    const visible = () => { if (document.visibilityState === 'visible') void send('status'); };
    if (channel) channel.onmessage = event => {
      if (event.data?.expired === true) expire();
      const received = event.data?.deadline;
      if (typeof received === 'number' && received > Date.now() && received <= Date.now() + IDLE_MS &&
        (expiry === undefined || received > expiry)) schedule(received);
    };
    const interactions = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
    for (const name of interactions) window.addEventListener(name, interact, { passive: true });
    document.addEventListener('visibilitychange', visible);
    void send('status');
    return () => {
      live = false;
      signal.current = () => {};
      window.clearTimeout(deadline);
      channel?.close();
      for (const name of interactions) window.removeEventListener(name, interact);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [scope]);
  useEffect(() => {
    const dialog = warning.current;
    if (phase === 'warning' && dialog && !dialog.open) dialog.showModal();
    if (phase !== 'warning' && dialog?.open) dialog.close();
  }, [phase]);

  return <dialog ref={warning} className="panel-content" aria-labelledby="session-warning-title" onCancel={event => event.preventDefault()}>
    <h2 id="session-warning-title">Sessão próxima do encerramento</h2>
    <p>Sua sessão será encerrada em instantes devido à inatividade.</p>
    {retry && <p role="alert">Não foi possível confirmar a sessão. Tente novamente.</p>}
    <div className="heading-actions">
      <button className="button" onClick={() => signal.current('atividade')}>Continuar conectado</button>
      <form action="/auth/logout" method="post"><button className="button secondary">Sair do sistema</button></form>
    </div>
  </dialog>;
}
