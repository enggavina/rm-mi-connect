export const galleryOrder = [
  ['flow', 'Fluxo do projeto — início ao fim'],
  ['reverse', 'Fluxo do projeto — fim ao início'],
  ['oldest', 'Data de registro — mais antigas primeiro'],
  ['newest', 'Data de registro — mais recentes primeiro'],
  ['sequence', 'Número da foto'],
  ['selected', 'Selecionadas primeiro'],
] as const;

export type GalleryOrder = typeof galleryOrder[number][0];
export const unidentifiedCell = 'unknown';
export const galleryCellLimit = 100;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function galleryPhotoOrder(value: unknown): GalleryOrder {
  return galleryOrder.find(([key]) => key === value)?.[0] ?? 'flow';
}

export function galleryCellFilters(value: string | string[] | undefined) {
  const tokens = (Array.isArray(value) ? value : [value ?? '']).join(',').toLowerCase().split(',').slice(0, galleryCellLimit + 1);
  const cells = [...new Set(tokens.filter(item => uuid.test(item)))].slice(0, galleryCellLimit).sort();
  return { cells, unknown: tokens.includes(unidentifiedCell) };
}

export function galleryCellParam(filters: { cells: string[]; unknown: boolean }) {
  return [...filters.cells, ...(filters.unknown ? [unidentifiedCell] : [])].join(',');
}
