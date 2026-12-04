'use client';

import { useRef } from 'react';
import { setProjectPhotoSelection } from '@/server/web/project-photo-actions';
import type { ProjectPhotoSelectionInput } from '@/server/web/project-photo-policy';
import { Photo } from './photo';
import { Status, date } from './ui';
import { isWorkshopMediaUrl, projectPhotoThumbnail } from '../../shared/workshop-media';
import type { GalleryOrder } from '../../shared/project-gallery';
import styles from './project-photo-gallery.module.css';
import { useEngineeringSave } from './engineering-save';

export type ProjectGalleryPhoto = {
  id: string; titulo: string | null; foto_url: string; categoria_foto: string | null;
  cellId: string | null; cellName: string | null; group: 'route' | 'unpositioned' | 'historical' | 'unknown';
  position: number | null; groupTotal: number; created_at: string; author: string | null;
  legenda: string | null; selecao_relatorio: boolean; updated_at: string;
};

export function ProjectPhotoGallery({ projectId, photos, canSelect, destination, order }: {
  projectId: string; photos: ProjectGalleryPhoto[]; canSelect: boolean; destination: string; order: GalleryOrder;
}) {
  const state = useEngineeringSave<ProjectPhotoSelectionInput>(setProjectPhotoSelection, destination);
  const attemptPhoto = useRef<string | null>(null);
  function select(photo: ProjectGalleryPhoto, selected: boolean) {
    if (!canSelect || state.locked) return;
    attemptPhoto.current = photo.id;
    void state.send({ submissionId: crypto.randomUUID(), projeto_id: projectId, foto_id: photo.id,
      expected_updated_at: photo.updated_at, selected });
  }
  const groups = new Map<string | null, ProjectGalleryPhoto[]>();
  if (order === 'flow' || order === 'reverse') {
    for (const photo of photos) {
      const group = groups.get(photo.cellId) ?? [];
      group.push(photo);
      groups.set(photo.cellId, group);
    }
  }
  const cards = (rows: ProjectGalleryPhoto[]) => <div className="photo-grid">{rows.map(photo => <article className="photo-card" key={photo.id} id={`foto-${photo.id}`} data-project-photo={photo.id} aria-busy={state.busy && attemptPhoto.current === photo.id}>
    <Photo url={photo.foto_url} title={photo.titulo || 'Foto do equipamento'}
      thumbnail={isWorkshopMediaUrl(photo.foto_url) ? projectPhotoThumbnail(photo.id) : undefined} />
    <div className="photo-caption"><Status value={photo.categoria_foto || ''} /><h3>{photo.titulo || 'Foto do equipamento'}</h3>
      <span className="status">{photo.cellName ?? 'Sem célula identificada'}</span>
      <p className={styles.meta}>{[date(photo.created_at), photo.author].filter(Boolean).join(' · ')}</p>
      {photo.legenda && <p>{photo.legenda}</p>}
      {canSelect ? <label className="photo-selection"><input type="checkbox" checked={photo.selecao_relatorio} aria-label={`Incluir ${photo.titulo || 'foto do equipamento'} no relatório`}
        disabled={state.locked} onChange={event => select(photo, event.currentTarget.checked)} />Incluir no relatório</label>
        : <p className="photo-selection">{photo.selecao_relatorio ? 'Selecionada para relatório' : 'Não selecionada para relatório'}</p>}
    </div>
  </article>)}</div>;
  return <>
    {state.error && <p className="notice error" role="alert">{state.error}</p>}
    {state.uncertain && <div className="notice">A confirmação está pendente. A seleção permanece bloqueada até conferir o mesmo envio. <button className="button small secondary" type="button" onClick={state.retry}>Tentar confirmar envio</button></div>}
    {state.stale && <div className="notice">A foto foi alterada desde que esta página foi aberta. <a className="text-link" href={destination}>Recarregar fotos</a> para consultar a seleção atual.</div>}
    {state.unauthorized && <div className="notice">Confirme seu acesso antes de continuar. <a className="text-link" href="/login">Voltar ao acesso</a></div>}
    {state.busy && <p className="notice" role="status">Salvando seleção da foto…</p>}
    <div data-project-editing={state.busy || state.uncertain ? '' : undefined}>
      {groups.size ? <div className={styles.groups}>{[...groups.entries()].map(([key, rows]) => {
        const first = rows[0];
        return <details open key={key ?? 'unknown'} data-restore-open={`gallery:${key ?? 'unknown'}`} className={styles.group}>
          <summary><span>{first.position != null && <span className={styles.position}>{String(first.position).padStart(2, '0')} — </span>}
            {first.cellName ?? 'Sem célula identificada'}
            {first.group === 'historical' && <small>Fora do roteiro atual</small>}
            {first.group === 'unpositioned' && <small>Posição indefinida no roteiro</small>}
          </span><span className="inline-count">{first.groupTotal}</span></summary>
          {cards(rows)}
        </details>;
      })}</div> : cards(photos)}
    </div>
  </>;
}
