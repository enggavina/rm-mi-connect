'use client';

import { useEffect, useRef, useState } from 'react';
import { reportCategories, type reportCategorySchema } from '@/server/reports/authoring';
import type { ReportCheck } from '@/server/reports/project-sources';
import type { z } from 'zod';

type Model = { id: string; title: string; category: z.infer<typeof reportCategorySchema>; version: number };
type ReportCheckResult = { model: Model; checks: ReportCheck[]; digest: string };
const labels = { ready: 'Pronto', warning: 'Atenção', blocked: 'Pendente' };

async function request(endpoint: string, signal: AbortSignal, body?: object) {
  const response = await fetch(endpoint, { signal, cache: 'no-store', ...(body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) });
  if (response.ok) return response;
  const result = await response.json().catch(() => ({}));
  throw new Error(typeof result.error === 'string' ? result.error : 'Não foi possível consultar os relatórios da OS.');
}

export function ProjectReportsPanel({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const endpoint = `/api/reports/projects/${projectId}`;
  const [models, setModels] = useState<Model[] | null>(null);
  const [selected, setSelected] = useState('');
  const [check, setCheck] = useState<ReportCheckResult | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState<'check' | 'preview' | ''>('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request(endpoint, controller.signal).then(response => response.json()).then((result: { models: Model[] }) => {
      if (!controller.signal.aborted) setModels(result.models);
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint, reload]);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function run(operation: 'check' | 'preview') {
    if (!selected || active.current || (operation === 'preview' && !check)) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(operation);
    setError('');
    setPreview('');
    if (operation === 'check') setCheck(null);
    try {
      const response = await request(endpoint, controller.signal, { operation, model: selected,
        ...(operation === 'preview' ? { digest: check?.digest } : {}) });
      if (operation === 'check') {
        const data = await response.json() as ReportCheckResult;
        if (!controller.signal.aborted) setCheck(data);
      } else {
        const data = await response.blob();
        if (!controller.signal.aborted) setPreview(URL.createObjectURL(data));
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Falha ao preparar o relatório.');
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  return <section className="panel" aria-labelledby="project-reports-title">
    <div className="panel-header"><h2 id="project-reports-title">Relatórios da OS</h2></div>
    <div className="panel-content">
      {error && <p className="notice error" role="alert">{error}</p>}
      {!models && (error ? <button type="button" className="button secondary" onClick={() => { setError(''); setReload(value => value + 1); }}>
        Tentar novamente
      </button> : <p role="status">Consultando modelos atribuídos…</p>)}
      {models?.length === 0 && <p>Nenhum modelo publicado foi atribuído a este tipo de equipamento. {canManage &&
        <a className="text-link" href="/modelos-relatorio">Abrir modelos de relatório</a>}</p>}
      {!!models?.length && <>
        <div className="field"><label htmlFor="project-report-model">Modelo de relatório</label>
          <select id="project-report-model" value={selected} disabled={!!busy} onChange={event => {
            setSelected(event.target.value); setCheck(null); setPreview(''); setError('');
          }}>
            <option value="">Selecione um modelo</option>
            {models.map(item => <option key={item.id} value={item.id}>{item.title} · {reportCategories[item.category]} · v{item.version}</option>)}
          </select>
        </div>
        <div className="form-actions">
          <button type="button" className="button" disabled={!selected || !!busy} onClick={() => void run('check')}>
            {busy === 'check' ? 'Conferindo fontes…' : check ? 'Conferir novamente' : 'Conferir fontes'}
          </button>
          {check && <button type="button" className="button secondary" disabled={!!busy} onClick={() => void run('preview')}>
            {busy === 'preview' ? 'Gerando prévia…' : 'Gerar prévia'}
          </button>}
        </div>
      </>}
      {check && <div aria-live="polite">
        <h3>Conferência das fontes · versão {check.model.version}</h3>
        {check.checks.some(item => item.state === 'blocked') && <p className="notice">Há fontes obrigatórias pendentes. Você pode gerar uma prévia para conferência.</p>}
        {check.checks.length ? <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Fonte</th><th>Situação</th><th>Origem</th></tr></thead><tbody>
            {check.checks.map(item => <tr key={item.field}><td>{item.label}</td>
              <td><strong>{labels[item.state]}</strong><span className="table-subtitle">{item.message}</span></td>
              <td><a className="text-link" href={item.href}>Abrir origem</a></td></tr>)}
          </tbody></table></div> : <p>Este modelo usa somente conteúdo fixo.</p>}
      </div>}
      {preview && <div>
        <h3>Prévia do relatório</h3>
        <p><a className="text-link" href={preview} target="_blank" rel="noreferrer">Abrir prévia em outra aba</a></p>
        <iframe src={preview} title="Prévia em PDF do relatório da OS" width="100%" height={650} />
      </div>}
    </div>
  </section>;
}
