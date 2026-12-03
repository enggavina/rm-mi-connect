'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { executionInputInstant, executionSaoPauloInput } from '@/components/web/execution-model';
import type { OperationFormRecord as RecordView, OperationFormEntry } from '@/server/operation/form-records';
import { projectLabel } from '@/server/operation/project-information';
import { OperationPhotoPreview } from './operation-project-activity';
import { FormEvidenceField, type EvidenceValue } from './operation-form-evidence';
import { operationFormHref } from './operation-form-links';
import { FormSubmissionProblem, prepareFormDraft, sendFormDraft, type FormEvidenceDraft, type FormReceipt } from './operation-form-submit';
import s from './operation.module.css';

type Answer = RecordView['sections'][number]['rows'][number];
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
  format: 'Selecione uma imagem JPEG ou PNG e salve a assinatura na área de desenho.',
  tooLarge: 'O arquivo excede o limite. Escolha uma imagem menor.',
};
type Problem = keyof typeof messages;
type Selection = { cellId: string; projectId: string; formId: string; recordId: string | null };

function isEvidence(row: Answer): row is Answer & { kind: 'photo' | 'pair' | 'signature' } {
  return row.kind === 'photo' || row.kind === 'pair' || row.kind === 'signature';
}

function existingEvidence(row: Answer): EvidenceValue[] {
  if (row.kind === 'signature') return row.signature ? [{ slot: 0 }] : [];
  if (row.kind === 'pair') return [0, 1].map(slot => row.media.some(item => Number(item.slot) === slot) ? { slot } : null);
  return row.media.map(item => ({ slot: Number(item.slot) }));
}

function selectedDates(row: Answer) {
  const time = row.kind === 'time';
  const original = time && !row.interval ? row.time ?? row.start : row.start;
  return { original, start: executionSaoPauloInput(original).slice(time ? 11 : 0, time ? undefined : 10),
    end: executionSaoPauloInput(row.end).slice(time ? 11 : 0, time ? undefined : 10) };
}

function answerField(fields: FormData, row: Answer, evidence: EvidenceValue[]): FormEvidenceDraft | string {
  const { id, kind, questionId, required } = row;
  const na = fields.has(`na-${id}`);
  const selected = fields.getAll(`choice-${id}`).map(String).filter(Boolean);
  const text = String(fields.get(`texto-${id}`) ?? '').trim();
  const from = String(fields.get(`inicio-${id}`) ?? '');
  const until = String(fields.get(`fim-${id}`) ?? '');
  const field = { question: questionId!, na, text, choices: selected, start: null as string | null, end: null as string | null };
  if (na) return field;
  if (isEvidence(row)) {
    const present = evidence.filter(Boolean).length;
    if (kind === 'pair' && present === 1) return 'Registre as fotos de antes e depois.';
    return required && !present ? 'Preencha esta pergunta.' : { ...field, evidence };
  }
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

export function OperationFormRecord({ data, href, catalog, selection, correction, focus, peritagem }: {
  data: RecordView | OperationFormEntry; href: string; catalog: string; selection: Selection; correction: boolean; focus?: string; peritagem: boolean;
}) {
  const record = data.record;
  const currentHref = operationFormHref(href, peritagem);
  const editing = (!record || correction) && !!data.proof;
  const editable = data.sections.flatMap(section => section.rows).filter(row => row.editable);
  const focusId = focus && editable.find(row => row.questionId === focus)?.id;
  const [opened, setOpened] = useState(data.sections.find(section => focus && section.rows.some(row => row.questionId === focus))?.id);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<FormReceipt | null>(null);
  const [evidence, setEvidence] = useState<Record<string, EvidenceValue[]>>({});
  const [na, setNa] = useState<Record<string, boolean>>({});
  const [preparing, setPreparing] = useState<Set<string>>(() => new Set());
  const [progress, setProgress] = useState('');
  const draft = useRef<Awaited<ReturnType<typeof prepareFormDraft>> | null>(null);
  const lock = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  const started = useRef(0);
  const editor = useRef<HTMLFormElement>(null);
  const filesFor = (row: Answer) => evidence[row.id] ?? existingEvidence(row);

  useEffect(() => { started.current = Date.now(); }, []);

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
    if (lock.current || receipt || !editing || !data.proof || preparing.size) return;
    let fields: FormEvidenceDraft[] = [];
    if (!draft.current) {
      const form = new FormData(event.currentTarget);
      const issues: Record<string, string> = {};
      fields = editable.flatMap(row => {
        const field = answerField(form, row, filesFor(row));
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
      if (!fields.length) return;
    }
    lock.current = true;
    setBusy(true);
    setProblem(null);
    setProgress('Preparando o envio…');
    try {
      draft.current ??= await prepareFormDraft({ ...selection, proof: data.proof, duration: Math.max(0, Math.floor((Date.now() - started.current) / 1000)) }, fields);
      const result = await sendFormDraft(draft.current, (current, total) =>
        setProgress(current < total ? `Enviando arquivo ${current + 1} de ${total}…` : 'Confirmando o formulário…'));
      setReceipt(result);
    } catch (error) {
      const issue = error instanceof FormSubmissionProblem && Object.hasOwn(messages, error.status) ? error.status as Problem : 'unavailable';
      if (issue === 'invalid' || issue === 'format' || issue === 'tooLarge') draft.current = null;
      setProblem(issue);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function fillNA() {
    if (!editor.current || busy || draft.current || preparing.size) return;
    const form = new FormData(editor.current);
    setNa(previous => {
      const next = { ...previous };
      for (const row of editable) {
        const field = answerField(form, { ...row, required: false }, filesFor(row));
        if (typeof field !== 'string' && !field.text && !field.choices.length && !field.start && !field.end
          && !field.evidence?.some(Boolean)) next[row.id] = true;
      }
      return next;
    });
  }

  return <>
    <section className={s.card} aria-label={record ? 'Situação do registro' : 'Preenchimento do formulário'}>
      <div className={s.row}>{record && <span className={record.status === 'direcionado' ? s.alertBadge : s.badge}>
        {projectLabel(receipt?.status ?? record.status)}
      </span>}<span className={s.muted}>{record ? editing && !receipt ? 'Correção de respostas' : 'Consulta do registro'
        : `${data.sections.reduce((total, section) => total + section.rows.length, 0)} questões`}</span></div>
      {record?.status === 'direcionado' && record.reviewNote && <p className={s.notice}>{record.reviewNote}</p>}
      {data.blocked && <p className={s.errorNotice}>{data.blockedReason}</p>}
      {record && !editing && data.proof && !correction && <a className={s.primaryButton}
        href={operationFormHref(href, peritagem, { modo: 'corrigir' })}>Corrigir revisão</a>}
      {record && editing && !receipt && <a className={s.secondaryButton} href={currentHref}>Visualizar respostas</a>}
      {correction && !data.proof && !data.blocked && <p className={s.notice}>Nenhuma resposta disponível para correção neste registro.</p>}
      {!record && !data.proof && !data.blocked && <p className={s.notice}>O preenchimento deste modelo está indisponível nesta alocação.</p>}
      {editing && !receipt && <button type="button" className={s.secondaryButton} disabled={busy || !!draft.current || !!preparing.size}
        onClick={fillNA}>Preencher N/A nas questões vazias</button>}
    </section>
    {!data.sections.length && <p className={s.notice}>Nenhuma resposta registrada.</p>}
    <form ref={editor} onSubmit={submit} noValidate className={s.sections}>
      <fieldset className={s.editorFields} disabled={busy || !!draft.current || !!receipt || !!preparing.size}>
        {data.sections.map(section => <details key={section.id} className={`panel ${s.section}`} open={opened === section.id}>
          <summary onClick={event => { event.preventDefault(); if (!preparing.size) setOpened(opened === section.id ? undefined : section.id); }}>{section.title}</summary>
          <div className={s.sectionContent}>
            {section.description && <p className={s.questionNote}>{section.description}</p>}
            <button className={`${s.secondaryButton} ${s.recordCollapse}`} type="button" onClick={() => setOpened(undefined)}>Recolher seção</button>
            {section.rows.map(row => editing && row.editable
              ? <AnswerField row={row} error={errors[row.id]} key={row.id} na={na[row.id] ?? row.na}
                setNa={value => setNa(previous => ({ ...previous, [row.id]: value }))}
                evidence={isEvidence(row) ? <FormEvidenceField kind={row.kind} values={filesFor(row)}
                  setValues={values => setEvidence(previous => ({ ...previous, [row.id]: values }))}
                  endpoint={record ? `${href}/midia/${row.id}` : null} disabled={busy || !!draft.current || !!receipt}
                  preparing={(part, active) => setPreparing(previous => {
                    const next = new Set(previous), key = `${row.id}:${part}`;
                    if (active) next.add(key); else next.delete(key);
                    return next;
                  })} /> : null} />
              : <RecordedAnswer row={row} href={href} canCorrect={!correction && row.editable} peritagem={peritagem} key={row.id} />)}
          </div>
        </details>)}
      </fieldset>
      <div ref={feedback} tabIndex={-1} className={s.executionFeedback} aria-live="polite">
        {receipt && <div className={s.notice} role="status"><strong>{receipt.status === 'concluido' ? 'Formulário concluído com sucesso' : record ? 'Correções registradas' : 'Formulário registrado'}</strong>
          <p>{receipt.status === 'concluido' ? 'As respostas estão disponíveis para consulta no histórico do projeto.'
            : receipt.pending ? `Respostas pendentes de correção · ${receipt.pending}` : `Registro ${receipt.code || ''} disponível para consulta no portal EM.`}</p>
          <p className={s.statusProtocol}>Protocolo {receipt.protocol}</p>
          <a className={s.secondaryButton} href={record ? currentHref : operationFormHref(`${catalog}/registros/${receipt.id}`, peritagem)}>
            Consultar registro{record && ' atualizado'}
          </a>
          {!record && <a className={s.secondaryButton} href={currentHref}>Iniciar novo preenchimento</a>}
        </div>}
        {problem && <div className={s.errorNotice} role="alert">{problem === 'unavailable' && !record
          ? 'O formulário ainda não foi confirmado. Mantenha esta aba aberta e tente o mesmo envio.' : messages[problem]}</div>}
      </div>
      {editing && !receipt && <div className={s.submissionActions}>
        {problem === 'changed' || problem === 'conflict' ? <a className={s.secondaryButton} href={currentHref}>Atualizar registro</a>
          : <button type="submit" className={s.primaryButton} disabled={busy || !!preparing.size}>{busy ? progress : draft.current
            ? 'Tentar o mesmo envio' : record ? 'Enviar correções' : 'Concluir e enviar'}</button>}
        {problem === 'session' && <a href="/operacao/login" className={s.secondaryButton} target="_blank" rel="noreferrer">Entrar em nova aba</a>}
      </div>}
    </form>
  </>;
}

function RecordedAnswer({ row, href, canCorrect, peritagem }: { row: Answer; href: string; canCorrect: boolean; peritagem: boolean }) {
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
    {canCorrect && row.questionId && <a className={s.secondaryButton}
      href={operationFormHref(href, peritagem, { modo: 'corrigir', questao: row.questionId })}>Corrigir esta questão</a>}
  </article>;
}

function AnswerField({ row, error, na, setNa, evidence }: {
  row: Answer; error?: string; na: boolean; setNa(value: boolean): void; evidence: React.ReactNode;
}) {
  const { id, kind, selected, options } = row;
  const dates = selectedDates(row);
  return <fieldset className={s.answer} id={`resposta-${id}`}>
    <legend>{row.index === null ? '' : `${row.index}. `}{row.title}{row.required ? ' *' : ''}</legend>
    {row.description && <p className={s.muted}>{row.description}</p>}
    {row.unit && <p className={s.muted}>Unidade · {row.unit.replace(/_/g, ' ')}</p>}
    {row.flagged && <span className={s.alertBadge}>Correção solicitada</span>}
    <fieldset className={s.answerFields} disabled={na} hidden={na} aria-label={row.title}>
      {evidence}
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
