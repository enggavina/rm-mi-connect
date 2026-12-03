export const defaultProjectCellStatuses = ['para_execu__o', 'em_dia', 'pendente'];

export function encodeProjectCellStatuses(statuses: readonly string[]): string {
  return [...new Set(statuses)].sort().join(',');
}

export function validProjectCellStatusFilter(value: string): boolean {
  return value.length <= 512 && (value === '' ||
    /^(?:[a-z][a-z0-9_]{0,62})(?:,[a-z][a-z0-9_]{0,62})*$/.test(value) &&
    value.split(',').length === new Set(value.split(',')).size);
}

export function matchesProjectCellStatuses(filter: string | undefined, status: string | null | undefined, pendingApproval: boolean): boolean {
  if (!filter) return true;
  const selected = filter.split(',');
  return (!!status && selected.includes(status)) || (pendingApproval && selected.includes('waiting'));
}
