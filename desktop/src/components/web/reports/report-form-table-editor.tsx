'use client';

import { useState } from 'react';
import { maxReportApplicabilityTags, reportFormCalculations, type ReportCalculatedTableCell, type ReportFormTableCell, type ReportQuestions } from '@/server/reports/authoring';
import { maxReportTableColumns, maxReportTableRows } from '@/server/reports/definition';
import s from './report-designer.module.css';

export function ReportFormTableEditor({ columns, rows, questions, onChange }: {
  columns: string[];
  rows: ReportFormTableCell[][];
  questions: ReportQuestions;
  onChange: (columns: string[], rows: ReportFormTableCell[][]) => void;
}) {
  const [columnIndex, setColumnIndex] = useState(0);
  const [rowIndex, setRowIndex] = useState(0);
  const cell = rows[rowIndex]?.[columnIndex];
  const calculation = typeof cell === 'object' && 'calculation' in cell ? cell : undefined;
  const historical = typeof cell === 'object' && 'legacyTag' in cell ? cell : undefined;
  const historicalTags = new Set(rows.flatMap(row => row.flatMap(item =>
    typeof item === 'object' && 'legacyTag' in item && item.legacyTag && item.legacyTag !== historical?.legacyTag ? [item.legacyTag] : [])));
  const applicabilityTags = historical?.optionalWhenAllNotApplicable ?? [];
  for (const tag of applicabilityTags) historicalTags.add(tag);

  function updateCell(value: ReportFormTableCell) {
    onChange(columns, rows.map((row, index) => index === rowIndex
      ? row.map((item, column) => column === columnIndex ? value : item) : row));
  }

  function moveRow(offset: number) {
    const target = rowIndex + offset;
    const next = [...rows];
    [next[rowIndex], next[target]] = [next[target], next[rowIndex]];
    onChange(columns, next);
    setRowIndex(target);
  }

  function changeOrigin(origin: string) {
    if (origin === 'fixed') return updateCell('');
    if (origin === 'question') return updateCell({ questionId: '' });
    if (origin === 'historical') return updateCell({ legacyTag: '' });
    if (!Object.hasOwn(reportFormCalculations, origin)) return;
    const kind = origin as ReportCalculatedTableCell['calculation'];
    updateCell({ calculation: kind, questionIds: reportFormCalculations[kind].inputs.map(() => '') });
  }

  return <fieldset className={s.checklistRows}>
    <legend>Colunas e linhas da tabela</legend>
    <label>Coluna<select value={columnIndex} onChange={event => setColumnIndex(Number(event.target.value))}>
      {columns.map((column, index) => <option key={index} value={index}>{index + 1}. {column || 'Sem título'}</option>)}
    </select></label>
    <label>Título da coluna<input value={columns[columnIndex]} maxLength={100}
      onChange={event => onChange(columns.map((column, i) => i === columnIndex ? event.target.value : column), rows)} /></label>
    <div className={s.checklistActions}>
      <button type="button" className="button small secondary" disabled={columns.length >= maxReportTableColumns} onClick={() => {
        onChange([...columns, `Coluna ${columns.length + 1}`], rows.map(row => [...row, '']));
        setColumnIndex(columns.length);
      }}>Adicionar coluna</button>
      <button type="button" className="button small secondary" disabled={columns.length <= 1} onClick={() => {
        onChange(columns.filter((_, index) => index !== columnIndex), rows.map(row => row.filter((_, index) => index !== columnIndex)));
        setColumnIndex(Math.min(columnIndex, columns.length - 2));
      }}>Remover coluna</button>
    </div>
    {cell !== undefined && <>
      <label>Linha<select value={rowIndex} onChange={event => setRowIndex(Number(event.target.value))}>
        {rows.map((row, index) => <option key={index} value={index}>
          {index + 1}{typeof row[0] === 'string' && row[0] ? `. ${row[0].slice(0, 80)}` : ''}
        </option>)}
      </select></label>
      <label>Origem da célula<select value={typeof cell === 'string' ? 'fixed' : historical ? 'historical' : calculation?.calculation ?? 'question'}
        onChange={event => changeOrigin(event.target.value)}>
        <option value="fixed">Texto fixo</option><option value="question">Resposta do formulário</option>
        <option value="historical">Resposta histórica por tag</option>
        {Object.entries(reportFormCalculations).map(([kind, spec]) => <option key={kind} value={kind}>{spec.label}</option>)}
      </select></label>
      {typeof cell === 'string' ? <label>Texto da célula<input value={cell} maxLength={8000}
        onChange={event => updateCell(event.target.value)} /></label> : <>
        {'calculation' in cell ? reportFormCalculations[cell.calculation].inputs.map((source, slot) =>
          <label key={source.label}>{source.label}<select value={cell.questionIds[slot]} onChange={event =>
            updateCell({ ...cell, questionIds: cell.questionIds.map((id, index) => index === slot ? event.target.value : id) })}>
            <option value="">Selecione</option>
            {questions.filter(question => question.unit === source.unit && ['numero', 'texto_curto'].includes(question.type))
              .map(question => <option key={question.id} value={question.id}>{question.name}</option>)}
          </select></label>) : 'legacyTag' in cell ?
          <label>Tag da resposta histórica<input value={cell.legacyTag} maxLength={100}
            onChange={event => updateCell({ ...cell, legacyTag: event.target.value })} /></label> :
          <label>Pergunta da célula<select value={cell.questionId} onChange={event => updateCell({ ...cell, questionId: event.target.value })}>
            <option value="">Selecione</option>
            {questions.map(question => <option key={question.id} value={question.id}>{question.name}</option>)}
          </select></label>}
        <label className={s.checkbox}><input type="checkbox" checked={cell.required !== false}
          onChange={event => updateCell(historical && !event.target.checked
            ? { ...historical, optionalWhenAllNotApplicable: undefined, required: false }
            : { ...cell, required: event.target.checked })} />
          {calculation ? 'Resultado obrigatório nesta célula' : 'Resposta obrigatória nesta célula'}</label>
        {historical && historical.required !== false && historicalTags.size > 0 && <details open={applicabilityTags.length > 0}>
          <summary>Dispensar quando as respostas selecionadas forem N/A</summary>
          {Array.from(historicalTags).map(tag => <label key={tag} className={s.checkbox}>
            <input type="checkbox" checked={applicabilityTags.includes(tag)}
              disabled={applicabilityTags.length >= maxReportApplicabilityTags && !applicabilityTags.includes(tag)}
              onChange={event => {
                const selected = event.target.checked ? [...applicabilityTags, tag] : applicabilityTags.filter(item => item !== tag);
                updateCell({ ...historical, optionalWhenAllNotApplicable: selected.length ? selected : undefined });
              }} />
            {tag}
          </label>)}
        </details>}
      </>}
      <div className={s.checklistActions}>
        <button type="button" className="button small secondary" disabled={rowIndex === 0} onClick={() => moveRow(-1)}>Subir linha</button>
        <button type="button" className="button small secondary" disabled={rowIndex === rows.length - 1} onClick={() => moveRow(1)}>Descer linha</button>
        <button type="button" className="button small secondary" onClick={() => {
          onChange(columns, rows.filter((_, index) => index !== rowIndex));
          setRowIndex(Math.max(0, Math.min(rowIndex, rows.length - 2)));
        }}>Remover linha</button>
      </div>
    </>}
    <button type="button" className="button small secondary" disabled={rows.length >= maxReportTableRows} onClick={() => {
      onChange(columns, [...rows, columns.map(() => '')]);
      setRowIndex(rows.length);
    }}>Adicionar linha</button>
  </fieldset>;
}
