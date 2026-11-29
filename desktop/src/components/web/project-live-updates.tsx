'use client';

import { useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { projectLiveInterval, projectLiveVersion, type ProjectLiveTab } from '@/shared/project-live';

function editingProject() {
  return !!document.querySelector('[data-project-editing], [data-project-comment-editor] form, [data-project-equipment-editor] form, .cell-editor form, dialog[open], [aria-modal="true"]')
    || !!document.activeElement?.matches('textarea, select, input:not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]');
}

export function ProjectLiveUpdates({ id, tab, version, selected }: { id: string; tab: ProjectLiveTab; version: string; selected: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const refreshing = useRef(false);
  refreshing.current = pending;

  useEffect(() => {
    const query = new URLSearchParams({ tab });
    if (selected) query.set('selected', '1');
    const endpoint = `/api/web/projects/${id}/activity?${query}`;
    let active = true, terminal = false, lastCheck = -Infinity;
    let inFlight: AbortController | undefined;
    const available = () => active && !terminal && !refreshing.current && navigator.onLine
      && document.visibilityState === 'visible' && !editingProject();

    async function check() {
      if (!available() || inFlight || performance.now() - lastCheck < 1_000) return;
      lastCheck = performance.now();
      const controller = new AbortController();
      inFlight = controller;
      const timeout = window.setTimeout(() => controller.abort(), 4_500);
      try {
        const response = await fetch(endpoint, { cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: controller.signal });
        const invalidAccess = response.status === 401 || response.status === 403 || response.status === 404;
        const next = response.ok ? projectLiveVersion((await response.json())?.version) : undefined;
        if (!available() || controller.signal.aborted || (!invalidAccess && (!next || next === version))) return;
        terminal = invalidAccess;
        startTransition(() => router.refresh());
      } catch { /* The existing view remains readable while the connection recovers. */ }
      finally { window.clearTimeout(timeout); inFlight = undefined; }
    }

    function visibilityChanged() {
      if (document.visibilityState === 'visible') void check();
      else inFlight?.abort();
    }

    const timer = window.setInterval(check, projectLiveInterval);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', visibilityChanged);
    return () => {
      active = false;
      inFlight?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [id, router, selected, tab, version]);

  return null;
}
