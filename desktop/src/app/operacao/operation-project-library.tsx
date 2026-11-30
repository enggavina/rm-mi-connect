import type { GalleryType } from '@/server/operation/project-library';
import type { loadBrowserProjectDocuments, loadBrowserProjectGallery } from '@/server/operation/session';
import { OperationGalleryFilter, OperationDocumentList } from './operation-library-controls';
import { OperationPhotoPreview } from './operation-project-activity';
import { operationProjectHref } from './operation-project-overview';
import { OperationBack, OperationHeading, OperationNotice, OperationScreen, operationIssue } from './operation-screen';
import s from './operation.module.css';

export function OperationProjectGallery({ result, type }: { result: Awaited<ReturnType<typeof loadBrowserProjectGallery>>; type: GalleryType }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(data);
  const href = `${project}/galeria`;
  const pageHref = (page: number) => `${href}?${new URLSearchParams({ ...(type && { tipo: type }), pagina: String(page) })}`;
  const pager = data.pages > 1 && <nav className={s.row} aria-label="Páginas da galeria">
    {data.page > 1 ? <a className={s.secondaryButton} href={pageHref(data.page - 1)}>Anterior</a> :
      <button type="button" className={s.secondaryButton} disabled>Anterior</button>}
    <span className={s.muted}>Página {data.page} de {data.pages}</span>
    {data.page < data.pages ? <a className={s.secondaryButton} href={pageHref(data.page + 1)}>Próxima</a> :
      <button type="button" className={s.secondaryButton} disabled>Próxima</button>}
  </nav>;
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title="Galeria do projeto" description="Fotos já registradas no projeto." />
    <OperationGalleryFilter href={href} type={type} />
    <p className={s.badge}>{data.total} {data.total === 1 ? 'foto registrada' : 'fotos registradas'}</p>
    {!data.photos.length && <OperationNotice>
      <p>Nenhuma foto registrada para esta seleção.</p>
      <a className={s.back} href={`${project}/registro-fotos`}>Registrar fotos</a>
    </OperationNotice>}
    {pager}
    {!!data.photos.length && <ul className={s.cards} aria-label="Fotos registradas">{data.photos.map(photo => <li key={photo.id} className={s.card}>
      <span className={s.badge}>{photo.type}</span>
      <h2>{photo.title}</h2><p className={s.muted}>{photo.cell}</p>
      <OperationPhotoPreview label={photo.title} endpoint={`${href}/${photo.id}`} />
      {photo.caption && <p className={s.commentText}>{photo.caption}</p>}
      {photo.description && <p className={s.muted}>{photo.description}</p>}
      {photo.author && <p className={s.muted}>Registrada por {photo.author}</p>}
      {photo.editor && <p className={s.muted}>Atualizada por {photo.editor}</p>}
    </li>)}</ul>}
    {pager}
  </OperationScreen>;
}

export function OperationProjectDocuments({ result }: { result: Awaited<ReturnType<typeof loadBrowserProjectDocuments>> }) {
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(data);
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title="Documentos do projeto"
      description="Anexos, nota fiscal e relatórios vinculados ao projeto." />
    <OperationDocumentList href={`${project}/documentos`} items={data.documents} />
  </OperationScreen>;
}
