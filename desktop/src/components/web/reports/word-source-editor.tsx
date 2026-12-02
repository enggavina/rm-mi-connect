'use client';

import { useState } from 'react';
import type { ReportAuthoring, ReportSources, ReportTemplateDetail } from '@/server/reports/authoring';
import { ReportFieldEditor } from './report-field-editor';
import { configureBlock } from './report-template-editor';
import type { ReportLayoutBlock } from './report-layout-editor';

const kinds = { text: 'Texto ou medição', image: 'Foto', table: 'Tabela ou galeria' } as const;
type Kind = keyof typeof kinds;

export function WordSourceEditor({ model, sources, tags, busy, onSave }: {
  model: ReportTemplateDetail; sources: ReportSources; tags: string[]; busy: boolean;
  onSave: (definition: ReportAuthoring) => void;
}) {
  const [draft, setDraft] = useState(model.draft);
  const [active, setActive] = useState('');
  const [tag, setTag] = useState('');
  const [kind, setKind] = useState<Kind>('text');
  const [dirty, setDirty] = useState(false);
  const layout = draft.definition.layout;
  const blocks = layout.schemas.flat();
  const names = blocks.map(block => block.name);
  const selected = blocks.find(block => block.name === active);
  const available = tags.filter(item => !names.includes(item));

  function edit(definition: ReportAuthoring) {
    setDraft(definition);
    setDirty(true);
  }

  function addField() {
    if (!tag || !available.includes(tag) || blocks.length >= 120) return;
    const height = kind === 'text' ? 10 : 45;
    const [top, right, bottom, left] = layout.basePdf.padding;
    const pages = layout.schemas;
    const last = pages[pages.length - 1];
    const y = last.reduce((max, block) => Math.max(max, block.position.y + block.height + 3), top);
    const fits = y + height <= layout.basePdf.height - bottom;
    if (!fits && pages.length >= 20) return;
    const block: ReportLayoutBlock = {
      name: tag, type: kind, height, width: Math.min(150, layout.basePdf.width - left - right),
      position: { x: left, y: fits ? y : top }, content: kind === 'table' ? '[]' : '',
      ...(kind === 'table' ? { head: ['Registro', 'Valor'], headWidthPercentages: [50, 50] } : {}),
    };
    const schemas = fits ? [...pages.slice(0, -1), [...last, block]] : [...pages, [block]];
    edit({ ...draft, definition: { ...draft.definition, layout: { ...layout, schemas } } });
    setActive(tag);
    setTag('');
  }

  return <details>
    <summary>Configurar fontes e regras do Word</summary>
    <div className="form-actions">
      <label>Tag para criar um campo<select value={tag} disabled={busy} onChange={event => setTag(event.target.value)}>
        <option value="">Selecione uma tag</option>
        {available.map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>Tipo de campo<select value={kind} disabled={busy} onChange={event => setKind(event.target.value as Kind)}>
        {Object.entries(kinds).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <button type="button" className="button secondary" onClick={addField} disabled={busy || !tag}>Adicionar campo</button>
    </div>
    <div className="field"><label htmlFor="word-field-source">Campo para configurar</label>
      <select id="word-field-source" value={active} disabled={busy} onChange={event => setActive(event.target.value)}>
        <option value="">Selecione um campo</option>
        {names.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    </div>
    {selected && <fieldset disabled={busy}>
      <legend>{selected.name}</legend>
      <ReportFieldEditor key={selected.name} block={selected} sources={sources} names={names}
        binding={draft.bindings.find(binding => binding.field === selected.name)}
        condition={draft.definition.conditions.find(rule => rule.field === selected.name)}
        onBind={(binding, columns) => {
          const bindings = draft.bindings.filter(item => item.field !== selected.name);
          if (binding) bindings.push(binding);
          const schemas = layout.schemas.map(page => page.map(block => block.name === active
            ? configureBlock(block, binding, columns, block.photoGrid) : block));
          edit({ bindings, definition: { ...draft.definition, layout: { ...layout, schemas } } });
        }} onRule={rule => edit({ ...draft, definition: { ...draft.definition,
          conditions: [...draft.definition.conditions.filter(item => item.field !== selected.name), ...(rule ? [rule] : [])] } })} />
    </fieldset>}
    <button type="button" className="button" disabled={busy || !dirty} onClick={() => onSave(draft)}>Salvar fontes do Word</button>
  </details>;
}
