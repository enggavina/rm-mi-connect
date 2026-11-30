'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { executionInputInstant, executionSaoPauloInput } from '@/components/web/execution-model';
import type { OperationFormRecord as RecordView, FormRevisionSubmission } from '@/server/operation/form-records';
import { projectLabel } from '@/server/operation/project-information';
import { OperationPhotoPreview } from './operation-project-activity';
import s from './operation.module.css';

type Answer = RecordView['sections'][number]['rows'][number];
type Field = FormRevisionSubmission['fields'][number];
const date = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });
const hour = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', timeStyle: 'short' });
const format = (value: string, isTime: boolean) => Number.isNaN(Date.parse(value)) ? value : (isTime ? hour : date).format(new Date(value));
const messages = {
  session: 'Identifique novamente o mesmo operador e volte a esta aba para tentar o mesmo envio.',
  forbidden: 'O operador perdeu acesso a este registro.',
  missing: 'Este registro deixou de estar disponível.',
  invalid: 'Confira as respostas e se a revisão continua disponível.',
  changed: 'A edição foi bloqueada pelo planejamento. Atualize a consulta.',
  conflict: 'O protocolo já está associado a outro envio. Reabra o registro.',
  unavailable: 'A correção ainda não foi confirmada. Mantenha esta aba aberta e tente o mesmo envio.',
};
type Problem = keyof typeof messages;
type Receipt = { id: string; protocol: string; pending: number; status: 'direcionado' | 'em_an_lise' };

function selectedDates(row: Answer) {
  const time = row.kind === 'time';
  const original = time && !row.interval ? row.time ?? row.start : row.start;
  return { original, start: executionSaoPauloInput(original).slice(time ? 11 : 0, time ? undefined : 10),
    end: executionSaoPauloInput(row.end).slice(time ? 11 : 0, time ? undefined : 10) };
}

function answerField(fields: FormData, row: Answer): Field | string {
  const { id, kind, questionId, required } = row;
  const na = fields.has(`na-${id}`);
  const selected = fields.getAll(`choice-${id}`).map(String).filter(Boolean);
  const text = String(fields.get(`texto-${id}`) ?? '').trim();
  const from = String(fields.get(`inicio-${id}`) ?? '');
  const until = String(fields.get(`fim-${id}`) ?? '');
  const field = { question: questionId!, na, text, choices: selected, start: null as string | null, end: null as string | null };
  if (na) return field;
  if (kind === 'date' || kind === 'time') {
    const original = selectedDates(row);
    const baseDay = executionSaoPauloInput(original.original || row.end || new Date().toISOString()).slice(0, 10);
    const instant = (value: string) => kind === 'time' ? executionInputInstant(`${baseDay}T${value}`) : executionInputInstant(`${value}T12:00`);
    field.start = from ? from === original.start ? original.original : instant(from) : null;
    field.end = until ? until === original.end ? row.end : instant(until) : null;
    if (from && !field.start || until && !field.end) return 'Informe uma data ou um horário válido.';
    if (row.interval && ((!!from !== !!until) || (field.start && field.end && Date.parse(field.end) < Date.parse(field.start)))) {
      return 'Informe o início e um fim igual ou posterior.';
    }
  }
  if ((kind === 'single' || kind === 'multiple' || kind === 'person') && row.selected.some(value => !row.options.some(option => option.id === value))
    && !selected.length) return 'Escolha uma opção do catálogo atual ou marque Não se aplica.';
  if (required && !(field.start || selected.length || text)) return 'Preencha esta pergunta.';
  if (kind === 'number' && text && !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text)) return 'Informe um número válido.';
  if (text === 'N/A') return 'Use a opção Não se aplica.';
  return field;
}

export function OperationFormRecord({ data, href, correction, focus }: { data: RecordView; href: string; correction: boolean; focus?: string }) {
  const editing = correction && !!data.proof;
  const editable = data.sections.flatMap(section => section.rows).filter(row => row.editable);
  const focusId = focus && editable.find(row => row.questionId === focus)?.id;
  const needsFiles = data.sections.some(section => section.rows.some(row => row.flagged && ['foto', 'foto_antes_depois', 'assinatura'].includes(row.type)));
  const [opened, setOpened] = useState(data.sections.find(section => focus && section.rows.some(row => row.questionId === focus))?.id);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const body = useRef<string | null>(null);
  const lock = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editing && focusId) document.getElementById(`resposta-${focusId}`)?.scrollIntoView({ block: 'start' });
  }, [focusId, editing]);

  useEffect(() => {
    if (!problem && !receipt) return;
    feedback.current?.focus({ preventScroll: true });
    feedback.current?.scrollIntoView({ block: 'nearest' });
  }, [problem, receipt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || receipt || !editing || !data.proof) return;
    if (!body.current) {
      const form = new FormData(event.currentTarget);
      const issues: Record<string, string> = {};
      const fields = editable.flatMap(row => {
        const field = answerField(form, row);
        if (typeof field === 'string') { issues[row.id] = field; return []; }
        return [field];
      });
      setErrors(issues);
      const first = Object.keys(issues)[0];
      if (first) {
        setOpened(data.sections.find(section => section.rows.some(row => row.id === first))?.id);
        requestAnimationFrame(() => document.getElementById(`resposta-${first}`)?.scrollIntoView({ block: 'start' }));
        return;
      }
      body.current = JSON.stringify({ proof: data.proof, protocol: crypto.randomUUID(), fields });
    }
    lock.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const response = await fetch(`${href}/enviar`, { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: body.current, signal: AbortSignal.timeout(45_000) });
      const result = await response.json();
      if (response.ok && result.status === 'ok' && result.receipt?.id === data.record.id
        && result.receipt.protocol === JSON.parse(body.current).protocol) return setReceipt(result.receipt);
      const issue: Problem = typeof result.status === 'string' && Object.hasOwn(messages, result.status) ? result.status : 'unavailable';
      if (issue === 'invalid') body.current = null;
      setProblem(issue);
    } catch {
      setProblem('unavailable');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <>
    <section className={s.card} aria-label="Situação do registro">
      <div className={s.row}><span className={data.record.status === 'direcionado' ? s.alertBadge : s.badge}>
        {projectLabel(receipt?.status ?? data.record.status)}
      </span><span className={s.muted}>{editing && !receipt ? 'Correção de respostas' : 'Consulta do registro'}</span></div>
      {data.record.status === 'direcionado' && data.record.reviewNote && <p className={s.notice}>{data.record.reviewNote}</p>}
      {data.blocked && <p className={s.errorNotice}>Execução bloqueada pelo planejamento. A consulta permanece disponível.</p>}
      {!editing && data.proof && !correction && <a className={s.primaryButton} href={`${href}?modo=corrigir`}>Corrigir revisão</a>}
      {editing && !receipt && <a className={s.secondaryButton} href={href}>Visualizar respostas</a>}
      {correction && needsFiles && <p className={s.notice}>Use o app Android para corrigir as fotos e assinaturas sinalizadas neste registro.</p>}
      {correction && !data.proof && !needsFiles && !data.blocked && <p className={s.notice}>Nenhuma resposta disponível para correção neste registro.</p>}
    </section>
    {!data.sections.length && <p className={s.notice}>Nenhuma resposta registrada.</p>}
    <form onSubmit={submit} noValidate className={s.sections}>
      <fieldset className={s.editorFields} disabled={busy || !!body.current || !!receipt}>
        {data.sections.map(section => <details key={section.id} className={`panel ${s.section}`} open={opened === section.id}>
          <summary onClick={event => { event.preventDefault(); setOpened(opened === section.id ? undefined : section.id); }}>{section.title}</summary>
          <div className={s.sectionContent}>
            {section.description && <p className={s.questionNote}>{section.description}</p>}
            <button className={`${s.secondaryButton} ${s.recordCollapse}`} type="button" onClick={() => setOpened(undefined)}>Recolher seção</button>
            {section.rows.map(row => editing && row.editable
              ? <RevisionField row={row} error={errors[row.id]} key={row.id} />
              : <RecordedAnswer row={row} href={href} canCorrect={!correction && row.editable} key={row.id} />)}
          </div>
        </details>)}
      </fieldset>
      <div ref={feedback} tabIndex={-1} className={s.executionFeedback} aria-live="polite">
        {receipt && <div className={s.notice} role="status"><strong>Correções enviadas</strong>
          <p>{receipt.pending ? `Respostas pendentes de revisão · ${receipt.pending}` : 'O registro voltou para análise no portal.'}</p>
          <p className={s.statusProtocol}>Protocolo {receipt.protocol}</p>
          <a className={s.secondaryButton} href={href}>Consultar registro atualizado</a>
        </div>}
        {problem && <div className={s.errorNotice} role="alert">{messages[problem]}</div>}
      </div>
      {editing && !receipt && <div className={s.submissionActions}>
        {problem === 'changed' || problem === 'conflict' ? <a className={s.secondaryButton} href={href}>Atualizar registro</a>
          : <button type="submit" className={s.primaryButton} disabled={busy}>{busy ? 'Enviando correções…' : body.current ? 'Tentar o mesmo envio' : 'Enviar correções'}</button>}
        {problem === 'session' && <a href="/operacao/login" className={s.secondaryButton} target="_blank" rel="noreferrer">Entrar em nova aba</a>}
      </div>}
    </form>
  </>;
}

function RecordedAnswer({ row, href, canCorrect }: { row: Answer; href: string; canCorrect: boolean }) {
  const media = `${href}/midia/${row.id}`;
  const values = row.items.filter(value => value !== row.answer);
  const content = row.answer || values.length || row.start || row.end || row.time || row.media.length || row.signature;
  return <article className={s.card} id={`resposta-${row.id}`}>
    <h3>{row.index === null ? '' : `${row.index}. `}{row.title}</h3>
    {row.unit && <p className={s.muted}>Unidade · {row.unit.replace(/_/g, ' ')}</p>}
    {!row.questionId && <p className={s.muted}>Resposta histórica disponível para consulta.</p>}
    {row.flagged && <span className={s.alertBadge}>Correção solicitada</span>}
    {row.na ? <p className={s.notice}>Não se aplica (N/A)</p> : <>
      {row.answer && <p className={s.recordText}>{row.answer}</p>}
      {!!values.length && <ul className={s.choices}>{values.map((value, index) => <li key={index}>{value}</li>)}</ul>}
      {row.start && <p>{row.end ? 'Início · ' : ''}{format(row.start, row.type === 'hora')}</p>}
      {row.end && <p>Fim · {format(row.end, row.type === 'hora')}</p>}
      {row.time && !row.start && <p>{format(row.time, true)}</p>}
      {row.media.map(item => <div key={item.slot}><p className={s.muted}>{item.label}</p>
        <OperationPhotoPreview endpoint={`${media}/${item.slot}`} label={`${item.label} · ${row.title}`} />
      </div>)}
      {row.signature && <div><p className={s.muted}>Assinatura</p>
        <OperationPhotoPreview endpoint={`${media}/assinatura`} label={`Assinatura · ${row.title}`} actionLabel={`Ampliar assinatura · ${row.title}`} />
      </div>}
      {!content && <p className={s.muted}>Sem resposta registrada.</p>}
    </>}
    {canCorrect && <a className={s.secondaryButton} href={`${href}?modo=corrigir&questao=${row.questionId}`}>Corrigir esta questão</a>}
  </article>;
}

function RevisionField({ row, error }: { row: Answer; error?: string }) {
  const [na, setNa] = useState(row.na);
  const { id, kind, selected, options } = row;
  const dates = selectedDates(row);
  return <fieldset className={s.answer} id={`resposta-${id}`}>
    <legend>{row.index === null ? '' : `${row.index}. `}{row.title}{row.required ? ' *' : ''}</legend>
    {row.description && <p className={s.muted}>{row.description}</p>}
    {row.unit && <p className={s.muted}>Unidade · {row.unit.replace(/_/g, ' ')}</p>}
    <span className={s.alertBadge}>Correção solicitada</span>
    <fieldset className={s.answerFields} disabled={na} aria-label={row.title}>
      {(kind === 'date' || kind === 'time') && <>
        <label>{row.interval ? 'Início' : kind === 'time' ? 'Horário' : 'Data'}
          <input type={kind} name={`inicio-${id}`} defaultValue={row.na ? '' : dates.start} />
        </label>
        {row.interval && <label>Fim<input type={kind} name={`fim-${id}`} defaultValue={row.na ? '' : dates.end} /></label>}
      </>}
      {(kind === 'person' || row.type === 'lista_suspensa') && <select name={`choice-${id}`} aria-label={row.title} defaultValue={selected[0] ?? ''}>
        <option value="">Selecione</option>{options.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
      </select>}
      {(row.type === 'escolha__nica' || kind === 'multiple') && options.map(option => <label className={s.checkLabel} key={option.id}>
        <input type={kind === 'multiple' ? 'checkbox' : 'radio'} name={`choice-${id}`} value={option.id} defaultChecked={selected.includes(option.id)} />{option.title}
      </label>)}
      {(kind === 'single' || kind === 'multiple' || kind === 'person') && !options.length && <p className={s.muted}>Nenhuma opção disponível no catálogo atual.</p>}
      {row.type === 'texto_longo' && <textarea name={`texto-${id}`} aria-label={row.title} rows={3} maxLength={10_000} defaultValue={row.na ? '' : row.answer ?? ''} />}
      {(kind === 'number' || kind === 'text' && row.type !== 'texto_longo') && <input type="text" name={`texto-${id}`} aria-label={row.title}
        maxLength={kind === 'number' ? 80 : 10_000} inputMode={kind === 'number' ? 'decimal' : 'text'} defaultValue={row.na ? '' : row.answer ?? ''} />}
    </fieldset>
    <label className={s.checkLabel}><input type="checkbox" name={`na-${id}`} checked={na} onChange={event => setNa(event.target.checked)} />Não se aplica</label>
    {error && <p role="alert" className={s.fieldError}>{error}</p>}
  </fieldset>;
}
