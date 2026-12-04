import { z } from 'zod';
import { uuid } from './policy';
import { galleryCellFilters, galleryPhotoOrder } from '../../shared/project-gallery';

export const projectPhotoSelectionSchema = z.object({
  submissionId: uuid,
  projeto_id: uuid,
  foto_id: uuid,
  expected_updated_at: z.string().datetime({ offset: true }),
  selected: z.boolean(),
}).strict();

export type ProjectPhotoSelectionInput = z.infer<typeof projectPhotoSelectionSchema>;
export type ProjectPhotoFilters = { photoPage?: number | string; selection?: string; photoOrder?: string; photoCells?: string | string[]; gallery?: boolean };

const count = z.number().int().nonnegative();
export const projectGalleryMetadata = z.object({
  total: count, selected: count, unknown: count, conflicts: count, ambiguousPositions: count,
  cells: z.array(z.object({ id: uuid, name: z.string(), count, historical: z.boolean() })),
});
export type ProjectGalleryMetadata = z.infer<typeof projectGalleryMetadata>;

export const projectGalleryRow = z.object({
  id: uuid, projeto_id: uuid, celula_id: uuid.nullable(), origin_name: z.string().nullable(),
  origin_group: z.enum(['route','unpositioned','historical','unknown']), route_position: z.number().int().positive().nullable(), group_total: count,
  titulo: z.string().nullable(), legenda: z.string().nullable(), categoria_foto: z.string().nullable(),
  selecao_relatorio: z.boolean(), created_at: z.string().datetime({ offset: true }), updated_at: z.string().datetime({ offset: true }),
  author: z.string().nullable(), foto_url: z.string().nullable(),
});

export function readProjectGallery(value: unknown, project: string, page: number) {
  const result = z.object({
    photos: z.array(projectGalleryRow).max(24), photoTotal: count, photoPage: z.literal(page),
    photoPageSize: z.literal(24), photoGallery: projectGalleryMetadata,
  }).parse(value);
  const { photos, photoGallery, photoTotal } = result;
  if (photoGallery.selected > photoGallery.total || photoGallery.unknown > photoGallery.total || photoTotal > photoGallery.total
    || new Set(photoGallery.cells.map(cell => cell.id)).size !== photoGallery.cells.length
    || photoGallery.cells.reduce((sum, cell) => sum + cell.count, photoGallery.unknown) !== photoGallery.total
    || new Set(photos.map(photo => photo.id)).size !== photos.length
    || photos.some(photo => photo.projeto_id !== project || photo.group_total < 1 || photo.group_total > photoTotal
      || (photo.origin_group === 'unknown') !== (photo.celula_id === null)
      || (photo.origin_group === 'route') !== (photo.route_position !== null))
    || photos.length !== Math.min(24, Math.max(0, photoTotal - (page - 1) * 24))) throw new Error('Galeria indisponível.');
  return result;
}

export function projectGalleryFilters(filters: ProjectPhotoFilters) {
  return { order: galleryPhotoOrder(filters.photoOrder), ...galleryCellFilters(filters.photoCells) };
}

export function projectPhotoFilters(filters: ProjectPhotoFilters) {
  return { selectedOnly: filters.selection === 'selected', selectedFirst: filters.photoOrder === 'selected' };
}
