export const RECEIVING_STEPS = ['Cliente e projeto', 'Fotos', 'Conferência'] as const;

export const RECEIVING_PHOTO_TITLES = [
  { value: 'lateral_direita', label: 'Vista lateral direita' },
  { value: 'lateral_esquerda', label: 'Vista lateral esquerda' },
  { value: 'frente', label: 'Vista frontal' },
  { value: 'vista_superior', label: 'Vista Traseira' },
  { value: 'placa', label: 'Placa de identificação' },
  { value: 'antes_de_descarregar', label: 'Antes de descarregar' },
  { value: 'embalagem', label: 'Embalagem' },
  { value: 'em_cima_do_caminh_o_lonado', label: 'Em cima do caminhão lonado' },
] as const;

export const RECEIVING_PLATE = [
  { value: '', label: 'Não informado' }, { value: 'c___placa', label: 'Com placa' },
  { value: 's___placa', label: 'Sem placa' },
] as const;

export type ReceivingPhotoType = typeof RECEIVING_PHOTO_TITLES[number]['value'];
export type ReceivingPlate = typeof RECEIVING_PLATE[number]['value'];
export const receivingPhotoTitle = (type: string) => RECEIVING_PHOTO_TITLES.find(option => option.value === type)?.label;
