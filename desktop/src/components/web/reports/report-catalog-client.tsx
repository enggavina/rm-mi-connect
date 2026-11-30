'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { reportCategories, reportDraftImportSchema, type ReportCatalogCommand } from '@/server/reports/authoring';
import { maxReportDefinitionBytes } from '@/server/reports/definition';
import s from './report-designer.module.css';

export async function sendReportCommand(command: ReportCatalogCommand) {
  const response = await fetch('/api/reports/templates', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Não foi possível salvar o modelo.');
  return result as { id: string; revision?: number; version?: number };
}

export function CreateReportTemplate({ source }: { source?: { id: string; title: string } }) {
  const router = useRouter();
  const key = useRef<{ id: string; fingerprint: string } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const category = String(form.get('category') ?? 'outro') as keyof typeof reportCategories;
    const useStarter = form.get('starter') === 'on';
    const fingerprint = JSON.stringify([title, category, useStarter, source?.id]);
    if (key.current?.fingerprint !== fingerprint) key.current = { id: crypto.randomUUID(), fingerprint };
    const id = key.current.id;
    setBusy(true);
    setError('');
    try {
      const result = await sendReportCommand(source ? { operation: 'duplicate', id, title, sourceId: source.id }
        : { operation: 'create', id, title, category, useStarter });
      router.push(`/modelos-relatorio/${result.id}`);
      router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível abrir o modelo.'); }
    finally { setBusy(false); }
  }

  return <form className={s.catalogForm} onSubmit={submit}>
    <label>Nome do modelo<input name="title" required maxLength={160} defaultValue={source ? `Cópia de ${source.title}`.slice(0, 160) : ''} /></label>
    {!source && <>
      <label>Categoria<select name="category" defaultValue="peritagem">
        {Object.entries(reportCategories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label className={s.checkbox}><input type="checkbox" name="starter" /> Usar layout inicial, quando disponível</label>
    </>}
    <button className="button" disabled={busy}>{busy ? 'Salvando…' : source ? 'Duplicar modelo' : 'Criar modelo'}</button>
    {error && <p role="alert" className={s.status}>{error}</p>}
  </form>;
}

export function ImportReportTemplate() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('draft');
    setError('');
    if (!(file instanceof File) || !file.size || file.size > maxReportDefinitionBytes) {
      setError('Selecione um arquivo JSON de rascunho dentro do limite de tamanho.');
      return;
    }

    setBusy(true);
    try {
      const content = await file.text();
      let value: unknown;
      try { value = JSON.parse(content); }
      catch { throw new Error('O arquivo selecionado não contém JSON válido.'); }
      const parsed = reportDraftImportSchema.safeParse(value);
      if (!parsed.success) throw new Error('Confira a versão do arquivo, a oficina e os vínculos do rascunho.');
      const result = await sendReportCommand({ operation: 'import', ...parsed.data });
      router.push(`/modelos-relatorio/${result.id}`);
      router.refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Não foi possível importar o rascunho.'); }
    finally { setBusy(false); }
  }

  return <form className={s.catalogForm} onSubmit={submit}>
    <label>Arquivo JSON do rascunho<input type="file" name="draft" accept=".json,application/json" required disabled={busy} /></label>
    <button className="button secondary" disabled={busy}>{busy ? 'Importando…' : 'Importar rascunho'}</button>
    {error && <p role="alert" className={s.status}>{error}</p>}
  </form>;
}
