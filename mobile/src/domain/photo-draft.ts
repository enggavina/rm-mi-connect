import type { Row } from '../core/types';
import type { JourneyContext } from './journey';

type DraftPhoto = { id: string; uri: string };
export type PhotoDraft = { files: DraftPhoto[]; title: string; caption: string; submitted?: boolean };
export type StoredPhotoDraft = PhotoDraft | (Omit<PhotoDraft, 'files'> & { id: string; uri: string });

export function restorePhotoDraft(stored: StoredPhotoDraft): PhotoDraft {
  if ('files' in stored) return stored;
  const { id, uri, ...draft } = stored;
  return { ...draft, files: uri ? [{ id, uri }] : [] };
}

export function updateDraftPhotos(files: DraftPhoto[], uris: string[], newId: () => string): DraftPhoto[] {
  const previous = new Map(files.map(file => [file.uri, file]));
  return [...new Set(uris.filter(Boolean))].map(uri => previous.get(uri) ?? { id: newId(), uri });
}

export type CellPhotoSubmission = ReturnType<typeof cellPhotoSubmissions>[number];

export function cellPhotoSubmissions(draft: PhotoDraft, context: Extract<JourneyContext, { ok: true }>, slot?: Row) {
  if (!draft.files.length) throw new Error('Adicione pelo menos uma foto.');
  if (slot && draft.files.length !== 1) throw new Error('Registre uma única foto por item obrigatório.');
  if (!slot && !draft.title.trim()) throw new Error('Informe o título das fotos complementares.');
  return draft.files.map(file => ({ id: file.id, params: {
    p_foto_id: slot?.id ?? null, p_projeto_id: context.project.id, p_celula_id: context.cell.id,
    p_celula_projeto_id: context.allocation.id, p_foto_url: file.uri, p_legenda: draft.caption,
    p_titulo: slot?.titulo ?? draft.title.trim(), p_cadastro_foto_id: null, p_categoria_foto: slot?.categoria_foto ?? 'complementar',
  } }));
}
