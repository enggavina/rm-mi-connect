'use client';
import { displayProjectNumber } from '@/shared/project-number';

import { useEffect, useRef, useState } from 'react';
import type { ExecutionEntry, ExecutionReceipt, ExecutionSnapshot, ExecutionSubmission } from '@/server/operation/project-execution';
import s from './operation.module.css';

const actions = { start: 'Iniciar trabalho', pause: 'Pausar trabalho', resume: 'Retomar trabalho', finish: 'Encerrar apontamento' };
const states = { running: 'Em andamento', paused: 'Pausado', finished: 'Apontamento encerrado', review: 'Aguardando revisão', void: 'Anulado pela gestão' };
type Reason = NonNullable<ExecutionSubmission['reason']>;
const reasons: Record<Reason, string> = {
  material: 'Material', cliente: 'Cliente', engenharia: 'Engenharia', ferramenta: 'Ferramenta',
  maquina: 'Máquina', manutencao: 'Manutenção', transporte: 'Transporte', servico_externo: 'Serviço externo',
  intervalo: 'Intervalo', outro: 'Outro motivo',
};
const reviewReasons: Record<string, string> = {
  missing_start: 'O início deste apontamento não foi confirmado.',
  unresolved_evidence: 'Há registros anteriores deste apontamento aguardando conferência.',
  after_management_review: 'Este registro chegou após uma conferência da gestão.',
  duplicate_start: 'Já existe um início registrado para este apontamento.',
  previous_event_mismatch: 'A sequência recebida difere do último registro confirmado.',
  invalid_transition: 'A ação recebida não corresponde à situação confirmada do apontamento.',
  allocation_changed: 'As condições da etapa mudaram desde o registro no dispositivo.',
  another_open_session: 'Já existe outro apontamento aberto para esta etapa.',
  operator_already_running: 'Existe outro trabalho em andamento para este operador.',
};
const reviewLabel = (reason: string | null) => reason && Object.hasOwn(reviewReasons, reason)
  ? reviewReasons[reason] : 'O apontamento precisa ser conferido pela gestão.';
const date = (value: string | null) => value ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'Não confirmado';

const problems = {
  session: 'Identifique novamente o mesmo operador e volte a esta aba.',
  forbidden: 'Confira o acesso à célula e a identidade do operador.',
  missing: 'A etapa não está mais disponível.',
  invalid: 'Revise os dados do apontamento.',
  conflict: 'O protocolo já está associado a outro envio. Atualize a consulta.',
  unavailable: 'O envio ainda não foi confirmado. Mantenha esta página aberta e tente o mesmo protocolo.',
};
type Problem = keyof typeof problems;
type Draft = { submission: ExecutionSubmission; attempted: boolean };
const problemFor = (status: unknown): Problem => typeof status === 'string' && Object.hasOwn(problems, status) ? status as Problem : 'unavailable';

export function OperationExecution({ entry, endpoint, operator }: { entry: ExecutionEntry; endpoint: string; operator: string }) {
  const [current, setCurrent] = useState(entry);
  const [note, setNote] = useState('');
  const [minutes, setMinutes] = useState('');
  const [reason, setReason] = useState<Reason | ''>('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [receipt, setReceipt] = useState<ExecutionReceipt | null>(null);
  const [busy, setBusy] = useState<'read' | 'write' | null>(null);
  const [fresh, setFresh] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [validation, setValidation] = useState('');
  const lock = useRef(false);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const errorNotice = useRef<HTMLDivElement>(null);
  const receiptNotice = useRef<HTMLDivElement>(null);
  const { allocation, session, running_session } = current.snapshot;
  const running = session?.state === 'running';
  const paused = session?.state === 'paused';
  const closed = allocation.retired || !allocation.visible || allocation.blocked || allocation.project_closed
    || allocation.status === 'finalizado' || allocation.status === 'n_a';
  const otherWork = running_session && running_session.allocation_id !== allocation.id ? running_session : null;
  const disabled = !fresh || !!busy || !!draft;

  useEffect(() => {
    const target = problem ? errorNotice.current : receipt ? receiptNotice.current : draft && !draft.attempted ? reviewHeading.current : null;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  }, [draft, problem, receipt]);

  function prepare(kind: ExecutionSubmission['kind']) {
    setValidation('');
    setProblem(null);
    setReceipt(null);
    const text = note.trim();
    const effort = minutes.trim();
    if (kind === 'pause' && !reason) return setValidation('Escolha o motivo da pausa.');
    if (kind === 'pause' && reason === 'outro' && text.length < 3) return setValidation('Descreva o motivo da pausa na observação.');
    if (kind === 'finish' && effort && (!/^\d{1,7}$/.test(effort) || Number(effort) > 1_000_000)) {
      return setValidation('Informe um número inteiro de minutos entre 0 e 1.000.000.');
    }
    if (kind !== 'start' && !session?.last_event_id) return setValidation('Atualize a consulta antes de registrar a atividade.');
    setDraft({ attempted: false, submission: {
      proof: current.proof, protocol: crypto.randomUUID(), kind,
      session: kind === 'start' ? crypto.randomUUID() : session!.id,
      previous: kind === 'start' ? null : session!.last_event_id,
      occurredAt: new Date().toISOString(), note: text || null,
      reason: kind === 'pause' && reason ? reason : null,
      minutes: kind === 'finish' && effort ? Number(effort) : null,
    } });
  }

  async function refresh() {
    setBusy('read');
    setFresh(false);
    setProblem(null);
    setValidation('');
    try {
      const response = await fetch(endpoint, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000) });
      const result = await response.json();
      if (!response.ok || result.status !== 'ok') return setProblem(problemFor(result.status));
      if (result.entry.snapshot.operator_id !== entry.snapshot.operator_id) return setProblem('session');
      setCurrent(result.entry);
      setFresh(true);
    } catch {
      setProblem('unavailable');
    } finally {
      setBusy(null);
      lock.current = false;
    }
  }

  async function confirm() {
    if (!draft || lock.current) return;
    lock.current = true;
    setBusy('write');
    setProblem(null);
    setDraft({ ...draft, attempted: true });
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft.submission), signal: AbortSignal.timeout(35_000) });
      const result = await response.json();
      if (!response.ok || result.status !== 'ok') {
        const status = problemFor(result.status);
        setProblem(status);
        if (status === 'invalid' || status === 'conflict') {
          setDraft(null);
          setFresh(status === 'invalid');
        }
      } else if (result.receipt?.event_id === draft.submission.protocol) {
        setReceipt(result.receipt);
        setDraft(null);
        setNote('');
        setMinutes('');
        setReason('');
        return await refresh();
      } else {
        setProblem('unavailable');
      }
    } catch {
      setProblem('unavailable');
    }
    setBusy(null);
    lock.current = false;
  }

  const feedback = problem && <div ref={errorNotice} className={`${s.errorNotice} ${s.executionFeedback}`} role="alert" tabIndex={-1}>
    {problem === 'unavailable' && !draft ? 'Não foi possível atualizar a consulta. Tente novamente.' : problems[problem]}
    {problem === 'session' && <a href="/operacao/login" target="_blank" rel="noreferrer"> Identificar operador em outra aba</a>}
  </div>;
  return <>
    <button type="button" className={s.secondaryButton} disabled={!!busy || !!draft} onClick={() => {
      if (lock.current) return;
      lock.current = true;
      void refresh();
    }}>{busy === 'read' ? 'Atualizando consulta…' : 'Atualizar consulta'}</button>
    {!draft && feedback}
    {receipt && <div ref={receiptNotice} className={`${s.notice} ${s.executionFeedback}`} role="status" tabIndex={-1}>
      <strong>{receipt.disposition === 'review' ? 'Recebido para revisão' : 'Apontamento enviado e confirmado'}</strong>
      <p className={s.statusProtocol}>Protocolo {receipt.event_id}</p>
      {receipt.disposition === 'review' && <p>{reviewLabel(receipt.review_reason)}</p>}
    </div>}
    <section className={s.card} aria-label="Situação do apontamento" aria-busy={busy === 'read'}>
      <h2>{displayProjectNumber(allocation.numero_projeto) || 'Projeto sem OS'} · {allocation.cell_name || 'Célula'}</h2>
      <p>{operator}</p>
      <span className={session?.needs_review ? s.alertBadge : s.badge}>{session ? states[session.state] : 'Sem apontamento aberto nesta etapa'}</span>
      <p className={s.muted}>Consulta confirmada em {date(current.snapshot.as_of)}.</p>
      {session && <>
        <p className={s.muted}>Último horário informado em {date(session.last_captured_at)}</p>
        <p className={s.muted}>Último recebimento confirmado em {date(session.last_received_at)}</p>
        {session.confirmed_minutes !== null && <p>{session.confirmed_minutes} minutos informados {session.effort_source === 'manager' ? 'pela gestão' : 'pelo operador'}.</p>}
        {session.clock_warning && <div className={s.errorNotice}>Há horários que precisam de conferência. Consulte a gestão para reconciliar divergências.</div>}
      </>}
    </section>
    {closed && <div className={s.notice}>Esta etapa está bloqueada, oculta ou encerrada. O início e a retomada estão indisponíveis. Um apontamento anterior pode ser encerrado para conferência da gestão.</div>}
    {otherWork && <section className={s.card}>
      <div className={s.notice}>Existe um apontamento em andamento em outra etapa. Pause ou encerre esse trabalho antes de iniciar ou retomar outro.</div>
      <a className={s.secondaryButton} href={`/operacao/celulas/${otherWork.cell_id}/projetos/${otherWork.project_id}/execucao/${otherWork.allocation_id}`}>Abrir trabalho em andamento</a>
    </section>}
    <section className={s.card} aria-label="Registrar atividade">
      <h2>Registrar atividade</h2>
      <div className={s.notice}>Os horários são informados pelo dispositivo. Você declara os minutos trabalhados ao encerrar.</div>
      <label className={s.field}>Observação (opcional)
        <textarea value={note} maxLength={1000} onChange={event => setNote(event.target.value)} disabled={disabled} />
      </label>
      {running && <PausePicker value={reason} onChange={setReason} disabled={disabled} />}
      {(running || paused) && <label className={s.field}>Minutos trabalhados ao encerrar (opcional)
        <input value={minutes} inputMode="numeric" maxLength={7} onChange={event => setMinutes(event.target.value)}
          placeholder="Deixe em branco quando não informado" disabled={disabled} />
      </label>}
      {validation && <p className={s.fieldError} role="alert">{validation}</p>}
      {!running && !paused && <button type="button" className={s.primaryButton} onClick={() => prepare('start')} disabled={disabled || closed || !!running_session}>{actions.start}</button>}
      {running && <button type="button" className={s.secondaryButton} onClick={() => prepare('pause')} disabled={disabled}>{actions.pause}</button>}
      {paused && <button type="button" className={s.primaryButton} onClick={() => prepare('resume')} disabled={disabled || closed || !!running_session}>{actions.resume}</button>}
      {(running || paused) && <button type="button" className={s.primaryButton} onClick={() => prepare('finish')} disabled={disabled}>{actions.finish}</button>}
    </section>
    {draft && <section className={s.card} aria-label="Revisar antes de registrar">
      <h2 ref={reviewHeading} className={s.executionFeedback} tabIndex={-1}>Revisar antes de registrar</h2>
      <p>{actions[draft.submission.kind]}</p>
      <p>Horário do dispositivo {date(draft.submission.occurredAt)}</p>
      {draft.submission.reason && <p>Motivo da pausa · {reasons[draft.submission.reason]}</p>}
      {draft.submission.note && <p>{draft.submission.note}</p>}
      {draft.submission.kind === 'finish' && <p>Minutos trabalhados · {draft.submission.minutes ?? 'não informados'}</p>}
      <div className={s.notice}>Ao confirmar, o registro será enviado para a oficina.</div>
      {feedback}
      <button type="button" className={s.primaryButton} disabled={!!busy} onClick={() => void confirm()}>
        {busy === 'write' ? 'Enviando apontamento…' : draft.attempted ? 'Confirmar com o mesmo protocolo' : 'Confirmar registro'}
      </button>
      <button type="button" className={s.secondaryButton} disabled={!!busy || draft.attempted} onClick={() => setDraft(null)}>Voltar e corrigir</button>
    </section>}
    <ExecutionHistory snapshot={current.snapshot} />
  </>;
}

function PausePicker({ value, onChange, disabled }: { value: Reason | ''; onChange: (value: Reason) => void; disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const matching = (Object.keys(reasons) as Reason[]).filter(key =>
    reasons[key].toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  return <div className={s.field}>
    <span>Motivo da pausa</span>
    <button type="button" className={s.secondaryButton} aria-label={value ? `Motivo da pausa · ${reasons[value]}` : 'Selecionar motivo da pausa'}
      onClick={() => { setSearch(''); dialog.current?.showModal(); }} disabled={disabled}>{value ? reasons[value] : 'Selecionar…'}</button>
    <dialog ref={dialog} className={s.selectionDialog} aria-label="Motivo da pausa">
      <div className={s.selectionPicker}>
        <div className={s.cardHeader}>
          <h3>Motivo da pausa</h3>
          <button type="button" className={s.selectionCancel} onClick={() => dialog.current?.close()}>Cancelar</button>
        </div>
        <label className={s.field}>Buscar motivo<input value={search} onChange={event => setSearch(event.target.value)} /></label>
        <div className={s.selectionOptions}>{matching.map(key => <button type="button" key={key}
          className={key === value ? s.primaryButton : s.secondaryButton} aria-pressed={key === value}
          onClick={() => { onChange(key); dialog.current?.close(); }}>{reasons[key]}</button>)}</div>
        {!matching.length && <p className={s.muted}>Nenhum motivo encontrado.</p>}
      </div>
    </dialog>
  </div>;
}

function ExecutionHistory({ snapshot }: { snapshot: ExecutionSnapshot }) {
  return <>
    {(snapshot.review_sessions_total > 0 || snapshot.session?.needs_review) && <section className={s.card}>
      <h2>Apontamentos para revisão</h2>
      <div className={s.notice}>A gestão pode conferir ou anular os apontamentos recebidos sem perder o histórico.</div>
      {snapshot.review_sessions.map(row => <p className={s.muted} key={row.id}>Sessão {row.id.slice(0, 8)} · {states[row.state]}</p>)}
      {!snapshot.review_sessions_complete && <p className={s.muted}>Exibindo {snapshot.review_sessions.length} de {snapshot.review_sessions_total} sessões para revisão.</p>}
    </section>}
    <section className={s.card}>
      <h2>Histórico confirmado</h2>
      {!snapshot.events_complete && <p className={s.muted}>Exibindo {snapshot.events.length} de {snapshot.events_total} eventos.</p>}
      {!snapshot.events.length && <p className={s.muted}>Nenhum evento confirmado nesta consulta.</p>}
      <ul className={s.activityRows}>{snapshot.events.map(event => <li key={event.id}>
        <span className={event.disposition === 'review' ? s.alertBadge : s.badge}>{event.disposition === 'review' ? 'Recebido para revisão' : 'Confirmado'}</span>
        <p>{actions[event.kind]} · {date(event.occurred_at)}</p>
        <p className={s.muted}>Recebido em {date(event.received_at)}</p>
        {event.pause_reason && <p className={s.muted}>{reasons[event.pause_reason]}</p>}
        {event.note && <p className={s.muted}>{event.note}</p>}
        {event.effort_minutes !== null && <p className={s.muted}>{event.effort_minutes} minutos informados.</p>}
        {event.review_reason && <p className={s.muted}>{reviewLabel(event.review_reason)}</p>}
      </li>)}</ul>
    </section>
    {!!snapshot.reviews_total && <section className={s.card}>
      <h2>Conferências da gestão</h2>
      {!snapshot.reviews_complete && <p className={s.muted}>Exibindo {snapshot.reviews.length} de {snapshot.reviews_total} conferências.</p>}
      <ul className={s.activityRows}>{snapshot.reviews.map(row => <li key={row.id}>
        <p>{row.action === 'void' ? 'Apontamento anulado' : 'Encerramento conferido'} · {row.actor_name || 'Gestão'}</p>
        <p className={s.muted}>{date(row.created_at)} · {row.reason}</p>
        {row.reported_finished_at && <p className={s.muted}>Encerramento em {date(row.reported_finished_at)}</p>}
        {row.effort_minutes !== null && <p className={s.muted}>{row.effort_minutes} minutos confirmados.</p>}
        {row.note && <p className={s.muted}>{row.note}</p>}
      </li>)}</ul>
    </section>}
  </>;
}
