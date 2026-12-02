import test from 'node:test';
import assert from 'node:assert/strict';
import { cellPhotoTitles, galleryPhotos, photoTitle } from '../src/domain/gallery';
import { cellPhotoSubmissions, restorePhotoDraft, updateDraftPhotos } from '../src/domain/photo-draft';
import type { JourneyContext } from '../src/domain/journey';
import type { OutboxRow } from '../src/core/types';
const context: JourneyContext = { ok: true, cell: { id: 'cell', nome: 'Peritagem Mecânica', codigo: 'PER' }, project: { id: 'project' }, allocation: { id: 'allocation' }, canEdit: true };
test('gallery shows captured photos only, preserving local pending evidence and original actor', () => {
  const photos = [{ id: 'empty', projeto_id: 'project', celula_id: 'cell', categoria_foto: 'obrigat_ria' }, { id: 'pending', projeto_id: 'project', celula_id: 'cell', categoria_foto: 'obrigat_ria' }, { id: 'registered', projeto_id: 'project', celula_id: 'other-cell', foto_url: 'https://photos.example/real.jpg' }, { id: 'trashed', projeto_id: 'project', foto_url: 'https://photos.example/deleted.jpg', lixeira: true }, { id: 'foreign', projeto_id: 'another-project', foto_url: 'https://photos.example/other.jpg' }];
  const queue = [{ id: 'protocol', rpc_name: 'rm_record_cell_photo_v1', status: 'pending', actor_id: 'original-operator', created_at: '2026-10-28', params_json: JSON.stringify({ p_projeto_id: 'project', p_celula_id: 'cell', p_foto_id: 'pending', p_foto_url: 'file:///saved.jpg', p_legenda: 'Preservada' }) }] as OutboxRow[];
  const gallery = galleryPhotos(context, photos, queue);
  assert.deepEqual(gallery.map(photo => photo.id).sort(), ['pending', 'registered']);
  const pending = gallery.find(photo => photo.id === 'pending')!;
  assert.equal(pending.registered_by, 'original-operator'); assert.equal(pending.operation_id, 'protocol');
  assert.equal(pending.foto_url, 'file:///saved.jpg'); assert.equal(photos[1].foto_url, undefined);
});
test('photo title catalogs respect the current cell and real receiving captions', () => {
  assert.deepEqual(cellPhotoTitles({ id: 'cell', nome: 'Peritagem Mecânica', codigo: 'PER' }, [{ id: 'one', titulo: 'Frente', celula_nome: 'peritagem mecânica' }, { id: 'two', titulo: 'Outra', celula_nome: 'Montagem' }]).map(row => row.id), ['one']);
  assert.equal(photoTitle({ id: 'front', tipo_recebimento: 'frente' }), 'Vista frontal');
  assert.equal(photoTitle({ id: 'back', tipo_recebimento: 'vista_superior' }), 'Vista Traseira');
});
test('project gallery includes pending captures from another cell without changing their scope or author', () => {
  const queue = [{ id: 'other-cell-protocol', rpc_name: 'rm_record_cell_photo_v1', status: 'pending', actor_id: 'operator-A', created_at: '2026-10-28', params_json: JSON.stringify({ p_projeto_id: 'project', p_celula_id: 'another-cell', p_foto_url: 'file:///other-cell.jpg', p_categoria_foto: 'complementar', p_titulo: 'Detalhe' }) }] as OutboxRow[];
  const photos = galleryPhotos(context, [], queue);
  assert.equal(photos.length, 1); assert.equal(photos[0].celula_id, 'another-cell'); assert.equal(photos[0].registered_by, 'operator-A');
  assert.equal(photos[0].operation_id, 'other-cell-protocol');
});

test('the current-cell filter excludes other cells and unassigned photos while honoring the type filter', () => {
  const photos = [
    { id: 'required', projeto_id: 'project', celula_id: 'cell', categoria_foto: 'obrigat_ria', foto_url: 'https://photos.example/required.jpg' },
    { id: 'own', projeto_id: 'project', celula_id: 'cell', categoria_foto: 'complementar', foto_url: 'https://photos.example/own.jpg' },
    { id: 'other', projeto_id: 'project', celula_id: 'other-cell', categoria_foto: 'complementar', foto_url: 'https://photos.example/other.jpg' },
    { id: 'unassigned', projeto_id: 'project', categoria_foto: 'complementar', foto_url: 'https://photos.example/received.jpg' },
  ];
  assert.deepEqual(galleryPhotos(context, photos, [], { currentCellOnly: true }).map(photo => photo.id), ['required', 'own']);
  assert.deepEqual(galleryPhotos(context, photos, [], { currentCellOnly: true, category: 'complementar' }).map(photo => photo.id), ['own']);
  assert.equal(galleryPhotos(context, photos, [], { category: 'complementar' }).length, 3);
});

test('a batch keeps the existing photo protocol and gives each added image an independent submission', () => {
  const original = { id: 'existing-protocol', uri: 'file:///old.jpg', title: ' Vista externa ', caption: 'Comentário' };
  const restored = restorePhotoDraft(original);
  assert.deepEqual(restorePhotoDraft({ ...original, submitted: true }), { ...restored, submitted: true });
  let sequence = 0;
  const files = updateDraftPhotos(restored.files, [original.uri, 'file:///new.jpg', original.uri], () => `new-${++sequence}`);
  const draft = { ...restored, files };
  const entries = cellPhotoSubmissions(draft, context);
  assert.deepEqual(entries.map(entry => entry.id), ['existing-protocol', 'new-1']);
  for (const { params } of entries) {
    assert.equal(params.p_categoria_foto, 'complementar');
    assert.equal(params.p_foto_id, null);
    assert.equal(params.p_celula_projeto_id, 'allocation');
    assert.equal(params.p_titulo, 'Vista externa');
    assert.equal(params.p_legenda, 'Comentário');
  }
  const slot = { id: 'slot', titulo: 'Frente', categoria_foto: 'obrigat_ria' };
  assert.throws(() => cellPhotoSubmissions(draft, context, slot), /única foto/);
  assert.equal(cellPhotoSubmissions(restored, context, slot)[0].params.p_foto_id, 'slot');
  assert.throws(() => cellPhotoSubmissions({ ...draft, title: ' ' }, context), /título/);
  const queue = entries.map(entry => ({ id: entry.id, rpc_name: 'rm_record_cell_photo_v1',
    status: 'pending', actor_id: 'operator', created_at: '2026-12-02', params_json: JSON.stringify(entry.params) })) as OutboxRow[];
  assert.deepEqual(galleryPhotos(context, [], queue, { currentCellOnly: true }).map(photo => photo.foto_url), [original.uri, 'file:///new.jpg']);
});
