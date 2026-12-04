import assert from 'node:assert/strict';
import test from 'node:test';
import { galleryCellFilters, galleryCellParam, galleryPhotoOrder } from '../src/shared/project-gallery';
import { projectGalleryFilters, readProjectGallery } from '../src/server/web/project-photo-policy';
import { projectPhotoThumbnail, workshopMediaUrl } from '../src/shared/workshop-media';

const id = (n: number) => `978133db-56ab-4903-b515-${String(n).padStart(12, '0')}`;

test('cell URLs retain a canonical OR set across repeated fields and pagination', () => {
  const filters = galleryCellFilters([id(3), `${id(2).toUpperCase()},unknown`, 'invalid', id(3)]);
  assert.deepEqual(filters, { cells: [id(2), id(3)], unknown: true });
  assert.deepEqual(galleryCellFilters(galleryCellParam(filters)), filters);
  assert.deepEqual(projectGalleryFilters({ photoCells: id(3), photoOrder: 'reverse' }),
    { cells: [id(3)], unknown: false, order: 'reverse' });
  assert.equal(galleryPhotoOrder(undefined), 'flow');
  assert.equal(galleryPhotoOrder('arbitrary'), 'flow');
});

test('gallery reads verify the scope, count consistency and page before serving photos', () => {
  const project = id(1), cell = id(2), photo = id(3), date = '2026-12-04T12:30:00Z';
  const value = {
    photoTotal: 1, photoPage: 1, photoPageSize: 24,
    photoGallery: { total: 3, selected: 2, unknown: 2, conflicts: 1, ambiguousPositions: 0,
      cells: [{ id: cell, name: 'Inspeção', count: 1, historical: false }] },
    photos: [{ id: photo, projeto_id: project, celula_id: cell, origin_name: 'Inspeção', origin_group: 'route',
      route_position: 4, group_total: 1, titulo: 'Inspeção do eixo', legenda: null, categoria_foto: null,
      selecao_relatorio: true, created_at: date, updated_at: date, author: null, foto_url: null }],
  };
  assert.equal(readProjectGallery(value, project, 1).photoGallery.selected, 2);
  assert.throws(() => readProjectGallery(value, id(4), 1));
  assert.throws(() => readProjectGallery(value, project, 2));
  assert.throws(() => readProjectGallery({ ...value, photoGallery: { ...value.photoGallery, total: 99 } }, project, 1));
  assert.throws(() => readProjectGallery({ ...value, photos:[{ ...value.photos[0], route_position: null }] }, project, 1));
  assert.equal(projectPhotoThumbnail(photo), `${workshopMediaUrl(photo, 'project_photo')}&variant=thumbnail`);
});
