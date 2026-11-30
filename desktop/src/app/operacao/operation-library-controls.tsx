'use client';

import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { date } from '@/components/web/ui';
import type { GalleryType } from '@/server/operation/project-library';
import type { loadBrowserProjectDocuments } from '@/server/operation/session';
import s from './operation.module.css';

const labels: Record<GalleryType, string> = { '': 'Todas', obrigat_ria: 'Obrigatórias', complementar: 'Complementares' };

export function OperationGalleryFilter({ href, type }: { href: string; type: GalleryType }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [search, setSearch] = useState('');
  const options = (Object.keys(labels) as GalleryType[])
    .filter(option => labels[option].toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  return <>
    <div className={s.field}><span>Tipo de foto</span>
      <button type="button" className={s.secondaryButton} aria-haspopup="dialog" aria-label={`Tipo de foto · ${labels[type]}`}
        onClick={() => { dialog.current?.showModal(); cancel.current?.focus(); }}>{labels[type]}</button>
    </div>
    <dialog ref={dialog} aria-label="Tipo de foto" className={s.selectionDialog} onClose={() => setSearch('')}>
      <div className={s.selectionPicker}>
        <div className={s.cardHeader}><h3>Tipo de foto</h3>
          <button type="button" className={s.selectionCancel} ref={cancel} onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true" />Cancelar
          </button>
        </div>
        <label className={s.field}>Buscar
          <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <div className={s.selectionOptions}>
          {options.map(option => <a className={option === type ? s.primaryButton : s.secondaryButton} key={option}
            href={option ? `${href}?tipo=${option}` : href} aria-current={option === type ? 'true' : undefined}
            onClick={event => { if (option === type) { event.preventDefault(); dialog.current?.close(); } }}>
            {option === type && <span aria-hidden="true">✓</span>}{labels[option]}
          </a>)}
          {!options.length && <p className={s.notice} role="status">Nenhum resultado para esta busca.</p>}
        </div>
      </div>
    </dialog>
  </>;
}

type DocumentList = Extract<Awaited<ReturnType<typeof loadBrowserProjectDocuments>>, { status: 'ok' }>['data']['documents'];

export function OperationDocumentList({ href, items }: { href: string; items: DocumentList }) {
  const [search, setSearch] = useState('');
  const term = search.trim().toLocaleLowerCase();
  const documents = items.filter(item => `${item.title} ${item.description ?? ''} ${item.type ?? ''}`.toLocaleLowerCase().includes(term));
  return <>
    <label className={s.field}>Buscar documento
      <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    <p className={s.badge} role="status">{documents.length} {documents.length === 1 ? 'documento' : 'documentos'}</p>
    {!documents.length ? <p className={s.notice} role="status">{items.length ? 'Nenhum documento corresponde à busca.' : 'Nenhum documento cadastrado neste projeto.'}</p> :
      <ul className={s.cards} aria-label="Documentos do projeto">{documents.map(item => <li className={s.card} key={item.id}>
        <h2>{item.title}</h2>
        {(item.type || item.status) && <div className={s.row}>
          {item.type && <span className={s.badge}>{item.type}</span>}{item.status && <span className={s.badge}>{item.status}</span>}
        </div>}
        {item.description && <p>{item.description}</p>}
        {item.expires && <p className={s.muted}>Validade: {date(item.expires)}</p>}
        {item.hasFile ? <a className={s.secondaryButton} href={`${href}/${item.id}`} target="_blank" rel="noreferrer"
          aria-label={`Abrir documento · ${item.title}`}>Abrir documento</a>
          : <p className={s.notice}>O documento está cadastrado, mas não há um link de arquivo disponível para abrir.</p>}
      </li>)}</ul>}
  </>;
}
