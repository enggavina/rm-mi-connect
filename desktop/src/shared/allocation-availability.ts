export function allocationInMobileCatalog(allocation: { [key: string]: unknown }) {
  return !allocation.retirada && (allocation.visibilidade === true || allocation.status === 'finalizado');
}

export function allocationMobileLabel(allocation: { [key: string]: unknown }) {
  if (!allocationInMobileCatalog(allocation)) return 'Oculta no Mobile';
  return allocation.status === 'finalizado' ? 'Disponível para consulta no Mobile' : 'Disponível no Mobile';
}
