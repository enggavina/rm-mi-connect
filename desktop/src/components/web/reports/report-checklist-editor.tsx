'use client';

import { useState } from 'react';
import type { ReportChecklistRow, ReportQuestions } from '@/server/reports/authoring';
import { maxReportTableRows } from '@/server/reports/definition';
import s from './report-designer.module.css';

export function ReportChecklistEditor({ rows, questions, onChange }: {
  rows: ReportChecklistRow[];
  questions: ReportQuestions;
  onChange: (rows: ReportChecklistRow[]) => void;
}) {
  const [index, setIndex] = useState(0);
  const selected = rows[index];

  function update(change: Partial<ReportChecklistRow>) {
    onChange(rows.map((row, position) => position === index ? { ...row, ...change } : row));
  }

  function move(offset: number) {
    const target = index + offset;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
    setIndex(target);
  }

  const options = questions.map(question => <option key={question.id} value={question.id}>{question.name}</option>);
  return <fieldset className={s.checklistRows}>
    <legend>Itens do checklist</legend>
    {selected && <>
      <label>Linha<select value={index} onChange={event => setIndex(Number(event.target.value))}>
        {rows.map((row, position) => <option key={position} value={position}>{position + 1}. {row.label || 'Sem título'}</option>)}
      </select></label>
      <label>Item<input maxLength={8000} value={selected.label} onChange={event => update({ label: event.target.value })} /></label>
      <label>Pergunta da resposta<select value={selected.answerQuestionId} onChange={event => update({ answerQuestionId: event.target.value })}>
        <option value="">Selecione</option>
        {options}
      </select></label>
      <label>Pergunta da observação<select value={selected.noteQuestionId} onChange={event => update({ noteQuestionId: event.target.value })}>
        <option value="">Selecione</option>
        {options}
      </select></label>
      <div className={s.checklistActions}>
        <button type="button" className="button small secondary" disabled={index === 0} onClick={() => move(-1)}>Subir</button>
        <button type="button" className="button small secondary" disabled={index === rows.length - 1} onClick={() => move(1)}>Descer</button>
        <button type="button" className="button small secondary" onClick={() => {
          onChange(rows.filter((_, position) => position !== index));
          setIndex(Math.max(0, Math.min(index, rows.length - 2)));
        }}>Remover item</button>
      </div>
    </>}
    <button type="button" className="button small secondary" disabled={rows.length >= maxReportTableRows} onClick={() => {
      onChange([...rows, { label: '', answerQuestionId: '', noteQuestionId: '' }]);
      setIndex(rows.length);
    }}>Adicionar item</button>
  </fieldset>;
}
