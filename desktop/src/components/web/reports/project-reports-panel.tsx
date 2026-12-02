'use client';

import { useEffect, useRef, useState } from 'react';
import { reportCategories, type reportCategorySchema } from '@/server/reports/authoring';
import type { ReportCheck } from '@/server/reports/project-sources';
import type { ReportJob } from '@/server/reports/project-report-jobs';
import { ProjectDossierPanel } from './project-dossier-panel';
import { ProjectWordReports } from './project-word-reports';
import type { z } from 'zod';

type Model = { id: string; title: string; category: z.infer<typeof reportCategorySchema>; version: number };
type ReportCheckResult = { model: Model; checks: ReportCheck[]; digest: string };
type Cursor = { before: string; beforeId: string };
type History = { jobs: ReportJob[]; next: Cursor | null };
const labels = { ready: 'Pronto', warning: 'Atenção', blocked: 'Pendente' };
const jobsStatus = { queued: 'Na fila', running: 'Gerando PDF', failed: 'Falha', succeeded: 'Publicado' };
const jobsError = { access: 'A sessão ou o acesso à oficina mudou. Entre novamente para retomar.',
  storage: 'O armazenamento ainda não confirmou o PDF.', render: 'Não foi possível gerar o modelo com as fontes conferidas.',
  interrupted: 'O processamento foi interrompido.' };

async function request(endpoint: string, signal: AbortSignal, body?: object) {
  const response = await fetch(endpoint, { signal, cache: 'no-store', ...(body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) });
  if (response.ok) return response;
  const result = await response.json().catch(() => ({}));
  throw new Error(typeof result.error === 'string' ? result.error : 'Não foi possível consultar os relatórios da OS.');
}

export function ProjectReportsPanel({ projectId, recordId, canManage, showHistory, canIssue, showDossier, canAccept }: {
  projectId: string; recordId?: string; canManage: boolean; showHistory: boolean; canIssue: boolean; showDossier: boolean; canAccept: boolean;
}) {
  const endpoint = `/api/reports/projects/${projectId}`;
  const catalogEndpoint = recordId ? `${endpoint}?${new URLSearchParams({ registro: recordId })}` : endpoint;
  const [models, setModels] = useState<Model[] | null>(null);
  const [selected, setSelected] = useState('');
  const [check, setCheck] = useState<ReportCheckResult | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState<'check' | 'preview' | ''>('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [history, setHistory] = useState<History | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [dossierRefresh, setDossierRefresh] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [jobNotice, setJobNotice] = useState('');
  const [jobBusy, setJobBusy] = useState('');
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const pendingJob = useRef<{ modelId: string; digest: string; requestId: string } | null>(null);
  const jobRequest = useRef<AbortController | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void request(catalogEndpoint, controller.signal).then(response => response.json()).then((result: { models: Model[] }) => {
      if (!controller.signal.aborted) setModels(result.models);
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [catalogEndpoint, reload]);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => () => jobRequest.current?.abort(), []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const inProgress = history?.jobs.some(job => ['queued', 'running'].includes(job.status)) ?? false;

  useEffect(() => {
    if (!showHistory) return;
    const controller = new AbortController();
    const search = new URLSearchParams(cursor ?? {});
    if (recordId) search.set('registro', recordId);
    const url = `${endpoint}/jobs${search.size ? `?${search}` : ''}`;
    void request(url, controller.signal).then(response => response.json()).then((result: History) => {
      if (!controller.signal.aborted) { setHistory(result); setHistoryError(''); }
    }).catch((failure: Error) => { if (!controller.signal.aborted) setHistoryError(failure.message); });
    return () => controller.abort();
  }, [endpoint, recordId, historyRefresh, showHistory, cursor]);

  useEffect(() => {
    if (!inProgress || historyError) return;
    const timer = window.setTimeout(() => setHistoryRefresh(version => version + 1), 4500);
    return () => window.clearTimeout(timer);
  }, [historyRefresh, inProgress, historyError]);

  async function submitJob(jobId?: string) {
    if (!canIssue || jobRequest.current || (!jobId && (!check || !preview))) return;
    const controller = new AbortController();
    jobRequest.current = controller;
    setJobBusy(jobId ?? 'issue');
    setJobNotice('');
    setHistoryError('');
    try {
      if (!jobId && check) {
        const previous = pendingJob.current;
        if (!previous || previous.modelId !== check.model.id || previous.digest !== check.digest) {
          pendingJob.current = { modelId: check.model.id, digest: check.digest, requestId: crypto.randomUUID() };
        }
      }
      const body = jobId ? { operation: 'retry', jobId, recordId } : { operation: 'issue', ...pendingJob.current, recordId };
      await request(`${endpoint}/jobs`, controller.signal, body);
      pendingJob.current = null;
      setCursor(null);
      setJobNotice(jobId ? 'A emissão foi encaminhada novamente à fila.' : 'O relatório entrou na fila. Acompanhe o histórico para abrir o PDF.');
      if (!jobId) { setPreview(''); setCheck(null); }
      setHistoryRefresh(version => version + 1);
    } catch (failure) {
      if (!controller.signal.aborted) setHistoryError(failure instanceof Error ? failure.message : 'Falha ao registrar a emissão.');
    } finally {
      jobRequest.current = null;
      if (!controller.signal.aborted) setJobBusy('');
    }
  }

  async function submitAcceptance(job: ReportJob) {
    if (!canAccept || !job.sha256 || jobRequest.current) return;
    const controller = new AbortController();
    jobRequest.current = controller;
    setJobBusy(job.id);
    setJobNotice('');
    setHistoryError('');
    try {
      const response = await request(endpoint + '/jobs/' + job.id + '/aceite', controller.signal, { sha256: job.sha256 });
      const result = await response.json() as { job: ReportJob };
      if (!controller.signal.aborted) {
        setHistory(current => current && { ...current, jobs: current.jobs.map(item => item.id === job.id ? result.job : item) });
        setHistoryRefresh(version => version + 1);
        setJobNotice('O aceite técnico desta revisão está registrado.');
      }
    } catch (failure) {
      if (!controller.signal.aborted) setHistoryError(failure instanceof Error ? failure.message : 'Falha ao registrar o aceite técnico.');
    } finally {
      jobRequest.current = null;
      if (!controller.signal.aborted) setJobBusy('');
    }
  }

  async function run(operation: 'check' | 'preview') {
    if (!selected || active.current || (operation === 'preview' && !check)) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(operation);
    setError('');
    setPreview('');
    if (operation === 'check') setCheck(null);
    try {
      const response = await request(endpoint, controller.signal, { operation, model: selected, recordId,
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

  return <>
  {showHistory && <ProjectWordReports projectId={projectId} recordId={recordId} canIssue={canIssue} onIssued={() => {
    setCursor(null);
    setHistoryRefresh(version => version + 1);
    setDossierRefresh(version => version + 1);
  }} />}
  <section className="panel" aria-labelledby="project-reports-title">
    <div className="panel-header"><h2 id="project-reports-title">Relatórios da OS</h2></div>
    <div className="panel-content">
      {recordId && <p>Relatórios para o <a className="text-link" href={`/formularios/${recordId}`}>registro selecionado</a>.
        {' '}<a className="text-link" href={`/projetos/${projectId}?tab=relatorios`}>Ver todos os modelos da OS</a></p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {!models && (error ? <button type="button" className="button secondary" onClick={() => { setError(''); setReload(value => value + 1); }}>
        Tentar novamente
      </button> : <p role="status">Consultando modelos atribuídos…</p>)}
      {models?.length === 0 && <p>{recordId ? 'Nenhum modelo publicado usa esta versão do formulário nesta célula.'
        : 'Nenhum modelo publicado foi atribuído a este tipo de equipamento.'} {canManage &&
        <a className="text-link" href="/modelos-relatorio">Abrir modelos de relatório</a>}</p>}
      {!!models?.length && <>
        <div className="field"><label htmlFor="project-report-model">Modelo de relatório</label>
          <select id="project-report-model" value={selected} disabled={!!busy || !!jobBusy} onChange={event => {
            setSelected(event.target.value); setCheck(null); setPreview(''); setError('');
          }}>
            <option value="">Selecione um modelo</option>
            {models.map(item => <option key={item.id} value={item.id}>{item.title} · {reportCategories[item.category]} · v{item.version}</option>)}
          </select>
        </div>
        <div className="form-actions">
          <button type="button" className="button" disabled={!selected || !!busy || !!jobBusy} onClick={() => void run('check')}>
            {busy === 'check' ? 'Conferindo fontes…' : check ? 'Conferir novamente' : 'Conferir fontes'}
          </button>
          {check && <button type="button" className="button secondary" disabled={!!busy || !!jobBusy} onClick={() => void run('preview')}>
            {busy === 'preview' ? 'Gerando prévia…' : 'Gerar prévia'}
          </button>}
        </div>
      </>}
      {check?.checks.some(item => item.state === 'blocked') &&
        <p className="notice" role="status">Há fontes obrigatórias pendentes. Você pode gerar uma prévia para conferência.</p>}
      {preview && <div>
        <h3>Prévia do relatório</h3>
        <p><a className="text-link" href={preview} target="_blank" rel="noreferrer">Abrir prévia em outra aba</a></p>
        {showHistory && canIssue && <div className="form-actions">
          <button type="button" className="button" disabled={!!jobBusy || !check || check.checks.some(item => item.state === 'blocked')}
            onClick={() => void submitJob()}>{jobBusy === 'issue' ? 'Registrando pedido…' : 'Emitir relatório'}</button>
        </div>}
        <iframe src={preview} title="Prévia em PDF do relatório da OS" width="100%" height={650} />
      </div>}
      {check && <div aria-live="polite">
        <h3>Conferência das fontes · versão {check.model.version}</h3>
        {check.checks.length ? <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Fonte</th><th>Situação</th><th>Origem</th></tr></thead><tbody>
            {check.checks.map(item => <tr key={item.field}><td>{item.label}</td>
              <td><strong>{labels[item.state]}</strong><span className="table-subtitle">{item.message}</span></td>
              <td><a className="text-link" href={item.href}>Abrir origem</a></td></tr>)}
          </tbody></table></div> : <p>Este modelo usa somente conteúdo fixo.</p>}
      </div>}
      {showHistory && <div>
        <h3>{recordId ? 'Histórico deste envio' : 'Histórico de emissões'}</h3>
        {jobNotice && <p role="status" className="notice">{jobNotice}</p>}
        {historyError && <p role="alert" className="notice error">{historyError}</p>}
        <div className="form-actions">
          <button type="button" className="button small secondary" disabled={!!jobBusy} onClick={() => setHistoryRefresh(version => version + 1)}>Atualizar histórico</button>
          {cursor && <button type="button" className="button small secondary" onClick={() => setCursor(null)}>Emissões recentes</button>}
        </div>
        {!history && !historyError && <p role="status">Consultando emissões…</p>}
        {history?.jobs.length === 0 && <p>{recordId ? 'Nenhuma emissão para este envio.' : 'Nenhum relatório emitido nesta OS.'}</p>}
        {!!history?.jobs.length && <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Relatório</th><th>Situação</th><th>Arquivo</th></tr></thead>
          <tbody>{history.jobs.map(job => <tr key={job.id}>
            <td><strong>{job.title}</strong><span className="table-subtitle">Revisão {job.revision}
              {job.word_version && ` · ${job.origin === 'word-hosted' ? 'Word hospedado' : 'Word local'} v${job.word_version}`}
              {job.model_version && ` · Modelo v${job.model_version}`} · {new Date(job.created_at).toLocaleString('pt-BR')}
            </span></td>
            <td>{jobsStatus[job.status]}{job.error && <span className="table-subtitle">{jobsError[job.error]}</span>}
              {job.technical_acceptance && <span className="table-subtitle">
                Aceite técnico por {job.technical_acceptance.accepted_by_name} · {new Date(job.technical_acceptance.accepted_at).toLocaleString('pt-BR')}
              </span>}
            </td>
            <td>{job.document_id && <>
              <a className="text-link" href={`${endpoint}/jobs/${job.id}/pdf`}>Abrir PDF</a>
              <span className="table-subtitle">
                <a className="text-link" href={`${endpoint}/jobs/${job.id}/fontes`}>Baixar comprovante de fontes</a>
              </span>
            </>}
              {canAccept && job.status === 'succeeded' && job.category !== 'dossie' && job.sha256 && !job.technical_acceptance &&
                <details>
                  <summary>Registrar aceite técnico</summary>
                  <p>Confirme a conferência do PDF desta revisão e de suas fontes.</p>
                  <button type="button" className="button small secondary" disabled={!!jobBusy}
                    onClick={() => void submitAcceptance(job)}>{jobBusy === job.id ? 'Registrando…' : 'Confirmar aceite'}</button>
                </details>}
              {canIssue && job.status === 'failed' && <button type="button" className="button small secondary" disabled={!!jobBusy}
                onClick={() => void submitJob(job.id)}>{jobBusy === job.id ? 'Enviando…' : 'Tentar novamente'}</button>}</td>
          </tr>)}</tbody>
        </table></div>}
        {history?.next && <button type="button" className="button small secondary" onClick={() => setCursor(history.next)}>Emissões anteriores</button>}
      </div>}
    </div>
  </section>
  {!recordId && showDossier && canIssue && <ProjectDossierPanel projectId={projectId} refresh={dossierRefresh} onQueued={() => {
    setCursor(null);
    setHistoryRefresh(version => version + 1);
  }} />}
  </>;
}
