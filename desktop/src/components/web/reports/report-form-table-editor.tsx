'use client';

import { useState } from 'react';
import type { ReportFormTableCell, ReportQuestions } from '@/server/reports/authoring';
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
      <label>Origem da célula<select value={typeof cell === 'string' ? 'fixed' : 'question'}
        onChange={event => updateCell(event.target.value === 'fixed' ? '' : { questionId: '' })}>
        <option value="fixed">Texto fixo</option><option value="question">Resposta do formulário</option>
      </select></label>
      {typeof cell === 'string' ? <label>Texto da célula<input value={cell} maxLength={8000}
        onChange={event => updateCell(event.target.value)} /></label> : <>
        <label>Pergunta da célula<select value={cell.questionId} onChange={event => updateCell({ ...cell, questionId: event.target.value })}>
          <option value="">Selecione</option>
          {questions.map(question => <option key={question.id} value={question.id}>{question.name}</option>)}
        </select></label>
        <label className={s.checkbox}><input type="checkbox" checked={cell.required !== false}
          onChange={event => updateCell({ ...cell, required: event.target.checked })} /> Resposta obrigatória nesta célula</label>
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
