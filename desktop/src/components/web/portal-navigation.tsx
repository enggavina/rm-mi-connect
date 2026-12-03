'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';

const NavigationScope = createContext('');
const storagePrefix = 'em:nav:';
const portalRoutes = new Set(['acompanhamento', 'projetos', 'recebimentos', 'planejamento', 'cronograma',
  'formularios', 'aprovacoes', 'modelos-formularios', 'modelos-relatorio', 'engenharia', 'cadastros',
  'relatorios', 'historico', 'documentos', 'operacional', 'gemeo-digital', 'android']);

type Previous = { scope: string; path: string };
type Entry = { scope: string; id: string; path: string; previous?: Previous };
type Position = { x: number; y: number; details: Record<string, boolean> };
type Store = { pending?: { target: string; from: Previous; at: number }; positions: Record<string, Position> };

function currentPath() { return window.location.pathname + window.location.search; }
function inPortal(path: string) { return path.startsWith('/') && portalRoutes.has(path.split(/[/?#]/)[1]); }
function read(scope: string): Store {
  try { return JSON.parse(sessionStorage.getItem(storagePrefix + scope) || 'null') || { positions: {} }; }
  catch { return { positions: {} }; }
}
function write(scope: string, update: (value: Store) => void) {
  const value = read(scope);
  update(value);
  try { sessionStorage.setItem(storagePrefix + scope, JSON.stringify(value)); } catch { /* browser storage unavailable */ }
}
function detailPanels() { return document.querySelectorAll<HTMLDetailsElement>('main details'); }

export function PortalNavigation({ scope, children }: { scope: string; children: ReactNode }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  useLayoutEffect(() => {
    const path = currentPath();
    const current = history.state?.emNavigation as Entry | undefined;
    const saved = read(scope);
    let entry: Entry;
    if (current?.scope === scope && current.path === path) {
      entry = current;
    } else {
      const previous = saved.pending?.target === path && Date.now() - saved.pending.at < 15_000 ? saved.pending.from : undefined;
      entry = { scope, path, id: crypto.randomUUID(), previous };
      history.replaceState({ ...history.state, emNavigation: entry }, '', window.location.href);
    }
    write(scope, value => { delete value.pending; });

    const position = saved.positions[entry.id];
    const applyPosition = () => {
      if (!position) return;
      detailPanels().forEach((panel, index) => {
        const key = panel.dataset.restoreOpen || `details-${index}`;
        if (Object.hasOwn(position.details, key)) panel.open = position.details[key];
      });
      window.scrollTo(position.x, position.y);
    };
    applyPosition();
    const frame = requestAnimationFrame(applyPosition);
    const save = () => {
      if (currentPath() !== entry.path) return;
      const details: Position['details'] = {};
      detailPanels().forEach((panel, index) => { details[panel.dataset.restoreOpen || `details-${index}`] = panel.open; });
      write(scope, value => {
        delete value.positions[entry.id];
        value.positions[entry.id] = { x: window.scrollX, y: window.scrollY, details };
        const keys = Object.keys(value.positions);
        for (const key of keys.slice(0, -50)) delete value.positions[key];
      });
    };
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') as HTMLAnchorElement | null : null;
      if (!link || link.download || (link.target && link.target !== '_self')) return;
      const target = new URL(link.href);
      if (target.origin !== location.origin) return;
      const next = target.pathname + target.search;
      if (next === path || !inPortal(next)) return;
      save();
      write(scope, value => { value.pending = { target: next, from: { scope, path }, at: Date.now() }; });
    };
    let loggingOut = false;
    const submit = (event: SubmitEvent) => {
      if (event.defaultPrevented || !(event.target instanceof HTMLFormElement)) return;
      if (new URL(event.target.action).pathname === '/auth/logout') {
        loggingOut = true;
        try { sessionStorage.removeItem(storagePrefix + scope); } catch { /* browser storage unavailable */ }
      } else save();
    };
    const pageHide = () => { if (!loggingOut) save(); };
    const pageShow = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    document.addEventListener('click', click, true);
    document.addEventListener('submit', submit);
    window.addEventListener('pagehide', pageHide);
    window.addEventListener('pageshow', pageShow);
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    const remember = () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(save, 100); };
    window.addEventListener('scroll', remember, { passive: true });
    document.addEventListener('toggle', remember, true);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(scrollTimer);
      document.removeEventListener('click', click, true);
      document.removeEventListener('submit', submit);
      document.removeEventListener('toggle', remember, true);
      window.removeEventListener('scroll', remember);
      window.removeEventListener('pagehide', pageHide);
      window.removeEventListener('pageshow', pageShow);
    };
  }, [scope, pathname, query]);
  return <NavigationScope.Provider value={scope}>{children}</NavigationScope.Provider>;
}

export function ContextBackLink({ href, children }: { href: string; children: ReactNode }) {
  const scope = useContext(NavigationScope);
  return <Link className="back-link" href={href} onClick={event => {
    if (!scope || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const entry = history.state?.emNavigation as Entry | undefined;
    if (entry?.scope !== scope || entry.path !== currentPath() || entry.previous?.scope !== scope ||
      !inPortal(entry.previous.path) || entry.previous.path === entry.path) return;
    event.preventDefault();
    write(scope, value => { delete value.pending; });
    history.back();
  }}>{children}</Link>;
}
