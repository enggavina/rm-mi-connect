'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil, X } from 'lucide-react';
import { cellStatusLabels, cellStatuses, type CellStatus } from '@/server/web/cell-statuses';
import type { CellStatusSubmission, cellStatusRequirements } from '@/server/operation/cell-status';
import s from './operation.module.css';

type Current = { current: CellStatus; proof: string };
type Requirements = ReturnType<typeof cellStatusRequirements>;
type Receipt = { value: CellStatus; protocol: string };
const readErrors = {
  session: 'Identifique novamente o operador para consultar o status.',
  forbidden: 'O dispositivo ou o operador perdeu acesso à célula.',
  missing: 'O projeto deixou de estar disponível nesta célula.',
  unavailable: 'Não foi possível consultar o status da célula.',
};
const writeErrors = {
  session: 'Identifique novamente o mesmo operador e volte para tentar o mesmo envio.',
  forbidden: 'O dispositivo ou o operador perdeu acesso à célula.',
  missing: 'O projeto deixou de estar disponível nesta célula.',
  invalid: 'O servidor recusou o status. Confira os requisitos atualizados antes de enviar novamente.',
  conflict: 'Este protocolo já está associado a outro envio.',
  unavailable: 'O envio ainda não foi confirmado. Tente o mesmo envio nesta página.',
};

function operationCellStatusLabel(status: string) {
  return Object.hasOwn(cellStatusLabels, status) ? cellStatusLabels[status as CellStatus] : status;
}

export function OperationCellStatus({ endpoint, title, status }: { endpoint: string; title: string; status: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const pickerTrigger = useRef<HTMLButtonElement>(null);
  const cancelPickerButton = useRef<HTMLButtonElement>(null);
  const attempt = useRef<CellStatusSubmission | null>(null);
  const sending = useRef(false);
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<Current | null>(null);
  const [selected, setSelected] = useState<CellStatus | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [search, setSearch] = useState('');
  const [readError, setReadError] = useState<keyof typeof readErrors | null>(null);
  const [readRetry, setReadRetry] = useState(0);
  const [requirements, setRequirements] = useState<Requirements | null>(null);
  const [requirementsError, setRequirementsError] = useState(false);
  const [requirementsRetry, setRequirementsRetry] = useState(0);
  const [writeError, setWriteError] = useState<keyof typeof writeErrors | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!open || attempt.current) return;
    const request = new AbortController();
    fetch(endpoint, { cache: 'no-store', redirect: 'error', signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]) })
      .then(async response => {
        const data = await response.json();
        if (request.signal.aborted) return;
        if (response.ok) {
          setCurrent(data);
          setSelected(data.current === 'finalizado' ? 'para_execu__o' : data.current);
        } else {
          setReadError(Object.hasOwn(readErrors, data.status) ? data.status : 'unavailable');
        }
      }).catch(() => { if (!request.signal.aborted) setReadError('unavailable'); });
    return () => request.abort();
  }, [endpoint, open, readRetry]);

  const reopening = (current?.current ?? status) === 'finalizado';
  const finalizing = selected === 'finalizado' && selected !== current?.current;
  const needsRequirements = open && finalizing && !attempt.current;
  useEffect(() => {
    if (!needsRequirements) return;
    const request = new AbortController();
    fetch(`${endpoint}?requisitos=1`, { cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25_000)]) })
      .then(async response => {
        if (!response.ok) throw new Error('Requisitos indisponíveis.');
        const data = await response.json();
        if (!request.signal.aborted) setRequirements(data);
      }).catch(() => { if (!request.signal.aborted) setRequirementsError(true); });
    return () => request.abort();
  }, [endpoint, needsRequirements, requirementsRetry]);

  function resetRequirements() {
    setRequirements(null);
    setRequirementsError(false);
  }

  function close() {
    setOpen(false);
    setChoosing(false);
    setSearch('');
    if (receipt) router.refresh();
    if (!attempt.current) {
      setCurrent(null);
      setSelected(null);
      setReadError(null);
      setWriteError(null);
      resetRequirements();
    }
  }

  function closePicker(next?: CellStatus) {
    setChoosing(false);
    setSearch('');
    if (next && next !== selected) {
      setSelected(next);
      setWriteError(null);
      resetRequirements();
    }
    requestAnimationFrame(() => pickerTrigger.current?.focus());
  }

  const canFinalize = requirements?.missingForms === 0 && requirements.missingPhotos === 0;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || receipt || !current || !selected || selected === current.current
      || (!attempt.current && finalizing && !canFinalize)) return;
    const submission = attempt.current ?? { proof: current.proof, protocol: crypto.randomUUID(), status: selected };
    attempt.current = submission;
    sending.current = true;
    setPending(true);
    setWriteError(null);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submission), signal: AbortSignal.timeout(40_000) });
      const data = await response.json();
      if (response.ok && data.status === 'ok' && data.protocol === submission.protocol && data.value === submission.status) {
        setReceipt({ value: data.value, protocol: data.protocol });
        return;
      }
      setWriteError(Object.hasOwn(writeErrors, data.status) ? data.status : 'unavailable');
      if (response.status === 422 && data.status === 'invalid') {
        attempt.current = null;
        resetRequirements();
        setRequirementsRetry(retry => retry + 1);
      }
    } catch {
      setWriteError('unavailable');
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const label = operationCellStatusLabel(receipt?.value ?? current?.current ?? status);
  const options = choosing ? cellStatuses.filter(option => cellStatusLabels[option].toLocaleLowerCase().includes(search.toLocaleLowerCase())) : [];
  return <>
    <button className={s.statusTrigger} type="button" aria-label={reopening ? `Reabrir célula · ${title}` : `Alterar status ${label} · ${title}`} onClick={() => {
      setOpen(true);
      dialog.current?.showModal();
    }}>
      <span className={s.badge}>{reopening ? 'Reabrir célula' : label}</span><Pencil aria-hidden="true" size={15} />
      {attempt.current && !receipt && <span className={s.alertBadge}>Envio pendente</span>}
    </button>
    <dialog ref={dialog} className={s.selectionDialog} aria-label={choosing ? 'Novo status' : `Status da célula · ${title}`}
      onClose={close} onCancel={event => {
        if (choosing) closePicker();
        if (choosing || sending.current) event.preventDefault();
      }}>
      {choosing ? <div className={s.selectionPicker}>
        <div className={s.cardHeader}>
          <h3>Novo status</h3>
          <button ref={cancelPickerButton} type="button" className={s.selectionCancel} onClick={() => closePicker()}>
            <X size={20} aria-hidden="true" />Cancelar
          </button>
        </div>
        <label className={s.field}>Buscar
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <div className={s.selectionOptions}>
          {options.map(option => <button key={option} className={option === selected ? s.primaryButton : s.secondaryButton}
              aria-pressed={option === selected} type="button" onClick={() => closePicker(option)}>
              {option === selected && <span aria-hidden="true">✓</span>}{cellStatusLabels[option]}
            </button>)}
          {!options.length && <p className={s.notice} role="status">Nenhum resultado para esta busca.</p>}
        </div>
      </div> : <div className={s.statusDialogBody}>
        <h3>Status da célula · {title}</h3>
        <p>Status atual: {label}</p>
        {receipt ? <>
          <p className={s.notice} role="status">Alteração confirmada no banco.</p>
          <p className={s.statusProtocol}>Protocolo: <code>{receipt.protocol}</code></p>
        </> : !current ? readError ? <>
          <p className={s.errorNotice} role="alert">{readErrors[readError]}</p>
          <button className={s.secondaryButton} type="button" onClick={() => {
            setReadError(null);
            setReadRetry(retry => retry + 1);
          }}>Tentar carregar status</button>
        </> : <p className={s.notice} role="status">Consultando o status da célula…</p> :
          <form className={s.statusDialogBody} onSubmit={save} aria-busy={pending}>
             {reopening ? <p className={s.notice}>A célula voltará para Em execução e os registros existentes serão preservados.</p>
              : <div className={s.field}><span>Novo status</span>
              <button ref={pickerTrigger} type="button" className={s.secondaryButton} disabled={!!attempt.current}
                aria-label={`Novo status · ${selected ? cellStatusLabels[selected] : 'Selecionar'}`} aria-haspopup="dialog" onClick={() => {
                  setChoosing(true);
                  requestAnimationFrame(() => cancelPickerButton.current?.focus());
                }}>
                {selected ? cellStatusLabels[selected] : 'Selecionar…'}
              </button>
            </div>}
            {needsRequirements && (requirementsError ? <>
              <p className={s.errorNotice} role="alert">Não foi possível conferir os formulários e as fotos obrigatórias.</p>
              <button type="button" className={s.secondaryButton} onClick={() => {
                resetRequirements();
                setRequirementsRetry(retry => retry + 1);
              }}>Tentar carregar requisitos</button>
            </> : !requirements ? <p className={s.notice} role="status">Carregando formulários e fotos para verificar a finalização…</p>
              : canFinalize ? <p className={s.notice} role="status">Todos os formulários vinculados e fotos obrigatórias estão registrados.</p>
              : <p className={s.errorNotice} role="alert">
                Faltam {requirements.missingForms} formulário(s) e {requirements.missingPhotos} foto(s) obrigatória(s).
                {' '}Complete os itens antes de finalizar.
              </p>)}
            {writeError && <p className={s.errorNotice} role="alert">{writeErrors[writeError]}</p>}
            {writeError === 'session' && <a className={s.secondaryButton} href="/operacao/login" target="_blank" rel="noreferrer">
              Renovar acesso em outra aba
            </a>}
            <button className={s.primaryButton} type="submit" disabled={pending || !selected || selected === current.current
              || (!attempt.current && finalizing && !canFinalize) || writeError === 'missing' || writeError === 'forbidden' || writeError === 'conflict'}>
              {pending ? 'Salvando status…' : attempt.current ? 'Tentar o mesmo envio' : reopening ? 'Confirmar reabertura' : 'Salvar status'}
            </button>
          </form>}
        <button className={s.secondaryButton} type="button" onClick={() => dialog.current?.close()} disabled={pending}>Fechar</button>
      </div>}
    </dialog>
  </>;
}
