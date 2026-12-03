'use client';

import { useEffect, useRef, useState } from 'react';
import type { StageApprovalEntry, StageApprovalReceipt, StageApprovalSubmission } from '@/server/operation/stage-approvals';
import { StageMovementConfirmation } from '../../components/web/stage-movement-confirmation';
import { recordedMovement } from '../../shared/stage-movement';
import { cellStatusLabels } from '@/server/web/cell-statuses';
import s from './operation.module.css';

const actionLabels = { liberar: 'Liberar', retornar: 'Retornar', aprovar: 'Aprovar' };
const stageLabels = { nulo: 'Ag. aprovação', aprovado: 'Aprovado', reprovado: 'Retornado' };
const messages = {
  session: 'Identifique novamente o mesmo operador e volte a esta aba.',
  forbidden: 'Seu operador ou dispositivo não tem acesso a esta decisão.',
  missing: 'A etapa não está mais disponível para consulta.',
  invalid: 'Confira a decisão selecionada e a observação.',
  changed: 'A decisão deixou de estar disponível. Consulte a situação atual antes de enviar.',
  conflict: 'O protocolo já está associado a outro envio. Atualize a consulta.',
  unavailable: 'A decisão ainda não foi confirmada. Tente o mesmo envio.',
};
type Problem = keyof typeof messages;
type Stage = StageApprovalEntry['stages'][number];
type Action = StageApprovalSubmission['action'];
const problemFor = (status: unknown): Problem => typeof status === 'string' && Object.hasOwn(messages, status) ? status as Problem : 'unavailable';
const localDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Sao_Paulo' });

export function OperationStageApprovals({ entry, endpoint, cellHref, operator }: {
  entry: StageApprovalEntry; endpoint: string; cellHref: string; operator: string;
}) {
  const [current, setCurrent] = useState(entry);
  const [pending, setPending] = useState<StageApprovalSubmission | null>(null);
  const [receipt, setReceipt] = useState<StageApprovalReceipt | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<'read' | 'write' | null>(null);
  const [fresh, setFresh] = useState(true);
  const lock = useRef(false);
  const feedbackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!receipt && !problem) return;
    feedbackRef.current?.focus({ preventScroll: true });
    feedbackRef.current?.scrollIntoView({ block: 'nearest' });
  }, [receipt, problem]);

  async function refresh() {
    setFresh(false);
    setBusy('read');
    setProblem(null);
    try {
      const response = await fetch(endpoint, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000) });
      const result = await response.json();
      if (!response.ok || result.status !== 'ok') return setProblem(problemFor(result.status));
      if (result.entry.operatorId !== entry.operatorId) return setProblem('session');
      setCurrent(result.entry);
      setFresh(true);
    } catch {
      setProblem('unavailable');
    } finally {
      setBusy(null);
      lock.current = false;
    }
  }

  async function send(submission: StageApprovalSubmission) {
    if (lock.current) return;
    lock.current = true;
    setPending(submission);
    setProblem(null);
    setReceipt(null);
    setBusy('write');
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submission), signal: AbortSignal.timeout(35_000) });
      const result = await response.json();
      if (response.ok && result.status === 'ok' && result.receipt?.protocol === submission.protocol) {
        setReceipt(result.receipt);
        setPending(null);
        return await refresh();
      }
      const issue = problemFor(result.status);
      setProblem(issue);
      if (issue === 'invalid' || issue === 'changed' || issue === 'conflict') {
        setPending(null);
        setFresh(issue === 'invalid');
      }
    } catch {
      setProblem('unavailable');
    }
    setBusy(null);
    lock.current = false;
  }

  const error = problem && <div ref={feedbackRef} className={`${s.errorNotice} ${s.executionFeedback}`} role="alert" tabIndex={-1}>
    {problem === 'unavailable' && !pending ? 'Não foi possível atualizar as aprovações. Tente novamente.' : messages[problem]}
    {problem === 'session' && <a href="/operacao/login" target="_blank" rel="noreferrer"> Identificar operador em outra aba</a>}
  </div>;
  return <>
    <button type="button" className={s.secondaryButton} disabled={!!busy || !!pending} onClick={() => {
      if (lock.current) return;
      lock.current = true;
      void refresh();
    }}>{busy === 'read' ? 'Atualizando consulta…' : 'Atualizar consulta'}</button>
    {!pending && error}
    {receipt && <div ref={problem ? undefined : feedbackRef} className={`${s.notice} ${s.executionFeedback}`} role="status" tabIndex={-1}>
      <strong>Decisão registrada</strong>
      <p>{actionLabels[receipt.action]} · {stageLabels[receipt.status]} · {operator}</p>
      <p className={s.statusProtocol}>Protocolo {receipt.protocol}</p>
    </div>}
    {!current.available && <section className={s.card} aria-label="Etapa fora da lista">
      <p>Esta etapa saiu da lista de projetos ativos da célula. O histórico continua disponível.</p>
      <a href={cellHref} className={s.secondaryButton}>Voltar aos projetos da célula</a>
    </section>}
    {!current.stages.length && <div className={s.notice}>Nenhuma etapa de aprovação configurada para esta célula no projeto.</div>}
    {current.stages.map(stage => <ApprovalStage key={stage.id} stage={stage} cellStatus={current.cellStatus}
      disabled={!fresh || !!busy || !!pending} sending={busy === 'write' && pending?.stageId === stage.id}
      retry={pending?.stageId === stage.id && busy !== 'write' ? () => void send(pending) : undefined}
      feedback={pending?.stageId === stage.id ? error : null}
      submit={(action, note) => {
        if (stage.proof) void send({ stageId: stage.id, action, note, proof: stage.proof, protocol: crypto.randomUUID() });
      }} />)}
    <section className={s.card}>
      <h2>Histórico de decisões</h2>
      {current.history.length ? <ul className={s.activityRows}>{current.history.map(item => <li key={item.id}>
        <span className={item.status === 'reprovado' ? s.alertBadge : s.badge}>{stageLabels[item.status]}</span>
        <p>{item.author || 'Aprovador registrado'}</p>{item.movement && <p>{recordedMovement(item.movement)}</p>}
        <p className={s.muted}>{localDate.format(new Date(item.at))}</p>
      </li>)}</ul> : <p className={s.muted}>Nenhum registro de aprovação para esta célula.</p>}
    </section>
  </>;
}

function ApprovalStage({ stage, cellStatus, disabled, sending, submit, retry, feedback }: {
  stage: Stage; cellStatus: StageApprovalEntry['cellStatus']; disabled: boolean; sending: boolean;
  submit: (action: Action, note: string | null) => void; retry?: () => void; feedback: React.ReactNode;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState('');
  const [missingNote, setMissingNote] = useState(false);
  const label = stage.trigger === 'retornado' ? 'Etapa de retorno' : `Liberação · ${stage.trigger ? cellStatusLabels[stage.trigger] : 'Status não informado'}`;
  const decided = stage.status && stage.status !== 'nulo';
  const selected = action && stage.actions.includes(action) ? action : null;
  const movement = selected ? stage.movementOptions?.[selected] : null;
  const validMovement = !!movement && movement.kind !== 'invalid';
  return <section className={s.card} aria-label={label} aria-busy={sending}>
    <h2>{label}</h2>
    {stage.destination && <p>Destino · {stage.destination}</p>}
    <span className={stage.status === 'reprovado' ? s.alertBadge : s.badge}>{stageLabels[stage.status ?? 'nulo']}</span>
    {decided ? <>
      <p>Decisão registrada por {stage.decidedBy || 'aprovador responsável'}.</p>
      {stage.decidedAt && <p className={s.muted}>{localDate.format(new Date(stage.decidedAt))}</p>}
    </> : !stage.proof ? <div className={s.notice}>Sem decisão disponível para o seu perfil e o status atual da célula.
      {cellStatus && ` Status da célula · ${cellStatusLabels[cellStatus]}.`}</div> :
      <form className={s.approvalForm} onSubmit={event => {
        event.preventDefault();
        if (!selected || disabled || !validMovement) return;
        const text = note.trim();
        if (selected === 'retornar' && !text) return setMissingNote(true);
        submit(selected, text || null);
      }}>
        <label className={s.field}>Observação (obrigatória para retornar)
          <textarea value={note} maxLength={10_000} disabled={disabled} aria-invalid={missingNote}
            onChange={event => { setNote(event.target.value); setMissingNote(false); }} />
        </label>
        {missingNote && <p role="alert" className={s.fieldError}>Informe o motivo do retorno.</p>}
        <div className={s.row}>{stage.actions.map(option => <button key={option} type="button" disabled={disabled}
          className={selected === option ? s.primaryButton : s.secondaryButton} aria-pressed={selected === option}
          onClick={() => { setAction(option); setMissingNote(false); }}>{actionLabels[option]}</button>)}</div>
        {movement ? <StageMovementConfirmation movement={movement} stage={label} /> :
          selected && <div className={s.notice}>Atualize a consulta para conferir o destino.</div>}
        {selected && !disabled && <button type="button" className={s.secondaryButton} onClick={() => { setAction(null); setMissingNote(false); }}>Cancelar</button>}
        {feedback}
        {retry ? <button type="button" className={s.primaryButton} onClick={retry}>Tentar o mesmo envio</button>
          : <button type="submit" className={s.primaryButton} disabled={disabled || !selected || !validMovement}>
            {sending ? 'Enviando decisão…' : selected === 'liberar' ? 'Confirmar liberação' : 'Confirmar decisão'}
          </button>}
      </form>}
  </section>;
}
