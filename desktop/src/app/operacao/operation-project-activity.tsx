'use client';

import { useEffect, useRef, useState } from 'react';
import { date, display } from '@/components/web/ui';
import type { approvalsTimeline } from '@/server/operation/project-activity';
import s from './operation.module.css';

export function OperationFrontPhoto({ endpoint, title }: { endpoint: string; title: string }) {
  return <OperationPhotoPreview endpoint={endpoint} label={`Vista frontal · ${title}`} actionLabel={`Ampliar foto frontal · ${title}`} frontal />;
}

export function OperationPhotoPreview({ endpoint, label, actionLabel = `Ampliar foto · ${label}`, frontal = false }: {
  endpoint: string; label: string; actionLabel?: string; frontal?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const thumbnailImage = useRef<HTMLImageElement>(null);
  const [thumbnail, setThumbnail] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [open, setOpen] = useState(false);
  const [original, setOriginal] = useState<'loading' | 'ready' | 'missing'>('loading');
  useEffect(() => {
    const image = thumbnailImage.current;
    if (image?.complete) setThumbnail(image.naturalWidth ? 'ready' : 'missing');
  }, [endpoint]);
  return <div className={s.photoBlock}>
    {thumbnail === 'missing' ? <>
      <p className={s.muted}>{frontal ? 'Foto frontal não disponível neste projeto.' : 'Miniatura indisponível.'}</p>
      {!frontal && <a className={s.secondaryButton} href={`${endpoint}?original=1`} target="_blank" rel="noreferrer">Abrir foto original</a>}
    </> : <>
      <button type="button" className={frontal ? s.photoButton : s.galleryPhotoButton} aria-label={actionLabel}
        disabled={thumbnail !== 'ready'} onClick={() => {
          setOriginal('loading');
          setOpen(true);
          dialog.current?.showModal();
        }}>
        <img ref={thumbnailImage} src={endpoint} alt={label} loading="lazy" decoding="async" referrerPolicy="no-referrer"
          onLoad={() => setThumbnail('ready')} onError={() => setThumbnail('missing')} />
      </button>
      {!frontal && thumbnail === 'loading' && <p className={s.muted} role="status">Carregando miniatura…</p>}
      {frontal && thumbnail === 'ready' && <p className={s.muted}>Toque na foto frontal para ampliar.</p>}
    </>}
    <dialog ref={dialog} aria-label={label} className={s.photoDialog} onClose={() => setOpen(false)}>
      {open && <div className={s.photoDialogBody}>
        <p>{label}</p>
        {original === 'loading' && <p role="status">Carregando foto…</p>}
        {original === 'missing' ? <p role="alert">{frontal ? 'Foto frontal não disponível.' : 'Não foi possível abrir a foto.'}</p> :
          <img src={`${endpoint}?original=1`} alt={label} referrerPolicy="no-referrer"
            onLoad={() => setOriginal('ready')} onError={() => setOriginal('missing')} />}
        <button className={s.secondaryButton} type="button" onClick={() => dialog.current?.close()}>Fechar foto</button>
      </div>}
    </dialog>
  </div>;
}

export function OperationApprovalsHistory({ endpoint }: { endpoint: string }) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<ReturnType<typeof approvalsTimeline> | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setItems(null);
    setError(false);
    fetch(endpoint, { cache: 'no-store', credentials: 'same-origin', signal: request.signal, redirect: 'error' })
      .then(async response => {
        if (!response.ok) throw new Error('Histórico indisponível');
        const values = await response.json();
        if (!request.signal.aborted) setItems(values);
      }).catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [endpoint, attempt, open]);

  return <>
    <button type="button" className={s.secondaryButton} aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? 'Recolher histórico de aprovações' : 'Consultar histórico de aprovações'}
    </button>
    {open && (error ? <div className={s.activityRows}>
      <p role="alert">Não foi possível consultar o histórico desta célula.</p>
      <button type="button" className={s.secondaryButton} onClick={() => setAttempt(attempt + 1)}>Tentar novamente</button>
    </div> : !items ? <p role="status" className={s.muted}>Carregando histórico…</p>
      : items.length ? <ul className={s.activityRows}>{items.map(item => <li key={item.id}>
        <p>{display(item.status)} · {item.author}</p>
        <p className={s.muted}>{date(item.at, true)}</p>
      </li>)}</ul> : <p className={s.muted}>Nenhum registro encontrado.</p>)}
  </>;
}
