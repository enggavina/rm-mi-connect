'use client';

import { useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import styles from './operation.module.css';

const searchDelay = 250;

export function OperationProjectFilters({ base, search, status, options }: {
  base: string;
  search: string;
  status: string;
  options: { value: string; label: string }[];
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requested = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function apply(form: HTMLFormElement | null, delay = 0) {
    if (!form) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;

    const fields = new FormData(form);
    const query = new URLSearchParams();
    const text = String(fields.get('q') ?? '').trim();
    const filter = String(fields.get('status') ?? '');
    if (text) query.set('q', text);
    if (filter) query.set('status', filter);
    const href = query.size ? `${base}?${query}` : base;

    function navigate() {
      timer.current = null;
      const current = requested.current ?? window.location.pathname + window.location.search;
      if (current === href) return;
      requested.current = href;
      startTransition(() => router.replace(href, { scroll: false }));
    }
    if (delay) timer.current = setTimeout(navigate, delay);
    else navigate();
  }

  return <form action={base} className={styles.filters} role="search" aria-busy={pending}
    onSubmit={event => { event.preventDefault(); apply(event.currentTarget); }}>
    <label className={styles.field}>Buscar projeto / OS, cliente ou equipamento
      <input name="q" type="search" maxLength={120} defaultValue={search}
        onChange={event => apply(event.currentTarget.form, searchDelay)} />
    </label>
    <label className={styles.field}>Status
      <select name="status" defaultValue={status} onChange={event => apply(event.currentTarget.form)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
    <noscript><button type="submit" className={styles.primaryButton}>Buscar</button></noscript>
    {(search || status) && <a className={styles.secondaryButton} href={base}>Limpar filtros</a>}
    {pending && <p className={styles.notice} role="status">Carregando os projetos desta célula…</p>}
  </form>;
}
