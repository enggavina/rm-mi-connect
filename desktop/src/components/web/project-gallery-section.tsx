import { galleryCellParam, galleryOrder, unidentifiedCell, type GalleryOrder } from '../../shared/project-gallery';
import type { ProjectGalleryMetadata } from '@/server/web/project-photo-policy';
import { ProjectPhotoGallery, type ProjectGalleryPhoto } from './project-photo-gallery';
import { Empty, Pagination } from './ui';
import styles from './project-photo-gallery.module.css';

export function ProjectGallerySection({ projectId, photos, meta, order, selection, cellFilter, page, pageSize, total, canSelect }: {
  projectId: string; photos: ProjectGalleryPhoto[]; meta: ProjectGalleryMetadata;
  order: GalleryOrder; selection: 'all' | 'selected'; cellFilter: { cells: string[]; unknown: boolean };
  page: number; pageSize: number; total: number; canSelect: boolean;
}) {
  const base = `/projetos/${projectId}`;
  const cellValue = galleryCellParam(cellFilter);
  const filteredCells = new Set(cellFilter.cells);
  const optionById = new Map(meta.cells.map(cell => [cell.id, cell]));
  function url(cells: typeof cellFilter, other: { all?: boolean; page?: number } = {}) {
    const params = new URLSearchParams({ tab: 'fotos' });
    const cellParam = galleryCellParam(cells);
    if (cellParam) params.set('photo_cells', cellParam);
    if (!other.all) {
      params.set('selection', selection);
      params.set('photo_order', order);
    }
    if (other.page) params.set('page', String(other.page));
    return `${base}?${params}`;
  }
  const allCells = { cells: [], unknown: false };
  return <>
    <div className="section-divider">
      <h2>Fotos registradas <span className="inline-count">{total}</span></h2>
      <span className="panel-caption" aria-label={`${meta.selected} fotos selecionadas para o relatório no projeto`}>
        {meta.selected} selecionadas para o relatório no projeto
      </span>
    </div>
    <form className={`filters ${styles.filters}`} action={base}>
      <input type="hidden" name="tab" value="fotos" />
      <details className={styles.picker} data-restore-open="gallery-filter" open={!!cellValue}>
        <summary>Célula {cellValue ? `(${filteredCells.size + Number(cellFilter.unknown)} selecionadas)` : `· Todas (${meta.total})`}</summary>
        <div className={styles.options}>
          <a className="text-link" href={url(allCells)}>Todas as células ({meta.total})</a>
          {meta.cells.map(cell => <label key={cell.id} className="check-label">
            <input type="checkbox" name="photo_cells" value={cell.id} defaultChecked={filteredCells.has(cell.id)} />
            {cell.name} ({cell.count}){cell.historical && <small>Fora do roteiro atual</small>}
          </label>)}
          {(meta.unknown > 0 || cellFilter.unknown) && <label className="check-label">
            <input type="checkbox" name="photo_cells" value={unidentifiedCell} defaultChecked={cellFilter.unknown} />
            Sem célula identificada ({meta.unknown})
          </label>}
        </div>
      </details>
      <label className="field"><span>Seleção para relatório</span>
        <select name="selection" defaultValue={selection}><option value="all">Todas as fotos</option><option value="selected">Selecionadas para relatório</option></select>
      </label>
      <label className="field"><span>Ordenar por</span>
        <select name="photo_order" defaultValue={order}>{galleryOrder.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </label>
      <button type="submit" className="button secondary">Aplicar</button>
      {(cellValue || selection !== 'all' || order !== 'flow') && <a className="button ghost" href={url(allCells, { all: true })}>Limpar filtros</a>}
      {!!cellValue && <div className={styles.chips} aria-label="Células selecionadas">
        {[...filteredCells].map(id => {
          const name = optionById.get(id)?.name ?? 'Célula indisponível';
          return <a className="status" key={id} aria-label={`Remover ${name} do filtro`}
            href={url({ ...cellFilter, cells: cellFilter.cells.filter(cell => cell !== id) })}>{name} ×</a>;
        })}
        {cellFilter.unknown && <a className="status" aria-label="Remover Sem célula identificada do filtro"
          href={url({ ...cellFilter, unknown: false })}>Sem célula identificada ×</a>}
      </div>}
    </form>
    {photos.length ? <ProjectPhotoGallery projectId={projectId} canSelect={canSelect} destination={url(cellFilter, { page })}
      order={order} photos={photos} /> : <section className="panel">
      <Empty title={cellValue ? 'Nenhuma fotografia encontrada para as células selecionadas.' :
        selection === 'selected' ? 'Nenhuma foto selecionada' : 'Nenhuma foto registrada'} icon="image" />
    </section>}
    <Pagination page={page} pageSize={pageSize} total={total} base={base}
      filters={{ tab: 'fotos', selection, photo_order: order, photo_cells: cellValue || undefined }} />
  </>;
}
