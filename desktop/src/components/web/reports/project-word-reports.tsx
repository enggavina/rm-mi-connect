'use client';

import { useEffect, useRef, useState } from 'react';

type Model = { template_id: string; title: string; version: number; source_version: number; current_source: boolean };
type Occurrence = { id: string; cell_id: string; form_id: string; form_title: string | null; cell_name: string | null;
  status: string | null; submitted_at: string | null };
type Count = { obrigatorios: number; validados: number; percentual: number | null };
type Source = { celula: string; formulario: string; nome_celula: string | null; nome_formulario: string | null; ocorrencia: string | null };
type Pending = { field: string; label: string; message: string; revisar_em?: string; total_itens?: number;
  itens?: { questionIds?: string[]; legacyTags?: string[]; row?: number; column?: number; calculation?: string }[] };
type Readiness = { status: string; motivo?: string; cobertura?: { total: Count; formularios: Count };
  fontes_formularios?: Source[]; pendencias?: Pending[] };
type Artifacts = { status: 'gerado'; geracao: string; docx: string; pdf: string };
const pageSize = 3;
const cellForm = (cell: string, form: string) => `${cell}/${form}`;
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

async function getJson<T>(endpoint: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(endpoint, { signal, cache: 'no-store', ...(body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Não foi possível concluir o pedido Word.');
  return data as T;
}

function countLabel(count: Count) {
  return count.obrigatorios ? `${count.validados} de ${count.obrigatorios} campos validados` : 'Sem campos obrigatórios';
}

function WordModel({ model, endpoint, occurrences, recordId, canIssue, onIssued }: {
  model: Model; endpoint: string; occurrences: Occurrence[]; recordId?: string; canIssue: boolean; onIssued: () => void;
}) {
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<{ criteria: string; result: Readiness } | null>(null);
  const [confirm, setConfirm] = useState(0);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState<'generate' | 'issue' | ''>('');
  const [artifacts, setArtifacts] = useState<Artifacts | null>(null);
  const [issued, setIssued] = useState<{ revisao: number; pdf: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const selectedRecord = occurrences.find(item => item.id === recordId);
  const selectedGroup = selectedRecord && cellForm(selectedRecord.cell_id, selectedRecord.form_id);
  const chosen = { ...(selectedGroup && recordId ? { [selectedGroup]: recordId } : {}), ...overrides };
  const ids = Object.values(chosen).filter(Boolean).sort();
  const criteria = JSON.stringify({ model: model.template_id, version: model.version,
    ...(ids.length ? { records: ids } : recordId && !selectedGroup ? { record: recordId } : {}) });
  const current = detail?.criteria === criteria ? detail.result : null;
  const available = current?.status === 'pronto';

  useEffect(() => {
    const controller = new AbortController();
    if (!model.current_source) return;
    setFailure('');
    void getJson<{ relatorios: Readiness[] }>(endpoint, controller.signal, { operation: 'check', ...JSON.parse(criteria) })
      .then(data => {
        if (!controller.signal.aborted) setDetail({ criteria, result: data.relatorios[0] });
      }).catch((error: Error) => { if (!controller.signal.aborted) setFailure(error.message); });
    return () => controller.abort();
  }, [criteria, endpoint, confirm, model.current_source]);
  useEffect(() => () => active.current?.abort(), []);

  function refresh() {
    setArtifacts(null); setIssued(null); setDetail(null); setConfirm(value => value + 1);
  }

  async function run(operation: 'generate' | 'issue') {
    if (operation === 'issue' && (!artifacts || !canIssue)) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(operation); setFailure('');
    try {
      if (operation === 'generate') {
        const result = await getJson<Artifacts | { status: 'pendente' }>(endpoint, controller.signal, { operation, ...JSON.parse(criteria) });
        if (result.status === 'pendente') { refresh(); return; }
        setArtifacts(result);
        setIssued(null);
      } else {
        const result = await getJson<{ revisao: number; pdf: string }>(endpoint, controller.signal,
          { operation, generation: artifacts!.geracao, confirm: true });
        setIssued(result);
        onIssued();
      }
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : 'Não foi possível processar o relatório.');
    } finally {
      if (!controller.signal.aborted) setBusy('');
    }
  }

  return <article className="panel">
    <div className="panel-header"><h3>{model.title} · Word v{model.version}</h3></div>
    <div className="panel-content">
      {!model.current_source ? <p>Versão anterior. A atribuição atual usa outra versão das fontes.</p> : <>
        {failure && <p className="notice error" role="alert">{failure}</p>}
        {!current && !failure && <p role="status">Conferindo os campos obrigatórios…</p>}
        {current?.cobertura && <div aria-live="polite">
          {current.cobertura.total.percentual !== null && <progress aria-label="Campos Word obrigatórios validados"
            max={100} value={current.cobertura.total.percentual} />}
          <p><strong>{current.cobertura.total.percentual === null ? countLabel(current.cobertura.total)
            : `${current.cobertura.total.percentual}% pronto · ${countLabel(current.cobertura.total)}`}</strong></p>
          {current.cobertura.formularios.obrigatorios > 0 && <p>Formulários · {countLabel(current.cobertura.formularios)}</p>}
        </div>}
        {current?.motivo && <p className="notice">{current.motivo}</p>}
        {current?.status === 'word_indisponivel' && <p className="notice">Arquivo Word indisponível no catálogo.</p>}
        {!!detail?.result.fontes_formularios?.length && <details>
          <summary>Envios de formulário utilizados</summary>
          {detail.result.fontes_formularios.map(source => {
            const key = cellForm(source.celula, source.formulario);
            const options = occurrences.filter(item => item.cell_id === source.celula && item.form_id === source.formulario);
            return <label className="field" key={key}>
              <span>{[source.nome_celula, source.nome_formulario].filter(Boolean).join(' · ') || 'Formulário'}</span>
              <select value={chosen[key] ?? ''} disabled={!!busy || !options.length} onChange={event => {
                setOverrides(previous => ({ ...previous, [key]: event.target.value }));
                setArtifacts(null); setIssued(null);
              }}>
                <option value="">{source.ocorrencia ? 'Seleção automática do EM' : 'Sem envio preenchido'}</option>
                {options.map(item => <option value={item.id} key={item.id}>{item.submitted_at ? date.format(new Date(item.submitted_at)) : item.id.slice(0, 8)}
                  {item.status ? ` · ${item.status.replaceAll('_', ' ')}` : ''}</option>)}
              </select>
              {source.ocorrencia && options.some(item => item.id === source.ocorrencia) && <a className="text-link" href={`/formularios/${source.ocorrencia}`}>Abrir envio utilizado</a>}
            </label>;
          })}
        </details>}
        {!!current?.pendencias?.length && <div aria-live="polite">
          <h4>Pendências</h4>
          <ul>{current.pendencias.map(({ field, label, message, revisar_em, itens, total_itens }, index) => <li key={`${field}:${index}`}>
            <strong>{label}</strong> {message}
            {revisar_em && <> <a className="text-link" href={revisar_em}>Revisar fonte</a></>}
            {!!itens?.length && <ul>{itens.map((item, position) => <li key={position}>
              {[item.row !== undefined && item.column !== undefined ? `Linha ${item.row + 1}, coluna ${item.column + 1}` : '',
                item.calculation, item.legacyTags?.join(', '), item.questionIds?.join(', ')].filter(Boolean).join(' · ')}
            </li>)}</ul>}
            {total_itens && itens && total_itens > itens.length ? <p>Exibindo {itens.length} de {total_itens} pendências.</p> : null}
          </li>)}</ul>
        </div>}
        <div className="form-actions">
          <button type="button" className="button secondary" disabled={!!busy} onClick={refresh}>Atualizar conferência</button>
          <button type="button" className="button" disabled={!available || !!busy}
            onClick={() => void run('generate')}>{busy === 'generate' ? 'Gerando…' : 'Gerar Word e prévia'}</button>
        </div>
        {artifacts && <div>
          <h4>Prévia do Word publicado</h4>
          <p><a className="text-link" href={artifacts.docx}>Baixar Word editável</a>{' · '}
            <a className="text-link" href={artifacts.pdf} target="_blank" rel="noreferrer">Abrir PDF</a></p>
          <iframe title={`Prévia de ${model.title} · Word v${model.version}`} src={artifacts.pdf} width="100%" height={560} />
          {canIssue && !issued && <button type="button" className="button" disabled={!!busy}
            onClick={() => void run('issue')}>{busy === 'issue' ? 'Emitindo…' : 'Emitir PDF no dossiê'}</button>}
        </div>}
        {issued && <p className="notice" role="status">Revisão {issued.revisao} disponível no dossiê.{' '}
          <a className="text-link" href={issued.pdf}>Baixar PDF emitido</a></p>}
      </>}
    </div>
  </article>;
}

export function ProjectWordReports({ projectId, recordId, canIssue, onIssued }: {
  projectId: string; recordId?: string; canIssue: boolean; onIssued: () => void;
}) {
  const endpoint = `/api/reports/projects/${projectId}/word`;
  const catalogUrl = recordId ? `${endpoint}?${new URLSearchParams({ registro: recordId })}` : endpoint;
  const [catalog, setCatalog] = useState<{ word: Model[]; occurrences: Occurrence[] } | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void getJson<{ word: Model[]; occurrences: Occurrence[] }>(catalogUrl, controller.signal)
      .then(data => { if (!controller.signal.aborted) { setCatalog(data); setError(''); } })
      .catch((error: Error) => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [catalogUrl, reload]);

  return <section className="panel" aria-labelledby="project-word-title">
    <div className="panel-header"><h2 id="project-word-title">Relatórios Word</h2></div>
    <div className="panel-content">
      {error ? <><p className="notice error" role="alert">{error}</p>
        <button type="button" className="button secondary" onClick={() => setReload(value => value + 1)}>Tentar novamente</button></>
        : !catalog ? <p role="status">Consultando modelos Word…</p>
          : !catalog.word.length ? <p>Nenhum Word publicado para este equipamento{recordId ? ' e envio' : ''}.</p> : <>
            {catalog.word.slice(page * pageSize, (page + 1) * pageSize).map(model =>
              <WordModel key={`${model.template_id}:${model.version}`} model={model} endpoint={endpoint} recordId={recordId}
                occurrences={catalog.occurrences} canIssue={canIssue} onIssued={onIssued} />)}
            {catalog.word.length > pageSize && <div className="form-actions">
              <button type="button" className="button secondary" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Anterior</button>
              <button type="button" className="button secondary" disabled={(page + 1) * pageSize >= catalog.word.length}
                onClick={() => setPage(value => value + 1)}>Próxima</button>
            </div>}
          </>}
    </div>
  </section>;
}
