'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import styles from './operation.module.css';

const searchDelay = 250;

export function OperationProjectFilters({ base, search, status, options }: {
  base: string;
  search: string;
  status: string;
  options: { value: string; label: string }[];
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const statusDialog = useRef<HTMLDialogElement>(null);
  const cancelStatus = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requested = useRef<string | null>(null);
  const [selected, setSelected] = useState(status);
  const [statusSearch, setStatusSearch] = useState('');
  const [pending, startTransition] = useTransition();
  const selectedLabel = options.find(option => option.value === selected)?.label ?? 'Todos';
  const matchingStatuses = options.filter(option => option.label.toLocaleLowerCase('pt-BR')
    .includes(statusSearch.trim().toLocaleLowerCase('pt-BR')));

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function apply(filter: string, delay = 0) {
    if (!form.current) return;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;

    const fields = new FormData(form.current);
    const query = new URLSearchParams();
    const text = String(fields.get('q') ?? '').trim();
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

  return <>
    <form ref={form} action={base} className={styles.filters} role="search" aria-busy={pending}
      onSubmit={event => { event.preventDefault(); apply(selected); }}>
      <label className={styles.field}>Buscar projeto / OS, cliente ou equipamento
        <input name="q" type="search" maxLength={120} defaultValue={search}
          onChange={() => apply(selected, searchDelay)} />
      </label>
      <div className={styles.field}>
        <span>Status</span>
        <button type="button" className={styles.secondaryButton} aria-haspopup="dialog" aria-label={`Status · ${selectedLabel}`}
          onClick={() => { statusDialog.current?.showModal(); cancelStatus.current?.focus(); }}>{selectedLabel}</button>
      </div>
      <noscript>
        <label className={styles.field}>Filtrar por status
          <select name="status" defaultValue={status}>
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <button type="submit" className={styles.primaryButton}>Buscar</button>
      </noscript>
      {(search || selected) && <a className={styles.secondaryButton} href={base}>Limpar filtros</a>}
      {pending && <p className={styles.notice} role="status">Carregando os projetos desta célula…</p>}
    </form>
    <dialog ref={statusDialog} aria-label="Status" className={styles.selectionDialog} onClose={() => setStatusSearch('')}>
      <div className={styles.selectionPicker}>
        <div className={styles.cardHeader}><h3>Status</h3>
          <button type="button" className={styles.selectionCancel} ref={cancelStatus} onClick={() => statusDialog.current?.close()}>
            <X size={20} aria-hidden="true" />Cancelar
          </button>
        </div>
        <label className={styles.field}>Buscar
          <input type="search" value={statusSearch} onChange={event => setStatusSearch(event.target.value)} />
        </label>
        <div className={styles.selectionOptions}>
          {matchingStatuses.map(option => <button type="button" key={option.value} aria-pressed={option.value === selected}
            className={option.value === selected ? styles.primaryButton : styles.secondaryButton}
            onClick={() => { setSelected(option.value); statusDialog.current?.close(); apply(option.value); }}>
            {option.value === selected && <span aria-hidden="true">✓</span>}{option.label}
          </button>)}
          {!matchingStatuses.length && <p className={styles.notice} role="status">Nenhum resultado para esta busca.</p>}
        </div>
      </div>
    </dialog>
  </>;
}
