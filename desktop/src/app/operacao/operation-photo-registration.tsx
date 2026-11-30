'use client';

import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { MAX_OPERATION_PHOTO_CAPTION, MAX_OPERATION_PHOTO_TITLE } from '@/shared/operation-photo';
import type { loadBrowserProjectPhotoEntry } from '@/server/operation/session';
import { OperationPhotoInput } from './operation-photo-input';
import { OperationPhotoPreview } from './operation-project-activity';
import styles from './operation.module.css';

type Entry = Extract<Awaited<ReturnType<typeof loadBrowserProjectPhotoEntry>>, { status: 'ok' }>['data'];
type Slot = Entry['slots'][number];
type Receipt = { protocol: string; photo: string; remainingRequired: number };
type Attempt = { protocol: string; metadata: string; file: File };
const errors = {
  session: 'Identifique novamente o mesmo operador e volte para tentar o mesmo envio.',
  forbidden: 'O acesso ao projeto ou a identidade do operador mudou.',
  missing: 'O projeto ou o item obrigatório deixou de estar disponível nesta célula.',
  blocked: 'O registro de fotos está bloqueado pelo planejamento.',
  invalid: 'Confira o título, o comentário e a foto antes de enviar.',
  tooLarge: 'Selecione uma foto de até 15 MiB.',
  format: 'Selecione uma foto JPEG ou PNG.',
  conflict: 'Este protocolo já está associado a outro envio.',
  unavailable: 'O envio ainda não foi confirmado. Mantenha esta página aberta e tente o mesmo envio.',
};

function PhotoEditor({ endpoint, gallery, proof, slot }: { endpoint: string; gallery: string; proof: string | null; slot?: Slot }) {
  const router = useRouter();
  const attempt = useRef<Attempt | null>(null);
  const sending = useRef(false);
  const [open, setOpen] = useState(!slot?.hasPhoto);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<keyof typeof errors | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || receipt || !proof || !file || preparing || (!slot && !title.trim())) return;
    const protocol = attempt.current?.protocol ?? crypto.randomUUID();
    const submission = attempt.current ?? { protocol, file, metadata: JSON.stringify({ proof, protocol, title, caption }) };
    attempt.current = submission;
    const form = new FormData();
    form.set('input', submission.metadata);
    form.set('file', submission.file, submission.file.name);
    sending.current = true;
    setPending(true);
    setProblem(null);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', redirect: 'error', body: form, signal: AbortSignal.timeout(95_000) });
      const result = await response.json();
      if (response.ok && result.status === 'ok' && result.protocol === submission.protocol
        && typeof result.photo === 'string' && (!slot || result.photo === slot.id)
        && Number.isInteger(result.remainingRequired) && result.remainingRequired >= 0) {
        setReceipt({ protocol: result.protocol, photo: result.photo, remainingRequired: result.remainingRequired });
        attempt.current = null;
        setFile(null);
        setOpen(false);
        router.refresh();
        return;
      }
      setProblem(Object.hasOwn(errors, result.status) ? result.status : 'unavailable');
      if ([413, 415, 422].includes(response.status)) attempt.current = null;
    } catch {
      setProblem('unavailable');
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  function startAnother() {
    setReceipt(null);
    setProblem(null);
    setCaption('');
    setTitle('');
    setOpen(true);
  }

  const registered = slot?.hasPhoto || receipt;
  const label = slot?.title || (receipt && title) || 'Adicionar foto complementar';
  const status = receipt ? 'Envio confirmado' : attempt.current ? 'Envio pendente' : registered ? 'Registrada' : slot ? 'Foto pendente' : 'Nova foto';
  return <section className={styles.card} aria-label={label}>
    <div className={styles.row}><span className={styles.badge}>{slot ? 'Obrigatória' : 'Complementar'}</span>
      <span className={receipt || registered ? styles.badge : styles.alertBadge}>{status}</span></div>
    <h2>{label}</h2>
    {slot?.description && <p className={styles.muted}>{slot.description}</p>}
    {registered && <>
      <OperationPhotoPreview key={receipt?.protocol ?? slot?.id} label={label} endpoint={`${gallery}/${receipt?.photo || slot?.id}`} />
      {slot?.caption && <p className={styles.commentText}>{slot.caption}</p>}
    </>}
    {receipt && <>
      <p className={styles.notice} role="status">Foto confirmada no banco.</p>
      <p className={styles.statusProtocol}>Protocolo: <code>{receipt.protocol}</code></p>
      <p className={styles.muted}>{receipt.remainingRequired} {receipt.remainingRequired === 1 ? 'foto obrigatória pendente' : 'fotos obrigatórias pendentes'}</p>
      <a className={styles.secondaryButton} href={gallery}>Abrir galeria</a>
    </>}
    {proof && !open && <button type="button" className={styles.secondaryButton} onClick={startAnother}>
      {slot ? 'Registrar outra foto neste item' : 'Adicionar outra foto complementar'}
    </button>}
    {proof && open && <form className={styles.loginForm} onSubmit={save} aria-busy={pending}>
      {!slot && <label className={styles.field}>Título da foto *
        <input value={title} required maxLength={MAX_OPERATION_PHOTO_TITLE} placeholder="Digite o título da foto"
          readOnly={!!attempt.current} onChange={event => setTitle(event.target.value)} />
      </label>}
      <OperationPhotoInput file={file} disabled={!!attempt.current} onChange={setFile} onPreparing={setPreparing} />
      <label className={styles.field}>Comentário da foto (opcional)
        <textarea value={caption} maxLength={MAX_OPERATION_PHOTO_CAPTION} readOnly={!!attempt.current}
          onChange={event => setCaption(event.target.value)} />
      </label>
      {problem && <p className={styles.errorNotice} role="alert">{errors[problem]}</p>}
      {problem === 'session' && <a className={styles.secondaryButton} href="/operacao/login" target="_blank" rel="noreferrer">Renovar acesso em outra aba</a>}
      <button className={styles.primaryButton} type="submit" disabled={pending || preparing || !file || (!slot && !title.trim()) || problem === 'conflict'}>
        {pending ? 'Enviando foto…' : attempt.current ? 'Tentar o mesmo envio' : 'Salvar foto'}
      </button>
    </form>}
  </section>;
}

export function OperationPhotoRegistration({ entry, project }: { entry: Entry; project: string }) {
  const [tab, setTab] = useState<'required' | 'extra'>('required');
  const requiredTab = useRef<HTMLButtonElement>(null);
  const extraTab = useRef<HTMLButtonElement>(null);
  const gallery = `${project}/galeria`;
  function changeWithKeyboard(event: KeyboardEvent<HTMLButtonElement>) {
    const next = event.key === 'Home' ? 'required' : event.key === 'End' ? 'extra'
      : ['ArrowLeft', 'ArrowRight'].includes(event.key) ? (tab === 'required' ? 'extra' : 'required') : null;
    if (!next) return;
    event.preventDefault();
    setTab(next);
    (next === 'required' ? requiredTab : extraTab).current?.focus();
  }
  return <>
    <div className={styles.photoTabs} role="tablist" aria-label="Tipo de foto">
      <button id="photo-required-tab" type="button" role="tab" ref={requiredTab} aria-selected={tab === 'required'} aria-controls="photo-required-list"
        tabIndex={tab === 'required' ? 0 : -1} onClick={() => setTab('required')} onKeyDown={changeWithKeyboard}>Obrigatórias</button>
      <button id="photo-extra-tab" type="button" role="tab" ref={extraTab} aria-selected={tab === 'extra'} aria-controls="photo-extra-list"
        tabIndex={tab === 'extra' ? 0 : -1} onClick={() => setTab('extra')} onKeyDown={changeWithKeyboard}>Complementares</button>
    </div>
    {entry.blocked && <p className={styles.errorNotice} role="alert">{entry.blocked}</p>}
    <div role="tabpanel" id="photo-required-list" aria-labelledby="photo-required-tab" className={styles.photoRegistration} hidden={tab !== 'required'}>
      <span className={styles.badge}>{entry.slots.length} {entry.slots.length === 1 ? 'item obrigatório definido' : 'itens obrigatórios definidos'}</span>
      {!entry.slots.length && <p className={styles.notice}>Nenhuma foto obrigatória definida para esta célula neste projeto.</p>}
      {entry.slots.map(slot => <PhotoEditor endpoint={`${project}/registro-fotos/enviar`} gallery={gallery} proof={slot.proof} slot={slot} key={slot.id} />)}
    </div>
    <div role="tabpanel" id="photo-extra-list" aria-labelledby="photo-extra-tab" className={styles.photoRegistration} hidden={tab !== 'extra'}>
      <p>Registre as evidências adicionais necessárias ao projeto. Digite um título para identificar cada foto.</p>
      <PhotoEditor endpoint={`${project}/registro-fotos/enviar`} gallery={gallery} proof={entry.proof} />
    </div>
  </>;
}
