'use client';

import { useEffect, useRef, useState } from 'react';
import type { DossierSelection } from '@/server/reports/project-dossier-data';
import type { DossierIndexEntry } from '@/server/reports/project-dossier-pdf';

type Item = DossierSelection[number] & { title: string; kind: DossierIndexEntry['kind']; revision: number | null; model_version: number | null };
type Check = {
  digest: string | null; index: DossierIndexEntry[]; totalPages: number | null;
  pending: { id: string; source: Item['source']; title: string; message: string }[];
};
const kinds = { laudo: 'Laudo', ensaio: 'Ensaios', fotos: 'Fotos', comparativo: 'Antes e depois', anexo: 'Anexo' };
const key = (item: { source: string; id: string }) => `${item.source}:${item.id}`;

async function load(endpoint: string, signal: AbortSignal, data?: object) {
  const response = await fetch(endpoint, { signal, cache: 'no-store', ...(data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {}) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Não foi possível preparar o dossiê.');
  return body;
}

export function ProjectDossierPanel({ projectId, onQueued, refresh = 0 }: { projectId: string; onQueued: () => void; refresh?: number }) {
  const endpoint = `/api/reports/projects/${projectId}/dossier`;
  const [sources, setSources] = useState<Item[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [ordered, setOrdered] = useState<Item[]>([]);
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState<'' | 'check' | 'issue'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const operation = useRef<AbortController | null>(null);
  const frozenRequest = useRef<{ digest: string; requestId: string } | null>(null);
  const available = sources?.filter(item => ordered.every(selected => key(selected) !== key(item))) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    void load(endpoint, controller.signal).then((body: { sources: Item[] }) => {
      if (!controller.signal.aborted) setSources(body.sources);
    }).catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [endpoint, reload, refresh]);
  useEffect(() => () => operation.current?.abort(), []);

  function update(next: Item[]) {
    setOrdered(next);
    setCheck(null);
    setNotice('');
    setError('');
  }

  function move(index: number, offset: number) {
    const next = [...ordered];
    const destination = index + offset;
    if (destination < 0 || destination >= next.length) return;
    [next[index], next[destination]] = [next[destination], next[index]];
    update(next);
  }

  function add() {
    const source = available.find(item => key(item) === chosen);
    if (!source || ordered.length >= 60) return;
    update([...ordered, source]);
    setChosen('');
  }

  function reloadSources() {
    setSources(null);
    setChosen('');
    update([]);
    setReload(count => count + 1);
  }

  async function submit(kind: 'check' | 'issue') {
    if (operation.current || !ordered.length || (kind === 'issue' && !check?.digest)) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(kind);
    setError('');
    setNotice('');
    if (kind === 'check') setCheck(null);
    try {
      const selection = ordered.map(({ id, source, updated_at }) => ({ id, source, updated_at }));
      if (kind === 'check') {
        const result = await load(endpoint, controller.signal, { operation: kind, selection }) as Check;
        if (!controller.signal.aborted) setCheck(result);
      } else if (check?.digest) {
        const digest = check.digest;
        if (frozenRequest.current?.digest !== digest) frozenRequest.current = { digest, requestId: crypto.randomUUID() };
        await load(endpoint, controller.signal, { operation: kind, selection, ...frozenRequest.current });
        if (controller.signal.aborted) return;
        frozenRequest.current = null;
        update([]);
        setNotice('O dossiê entrou na fila. O PDF ficará disponível no histórico de emissões.');
        onQueued();
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Não foi possível preparar o dossiê.');
    } finally {
      operation.current = null;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  return <section className="panel" aria-labelledby="project-dossier-title">
    <div className="panel-header"><div><h2 id="project-dossier-title">Dossiê final da OS</h2>
      <p>Escolha os documentos e organize a sequência do PDF com capa e índice.</p></div></div>
    <div className="panel-content">
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {!sources && !error && <p role="status">Consultando documentos da OS…</p>}
      {sources?.length === 0 && <p>Os relatórios emitidos, fotos e anexos da OS serão exibidos aqui.</p>}
      {!!sources?.length && <div className="field">
        <label htmlFor="dossier-source">Documento ou foto</label>
        <select id="dossier-source" value={chosen} disabled={!!busy || !available.length} onChange={event => setChosen(event.target.value)}>
          <option value="">Selecione uma fonte</option>
          {available.map(item => <option key={key(item)} value={key(item)}>{kinds[item.kind]} · {item.title}
            {item.revision ? ` · revisão ${item.revision}` : ''}</option>)}
        </select>
      </div>}
      <div className="form-actions">
        {!!sources?.length && <button type="button" className="button secondary" onClick={add}
          disabled={!chosen || ordered.length >= 60 || !!busy}>Adicionar ao dossiê</button>}
        <button type="button" className="button secondary" onClick={reloadSources} disabled={!!busy}>Atualizar fontes</button>
      </div>
      {!!ordered.length && <>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Ordem</th><th>Documento</th><th>Ações</th></tr></thead>
          <tbody>{ordered.map((item, index) => <tr key={key(item)}>
            <td>{index + 1}</td><td><strong>{item.title}</strong><span className="table-subtitle">{kinds[item.kind]}</span></td>
            <td><div className="form-actions">
              <button type="button" className="button small secondary" disabled={!!busy || index === 0} onClick={() => move(index, -1)}
                aria-label={`Subir ${item.title}`}>Subir</button>
              <button type="button" className="button small secondary" disabled={!!busy || index === ordered.length - 1} onClick={() => move(index, 1)}
                aria-label={`Descer ${item.title}`}>Descer</button>
              <button type="button" className="button small secondary" disabled={!!busy} onClick={() => update(ordered.filter(source => key(source) !== key(item)))}
                aria-label={`Remover ${item.title}`}>Remover</button>
            </div></td>
          </tr>)}</tbody>
        </table></div>
        <div className="form-actions">
          <button type="button" className="button" disabled={!!busy} onClick={() => void submit('check')}>
            {busy === 'check' ? 'Conferindo composição…' : 'Conferir dossiê'}
          </button>
          {check?.digest && <button type="button" className="button" disabled={!!busy} onClick={() => void submit('issue')}>
            {busy === 'issue' ? 'Registrando dossiê…' : 'Emitir dossiê'}
          </button>}
        </div>
      </>}
      {!!check?.pending.length && <ul className="notice">{check.pending.map(item => <li key={key(item)}>
        {item.title}. {item.message} <a className="text-link" href={`/projetos/${projectId}?tab=${item.source === 'photo' ? 'fotos' : 'documentos'}`}>Ver origem</a>
      </li>)}</ul>}
      {check?.totalPages && <div aria-live="polite">
        <h3>Índice previsto · {check.totalPages} páginas</h3>
        <div className="table-scroll"><table className="data-table"><thead><tr><th>Documento</th><th>Páginas no PDF</th></tr></thead>
          <tbody>{check.index.map(item => <tr key={item.id}><td>{item.title}</td>
            <td>{item.pages === 1 ? item.firstPage : `${item.firstPage} a ${item.firstPage + item.pages - 1}`}</td></tr>)}</tbody>
        </table></div>
      </div>}
    </div>
  </section>;
}
