'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { ReportAuthoring, ReportBinding, ReportCatalogCommand, ReportSources, ReportTemplateDetail } from '@/server/reports/authoring';
import type { ReportDefinition } from '@/server/reports/definition';
import { ReportFieldEditor } from './report-field-editor';
import { ReportLayoutEditor, type ReportLayoutBlock } from './report-layout-editor';
import { sendReportCommand } from './report-catalog-client';
import s from './report-designer.module.css';

const tableFormats = {
  measurements: { head: ['Medição', 'Valor', 'Unidade'], widths: [50, 30, 20], photos: [] },
  checklist: { head: ['Item', 'Resposta', 'Observação'], widths: [40, 22, 38], photos: [] },
  gallery: { head: ['Registro e legenda', 'Imagem'], widths: [51, 49], photos: [1] },
  comparison: { head: ['Ponto e legendas', 'Antes', 'Depois'], widths: [42, 29, 29], photos: [1, 2] },
};

export function configureBlock(block: ReportLayoutBlock, binding: ReportBinding | null, columns?: string[], photoGrid?: boolean): ReportLayoutBlock {
  const gridEnabled = binding?.kind === 'gallery' && photoGrid === true;
  const height = gridEnabled && !block.photoGrid ? Math.max(block.height, 66) : block.height;
  block = { ...block, height, photoGrid: gridEnabled ? true : undefined };
  if (!binding) return block;
  if (binding.kind !== 'measurements' && binding.kind !== 'gallery' && binding.kind !== 'comparison') {
    return { ...block, readOnly: false };
  }
  if (binding.kind === 'measurements' && binding.formRows && columns) {
    const widths = Array.isArray(block.headWidthPercentages) && block.headWidthPercentages.length === columns.length
      ? block.headWidthPercentages : columns.map(() => 100 / columns.length);
    return { ...block, readOnly: false, content: '[]', head: columns, headWidthPercentages: widths, columnStyles: {} };
  }
  const { head, widths, photos } = tableFormats[binding.kind === 'measurements' && binding.checklistRows ? 'checklist' : binding.kind];
  return { ...block, readOnly: false, content: '[]', head, headWidthPercentages: widths,
    columnStyles: { cellType: Object.fromEntries(photos.map(i => [i, 'image'])), imageHeight: Object.fromEntries(photos.map(i => [i, 43])) } };
}

export function ReportTemplateEditor({ model, sources }: { model: ReportTemplateDetail; sources: ReportSources }) {
  const router = useRouter();
  const [title, setTitle] = useState(model.title);
  const [draft, setDraft] = useState(model.draft);
  const [revision, setRevision] = useState(model.revision);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [pdf, setPdf] = useState<string>();
  const names = draft.definition.layout.schemas.flat().map(block => block.name);

  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf); }, [pdf]);

  function changeDraft(next: ReportAuthoring) {
    setDraft(next);
    setDirty(true);
    setPdf(undefined);
  }

  function changeLayout(definition: ReportDefinition, renamed?: { from: string; to: string }) {
    const current = new Set(definition.layout.schemas.flat().map(block => block.name));
    const updated = draft.bindings.map(binding => binding.field === renamed?.from ? { ...binding, field: renamed.to } : binding);
    changeDraft({ definition, bindings: updated.filter(binding => current.has(binding.field)) });
  }

  function bind(name: string, value: ReportBinding | null, columns?: string[], photoGrid?: boolean) {
    const bindings = draft.bindings.filter(item => item.field !== name);
    if (value) bindings.push(value);
    const layout = draft.definition.layout;
    const schemas = layout.schemas.map(page => page.map(block => block.name === name ? configureBlock(block, value, columns, photoGrid) : block));
    changeDraft({ definition: { ...draft.definition, layout: { ...layout, schemas } }, bindings });
  }

  async function execute(command: ReportCatalogCommand, message: string) {
    setPending(true);
    setStatus(undefined);
    try {
      const result = await sendReportCommand(command);
      if (command.operation === 'save' && result.revision) {
        setRevision(result.revision);
        setDirty(false);
      }
      setStatus({ text: command.operation === 'publish' && result.version ? `Versão ${result.version} publicada.` : message });
      router.refresh();
    } catch (error) { setStatus({ text: error instanceof Error ? error.message : 'Não foi possível concluir.', error: true }); }
    finally { setPending(false); }
  }

  async function preview() {
    setPending(true);
    setStatus(undefined);
    setPdf(undefined);
    try {
      const response = await fetch('/api/reports/templates/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Não foi possível gerar a prévia.');
      setPdf(URL.createObjectURL(await response.blob()));
    } catch (error) { setStatus({ text: error instanceof Error ? error.message : 'Não foi possível gerar a prévia.', error: true }); }
    finally { setPending(false); }
  }

  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void execute({ operation: 'assign', id: model.id, typeId: String(data.get('typeId')), version: Number(data.get('version')) }, 'Modelo atribuído ao tipo de equipamento.');
  }

  return <>
    <section className={`panel ${s.panel}`} aria-label="Editor do template">
      <label className={s.titleField}>Nome do modelo<input disabled={pending} value={title} maxLength={160} onChange={event => { setTitle(event.target.value); setDirty(true); }} /></label>
      <div className={s.actions}>
        <button type="button" className="button secondary" disabled={pending || !title.trim()}
          onClick={() => void execute({ operation: 'save', id: model.id, title, revision, draft }, 'Rascunho salvo.')}>Salvar rascunho</button>
        <button type="button" className="button secondary" disabled={pending} onClick={() => void preview()}>Gerar prévia PDF</button>
        {pdf && <a className="button secondary" href={pdf} target="_blank" rel="noopener noreferrer">Ver prévia</a>}
        <button type="button" className="button" disabled={dirty || pending || !names.length}
          onClick={() => void execute({ operation: 'publish', id: model.id, revision }, 'Modelo publicado.')}>Publicar versão</button>
        {dirty && <span>Alterações no rascunho</span>}
      </div>
      {status && <p className={s.status} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
      <div inert={pending}><ReportLayoutEditor value={draft.definition} onChange={changeLayout} fieldEditor={block => <ReportFieldEditor
        block={block} binding={draft.bindings.find(binding => binding.field === block.name)} names={names} sources={sources}
        condition={draft.definition.conditions.find(condition => condition.field === block.name)}
        onBind={(value, columns, photoGrid) => bind(block.name, value, columns, photoGrid)}
        onRule={rule => changeDraft({ ...draft, definition: { ...draft.definition,
          conditions: [...draft.definition.conditions.filter(condition => condition.field !== block.name), ...(rule ? [rule] : [])] } })} />} /></div>
    </section>
    <section className={`panel ${s.panel}`} aria-label="Versões e atribuições">
      <h2>Versões publicadas</h2>
      {model.versions.length ? <ul>{model.versions.map(item => <li key={item.version}>
        <a href={`/api/reports/templates/${model.id}/versoes/${item.version}`} target="_blank" rel="noopener noreferrer">Versão {item.version} · {item.title}</a>
      </li>)}</ul> : <p>Publique o rascunho para atribuir o modelo.</p>}
      <h2>Tipos de equipamento</h2>
      {model.assignments.length ? <ul>{model.assignments.map(item => <li key={item.type_id}>
        {item.name} · Versão {item.version} <button type="button" className="button small secondary" disabled={pending}
          onClick={() => void execute({ operation: 'unassign', id: model.id, typeId: item.type_id, version: item.version }, 'Vínculo removido.')}>Remover vínculo</button>
      </li>)}</ul> : <p>Nenhum tipo de equipamento vinculado.</p>}
      {!!model.versions.length && <form className={s.catalogForm} onSubmit={assign}>
        <label>Tipo de equipamento<select name="typeId" required><option value="">Selecione</option>
          {sources.types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
        </select></label>
        <label>Versão publicada<select name="version" required>
          {model.versions.map(item => <option key={item.version} value={item.version}>Versão {item.version}</option>)}
        </select></label>
        <button className="button" disabled={pending}>Atribuir modelo</button>
      </form>}
    </section>
  </>;
}
