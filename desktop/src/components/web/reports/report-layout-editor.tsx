'use client';

import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { ReportDefinition } from '@/server/reports/definition';
import s from './report-designer.module.css';

export type ReportLayoutBlock = ReportDefinition['layout']['schemas'][number][number];
type Block = ReportLayoutBlock;
type Geometry = { x: number; y: number; width: number; height: number };
const types = { text: 'Texto', image: 'Imagem', table: 'Tabela' } as const;
const raster = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/;

function geometry(block: Block): Geometry {
  return { ...block.position, width: block.width, height: block.height };
}

function clamp(value: number, maximum: number, minimum = 0) {
  return Math.round(Math.min(maximum, Math.max(minimum, value)) * 10) / 10;
}

function renderBlock(block: Block) {
  const content = typeof block.content === 'string' ? block.content : '';
  if (block.type === 'image') return raster.test(content) ? <img src={content} alt={block.name} /> : <span className={s.placeholder}>{block.name}</span>;
  if (block.type !== 'table') return content || <span className={s.placeholder}>{block.name}</span>;
  if (block.photoGrid) return <span className={s.placeholder}>Duas fotos por linha</span>;

  const headers = Array.isArray(block.head) ? block.head.map(String) : [];
  let rows: string[][] = [];
  try { rows = JSON.parse(content || '[]'); } catch { /* A draft can contain a partially edited table. */ }
  const imageTypes = (block.columnStyles as { cellType?: Record<string, string> } | undefined)?.cellType;
  return <table className={s.tablePreview}><thead><tr>{headers.map((head, i) => <th key={i}>{head}</th>)}</tr></thead>
    <tbody>{rows.slice(0, 2).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, index) => <td key={index}>
      {imageTypes?.[index] === 'image' ? (raster.test(cell) ? <img src={cell} alt="" /> : '—') : cell}
    </td>)}</tr>)}</tbody></table>;
}

export function ReportLayoutEditor({ value, onChange, fieldEditor }: {
  value: ReportDefinition;
  onChange: (definition: ReportDefinition, renamed?: { from: string; to: string }) => void;
  fieldEditor?: (block: Block) => React.ReactNode;
}) {
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedName, setSelectedName] = useState<string>();
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; startX: number; startY: number; mmX: number; mmY: number;
    block: string; size: Geometry; mode: 'move' | 'resize' } | null>(null);
  const { basePdf, schemas } = value.layout;
  const blocks = schemas[pageIndex] ?? [];
  const selected = blocks.find(block => block.name === selectedName);

  function updatePage(page: Block[], conditions = value.conditions, renamed?: { from: string; to: string }) {
    onChange({ ...value, conditions, layout: { ...value.layout, schemas: schemas.map((row, i) => i === pageIndex ? page : row) } }, renamed);
  }

  function patch(name: string, changes: Partial<Block>) {
    updatePage(blocks.map(block => block.name === name ? { ...block, ...changes } : block));
  }

  function place(name: string, size: Geometry) {
    const width = clamp(size.width, basePdf.width, 5);
    const height = clamp(size.height, basePdf.height, 4);
    patch(name, { width, height, position: { x: clamp(size.x, basePdf.width - width), y: clamp(size.y, basePdf.height - height) } });
  }

  function startDrag(event: PointerEvent<HTMLElement>, block: Block, mode: 'move' | 'resize') {
    if (event.button !== 0 || !canvas.current) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = canvas.current.getBoundingClientRect();
    setSelectedName(block.name);
    drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, mmX: basePdf.width / rect.width,
      mmY: basePdf.height / rect.height, block: block.name, size: geometry(block), mode };
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    const dx = (event.clientX - current.startX) * current.mmX;
    const dy = (event.clientY - current.startY) * current.mmY;
    const { size } = current;
    const next = current.mode === 'move' ? { ...size, x: size.x + dx, y: size.y + dy }
      : { ...size, width: Math.min(size.width + dx, basePdf.width - size.x), height: Math.min(size.height + dy, basePdf.height - size.y) };
    place(current.block, next);
  }

  function addBlock(type: keyof typeof types) {
    const names = new Set(schemas.flat().map(block => block.name));
    let index = 1;
    while (names.has(`${types[type]} ${index}`)) index += 1;
    const name = `${types[type]} ${index}`;
    const width = Math.min(basePdf.width - 30, type === 'text' ? 100 : 160);
    const height = type === 'text' ? 10 : 34;
    const lastY = blocks.reduce((max, block) => Math.max(max, block.position.y + block.height), 15);
    const base = { name, type, position: { x: 15, y: clamp(lastY + 5, basePdf.height - height) }, width, height };
    const block = type === 'text' ? { ...base, content: 'Novo texto', fontSize: 12, fontName: 'Roboto' }
      : type === 'image' ? { ...base, content: '' }
      : { ...base, content: '[]', head: ['Registro', 'Valor'], headWidthPercentages: [50, 50], showHead: true, repeatHead: true,
        headStyles: { fontName: 'Roboto', backgroundColor: '#142337', fontColor: '#ffffff', fontSize: 10, padding: [2, 2, 2, 2] },
        bodyStyles: { fontName: 'Roboto', fontColor: '#142337', fontSize: 10, padding: [2, 2, 2, 2] }, tableStyles: {} };
    updatePage([...blocks, block]);
    setSelectedName(name);
  }

  function renameBlock(block: Block, name: string) {
    if (!name.trim() || schemas.flat().some(candidate => candidate.name === name && candidate !== block)) return;
    updatePage(blocks.map(candidate => candidate === block ? { ...candidate, name } : candidate), value.conditions.map(rule => ({
      ...rule, source: rule.source === block.name ? name : rule.source, field: rule.field === block.name ? name : rule.field,
    })), { from: block.name, to: name });
    setSelectedName(name);
  }

  function addPage() {
    onChange({ ...value, layout: { ...value.layout, schemas: [...schemas, []] } });
    setPageIndex(schemas.length);
    setSelectedName(undefined);
  }

  return <div className={s.studio}>
    <div className={s.toolbar} aria-label="Blocos do relatório">
      {Object.entries(types).map(([type, title]) => <button key={type} type="button" className="button small secondary"
        disabled={blocks.length >= 120} onClick={() => addBlock(type as keyof typeof types)}>Adicionar {title.toLowerCase()}</button>)}
      <label>Página <select aria-label="Página do modelo" value={pageIndex} onChange={event => { setPageIndex(Number(event.target.value)); setSelectedName(undefined); }}>
        {schemas.map((_, index) => <option key={index} value={index}>{index + 1}</option>)}
      </select></label>
      <button type="button" className="button small secondary" disabled={schemas.length >= 20} onClick={addPage}>Nova página</button>
    </div>
    <div className={s.workbench}>
      <div className={s.previewArea}>
        <div ref={canvas} className={s.sheet} style={{ aspectRatio: `${basePdf.width} / ${basePdf.height}` }} aria-label="Página do relatório">
          {[...(basePdf.staticSchema ?? []), ...blocks].map((block, index) => {
            const fixed = index < (basePdf.staticSchema?.length ?? 0);
            const active = !fixed && block.name === selectedName;
            const style = {
              left: `${100 * block.position.x / basePdf.width}%`, top: `${100 * block.position.y / basePdf.height}%`,
              width: `${100 * block.width / basePdf.width}%`, height: `${100 * block.height / basePdf.height}%`,
              color: typeof block.fontColor === 'string' ? block.fontColor : undefined,
              fontSize: `${(typeof block.fontSize === 'number' ? block.fontSize : 10) / 5.95}cqw`,
            };
            if (fixed) return <div key={`static-${block.name}`} className={s.fixedBlock} style={style}>{renderBlock(block)}</div>;
            return <div key={block.name} className={active ? s.selectedBlock : s.block} style={style}>
              <button type="button" aria-label={`Editar bloco ${block.name}`} aria-pressed={active} className={s.grab}
                onClick={() => setSelectedName(block.name)} onPointerDown={event => startDrag(event, block, 'move')}
                onPointerMove={moveDrag} onLostPointerCapture={() => { drag.current = null; }}>{renderBlock(block)}</button>
              {active && <span className={s.resize} onPointerDown={event => startDrag(event, block, 'resize')}
                onPointerMove={moveDrag} onLostPointerCapture={() => { drag.current = null; }} aria-hidden="true" />}
            </div>;
          })}
        </div>
      </div>
      <aside className={s.inspector} aria-label="Propriedades do bloco">
        <label>Bloco da página <select aria-label="Bloco da página" value={selected?.name ?? ''} onChange={event => setSelectedName(event.target.value)}>
          <option value="">Selecione um bloco</option>
          {blocks.map(block => <option key={block.name} value={block.name}>{block.name}</option>)}
        </select></label>
        {selected && <div key={selected.name} className={s.properties}>
          <label>Nome do bloco<input defaultValue={selected.name} maxLength={100} onBlur={event => renameBlock(selected, event.target.value.trim())} /></label>
          {selected.type === 'text' && <label>Conteúdo<textarea rows={4} value={String(selected.content ?? '')} maxLength={8000}
            onChange={event => patch(selected.name, { content: event.target.value })} /></label>}
          {selected.type === 'text' && <div className={s.geometry}>
            <label>Tamanho da fonte<input type="number" min={4} max={72} value={Number(selected.fontSize ?? 10)}
              onChange={event => patch(selected.name, { fontSize: Math.max(4, Math.min(72, Number(event.target.value))) })} /></label>
            <label>Cor do texto<input type="color" value={String(selected.fontColor ?? '#142337')}
              onChange={event => patch(selected.name, { fontColor: event.target.value })} /></label>
          </div>}
          <div className={s.geometry}>{([['x', 'Posição X'], ['y', 'Posição Y'], ['width', 'Largura'], ['height', 'Altura']] as const).map(([key, label]) =>
            <label key={key}>{label}<input type="number" step="0.1" min="0" value={geometry(selected)[key]}
              onChange={event => place(selected.name, { ...geometry(selected), [key]: Number(event.target.value) })} /></label>)}</div>
          {fieldEditor?.(selected)}
          <button type="button" className="button small secondary" onClick={() => {
            updatePage(blocks.filter(block => block !== selected), value.conditions.filter(rule => rule.field !== selected.name && rule.source !== selected.name));
            setSelectedName(undefined);
          }}>Remover bloco</button>
        </div>}
      </aside>
    </div>
  </div>;
}
