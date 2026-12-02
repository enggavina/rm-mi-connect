'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { reportCategories, type ReportBinding, type ReportSources, type ReportTemplateDetail } from '@/server/reports/authoring';
import { WordSourceEditor } from './word-source-editor';
import { WordFormOccurrences, type WordFormSource, type WordOccurrence } from './word-form-occurrences';

type Link = { field: string; cell?: { row: number; column: number }; column?: number;
  as?: 'text' | 'number' | 'image'; width_mm?: number; first_line?: boolean };
type Mapping = Record<string, Link | null>;
type Draft = { revision: number; source_version: number; spec: { file: string; fields: string[]; mapping: Mapping } };
type Preview = { status: 'previa'; geracao: string; docx: string; pdf: string; previa_pdf: string };
type PreviewSources = { fontes_formularios: WordFormSource[]; occurrences: WordOccurrence[] };
type Proposal = { vinculos_sugeridos: Mapping; tags: { tag: string; status: string; motivo?: string }[] };
const endpoint = '/api/reports/templates/word';

async function send<T>(body: object) {
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return parse<T>(response);
}

async function parse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? 'Não foi possível salvar ou consultar o modelo Word.');
  return data;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo Word.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string' || !reader.result.includes(',')) reject(new Error('Arquivo Word inválido.'));
      else resolve(reader.result.slice(reader.result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}

function validWord(file: FormDataEntryValue | null): file is File {
  return file instanceof File && file.size > 0 && file.size <= 12 * 1024 * 1024 && file.name.toLowerCase().endsWith('.docx');
}

export function CreateWordTemplate() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const request = useRef<{ id: string; fingerprint: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const file = values.get('word');
    if (!validWord(file)) { setFailure('Selecione um arquivo .docx de até 12 MiB.'); return; }
    const title = String(values.get('title') ?? '').trim();
    const category = String(values.get('category') ?? 'outro');
    const fingerprint = JSON.stringify([title, category, file.name, file.size, file.lastModified]);
    if (request.current?.fingerprint !== fingerprint) request.current = { id: crypto.randomUUID(), fingerprint };
    setBusy(true); setFailure('');
    try {
      const result = await send<{ id: string }>({ operation: 'create', id: request.current.id, title, category,
        nome: file.name, conteudo_base64: await readBase64(file) });
      router.push(`/modelos-relatorio/${result.id}`);
      router.refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Não foi possível criar o modelo Word.');
    } finally { setBusy(false); }
  }
  return <form onSubmit={submit}>
    <div className="field"><label htmlFor="create-word-title">Nome do modelo</label>
      <input id="create-word-title" name="title" required maxLength={160} /></div>
    <div className="field"><label htmlFor="create-word-category">Categoria</label>
      <select id="create-word-category" name="category" defaultValue="ensaios">
        {Object.entries(reportCategories).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></div>
    <div className="field"><label htmlFor="create-word-file">Arquivo Word original</label>
      <input id="create-word-file" name="word" type="file" accept=".docx" required /></div>
    <button className="button" disabled={busy}>{busy ? 'Criando…' : 'Criar rascunho Word'}</button>
    {failure && <p className="notice error" role="alert">{failure}</p>}
  </form>;
}

export function WordTemplateEditor({ model, sources }: { model: ReportTemplateDetail; sources: ReportSources }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [bindings, setBindings] = useState<ReportBinding[]>([]);
  const [links, setLinks] = useState<Mapping>({});
  const [proposal, setProposal] = useState<Proposal['tags']>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [os, setOs] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewSources, setPreviewSources] = useState<PreviewSources | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<{ field: string; label: string; message: string }[]>([]);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState('');
  const sourceVersion = draft?.source_version;
  const complete = !!draft && draft.spec.fields.every(tag => Object.hasOwn(draft.spec.mapping, tag))
    && Object.values(draft.spec.mapping).some(Boolean);

  function resetPreview() {
    setPreviewSources(null);
    setChosen({});
    setPreview(null);
    setPending([]);
  }

  function loadDraft(result: Draft | null) {
    setDraft(result);
    setLinks({});
    setProposal([]);
    resetPreview();
  }

  useEffect(() => {
    const controller = new AbortController();
    setBusy('load');
    void fetch(`${endpoint}?${new URLSearchParams({ modelo: model.id })}`, { signal: controller.signal, cache: 'no-store' })
      .then(parse<{ draft: Draft | null }>).then(result => {
        if (!controller.signal.aborted) loadDraft(result.draft);
      }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(''); });
    return () => controller.abort();
  }, [model.id]);

  useEffect(() => {
    if (!sourceVersion) return;
    const controller = new AbortController();
    setBindings([]);
    setTypes(model.assignments.filter(item => item.version === sourceVersion).map(item => item.type_id));
    const query = new URLSearchParams({ modelo: model.id, fonte: String(sourceVersion) });
    void fetch(`${endpoint}?${query}`, { signal: controller.signal, cache: 'no-store' })
      .then(parse<{ fontes: { definition: { bindings: ReportBinding[] } } }>).then(result => {
        if (!controller.signal.aborted) setBindings(result.fontes.definition.bindings);
      }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [model.id, model.assignments, sourceVersion]);

  async function run(operation: string, action: () => Promise<void>) {
    setBusy(operation); setError(''); setStatus('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível concluir o pedido.'); }
    finally { setBusy(''); }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const file = values.get('word');
    if (!validWord(file)) {
      setError('Selecione um arquivo .docx de até 12 MiB.');
      return;
    }
    void run('upload', async () => {
      const result = await send<{ draft: Draft }>({ operation: 'upload', modelo: model.id, versao_fontes: Number(values.get('source')),
        revisao: draft?.revision ?? 0, nome: file.name, conteudo_base64: await readBase64(file) });
      loadDraft(result.draft);
      setStatus('Word salvo como rascunho.');
    });
  }

  function update(tag: string, link: Link | null) {
    setLinks(previous => ({ ...previous, [tag]: link }));
    setPreview(null);
  }
  function selectedLink(tag: string) {
    return Object.hasOwn(links, tag) ? links[tag] : draft?.spec.mapping[tag];
  }
  const canPreview = !busy && complete && !Object.keys(links).length && !!os.trim() && !!types.length;

  return <section className="panel" aria-labelledby="word-draft-title">
    <div className="panel-header"><h2 id="word-draft-title">Modelo Word</h2></div>
    <div className="panel-content">
      {error && <p className="notice error" role="alert">{error}</p>}
      {status && <p className="notice" role="status">{status}</p>}
      {model.versions.length ? <form onSubmit={upload}>
        <div className="field"><label htmlFor="word-upload">Arquivo Word original</label>
          <input type="file" accept=".docx" id="word-upload" name="word" required /></div>
        <div className="field"><label htmlFor="word-source-version">Versão das fontes</label>
          <select id="word-source-version" name="source" defaultValue={draft?.source_version ?? model.versions[0].version}>
            {model.versions.map(version => <option key={version.version} value={version.version}>Versão {version.version}</option>)}
          </select></div>
        <button className="button" disabled={!!busy}>{busy === 'upload' ? 'Carregando…' : 'Salvar Word como rascunho'}</button>
      </form> : <p>Publique uma versão das fontes do modelo para preparar os vínculos do Word.</p>}
      {draft && <>
        <h3>{draft.spec.file}</h3>
        <p>Rascunho {draft.revision} · fontes v{draft.source_version}</p>
        <WordSourceEditor key={model.revision} model={model} sources={sources} tags={draft.spec.fields} busy={!!busy}
          onSave={authoring => void run('sources', async () => {
            const result = await send<{ draft: Draft }>({ operation: 'configure_sources', model: model.id, revision: draft.revision,
              source_revision: model.revision, authoring });
            loadDraft(result.draft);
            setStatus('Fontes salvas. Revise os vínculos do Word.');
            router.refresh();
          })} />
        <button type="button" className="button secondary" disabled={!!busy} onClick={() => void run('suggest', async () => {
          const suggestion = await send<Proposal>({ operation: 'suggest', model: model.id, revision: draft.revision });
          setProposal(suggestion.tags);
          setLinks(previous => ({ ...suggestion.vinculos_sugeridos, ...previous }));
          setPreview(null);
        })}>Sugerir vínculos por tag</button>
        <div className="table-scroll"><table className="data-table">
          <thead><tr><th>Tag do Word</th><th>Campo da versão das fontes</th><th>Posição na tabela</th></tr></thead>
          <tbody>{draft.spec.fields.map(tag => {
            const link = selectedLink(tag);
            const suggestions = proposal.find(item => item.tag === tag);
            const origin = bindings.find(binding => binding.field === link?.field);
            const table = origin && ['measurements', 'gallery', 'comparison'].includes(origin.kind);
            return <tr key={tag}><th scope="row">{tag}
              {suggestions && ['ambiguo', 'revisar'].includes(suggestions.status) &&
                <span className="table-subtitle">{suggestions.motivo ?? 'Há mais de um vínculo sugerido.'}</span>}
            </th><td><select aria-label={`Vínculo da tag ${tag}`} disabled={!!busy || !bindings.length}
              value={link === null ? '__dispensar' : link?.field ?? '__vazio'} onChange={event => {
                const field = event.target.value;
                if (field === '__dispensar') update(tag, null);
                else if (field !== '__vazio') update(tag, { field, ...(bindings.find(item => item.field === field)?.kind === 'photo' ? { as: 'image' } : {}) });
              }}>
              <option value="__vazio" disabled>Selecione a fonte</option><option value="__dispensar">Dispensar campo</option>
              {bindings.map(binding => {
                const source = 'formId' in binding && sources.forms.find(item => item.form_id === binding.formId && item.cell_id === binding.cellId);
                return <option key={binding.field} value={binding.field}>{binding.field}{source ? ` · ${source.cell_name} · ${source.form_title}` : ''}</option>;
              })}
            </select></td><td>{table && link && <>
              <label>Linha<input type="number" min={1} max={250} disabled={!!busy} value={link.cell ? link.cell.row + 1 : ''}
                onChange={event => {
                  const row = event.currentTarget.valueAsNumber;
                  if (Number.isNaN(row)) {
                    const { cell, ...plain } = link;
                    update(tag, { ...plain, ...(cell ? { column: cell.column } : {}) });
                  } else if (row >= 1 && row <= 250) {
                    const { column, ...plain } = link;
                    update(tag, { ...plain, cell: { row: row - 1, column: link.cell?.column ?? column ?? 0 } });
                  }
                }} /></label>
              <label>Coluna<input type="number" min={1} max={12} disabled={!!busy}
                value={link.cell ? link.cell.column + 1 : link.column !== undefined ? link.column + 1 : ''}
                onChange={event => {
                  const number = event.currentTarget.valueAsNumber;
                  if (Number.isNaN(number)) {
                    const { cell, column, ...plain } = link;
                    update(tag, plain);
                  } else if (number >= 1 && number <= 12) update(tag,
                    link.cell ? { ...link, cell: { ...link.cell, column: number - 1 } } : { ...link, column: number - 1 });
                }} /></label>
            </>}</td></tr>;
          })}</tbody>
        </table></div>
        <button type="button" className="button" disabled={!!busy || !Object.keys(links).length} onClick={() => void run('map', async () => {
          const result = await send<{ draft: Draft }>({ operation: 'map', model: model.id, revision: draft.revision, links });
          loadDraft(result.draft);
          setStatus('Vínculos salvos.');
        })}>Salvar vínculos</button>
        <h3>Prévia e publicação</h3>
        <div className="field"><label htmlFor="word-preview-os">Número da OS para prévia</label>
          <input id="word-preview-os" value={os} maxLength={80} disabled={!!busy}
            onChange={event => { setOs(event.target.value); resetPreview(); }} /></div>
        <fieldset><legend>Tipos de equipamento</legend>
          {sources.types.map(type => <label key={type.id}>
            <input type="checkbox" checked={types.includes(type.id)} disabled={!!busy} onChange={event => {
              setTypes(previous => event.target.checked ? [...previous, type.id] : previous.filter(id => id !== type.id));
              resetPreview();
            }} /> {type.name}
          </label>)}
          {!sources.types.length && <p>Nenhum tipo de equipamento disponível nesta oficina.</p>}
        </fieldset>
        <button type="button" className="button secondary" disabled={!canPreview}
          onClick={() => void run('preview_sources', async () => {
            const result = await send<PreviewSources>({ operation: 'preview_sources', model: model.id, revision: draft.revision, os, types });
            setPreviewSources(result);
            if (!result.fontes_formularios.length) setStatus('Este modelo não usa fontes de formulário.');
          })}>{busy === 'preview_sources' ? 'Consultando envios…' : 'Consultar envios da OS'}</button>
        {previewSources && <WordFormOccurrences sources={previewSources.fontes_formularios} occurrences={previewSources.occurrences}
          chosen={chosen} disabled={!!busy} onChange={(key, id) => {
            setChosen(previous => ({ ...previous, [key]: id }));
            setPreview(null); setPending([]);
          }} />}
        <button type="button" className="button secondary" disabled={!canPreview}
          onClick={() => void run('preview', async () => {
            const records = Object.values(chosen).filter(Boolean);
            const result = await send<Preview | { status: 'pendente'; pendencias: typeof pending }>({
              operation: 'preview', model: model.id, revision: draft.revision, os, types, ...(records.length ? { records } : {}),
            });
            setPreview(result.status === 'previa' ? result : null);
            setPending(result.status === 'pendente' ? result.pendencias : []);
          })}>{busy === 'preview' ? 'Gerando prévia…' : 'Gerar prévia Word'}</button>
        {!!pending.length && <ul>{pending.map((item, index) => <li key={`${item.field}:${index}`}>{item.label} · {item.message}</li>)}</ul>}
        {preview && <>
          <p><a className="text-link" href={preview.docx}>Baixar prévia Word</a>{' · '}
            <a className="text-link" href={preview.pdf}>Baixar PDF</a>{' · '}
            <a className="text-link" href={preview.previa_pdf} target="_blank" rel="noreferrer">Abrir prévia PDF</a></p>
          <iframe title="Prévia PDF do rascunho Word" src={preview.previa_pdf} width="100%" height={560} />
          <button type="button" className="button" disabled={!!busy || !types.length} onClick={() => void run('publish', async () => {
            const result = await send<{ word: { version: number } }>({
              operation: 'publish', model: model.id, revision: draft.revision, generation: preview.geracao, types, confirm: true,
            });
            setPreview(null);
            setStatus(`Word v${result.word.version} publicado para os tipos selecionados.`);
          })}>Publicar versão Word</button>
        </>}
      </>}
    </div>
  </section>;
}
