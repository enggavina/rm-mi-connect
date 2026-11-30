export function operationFormHref(path: string, peritagem: boolean, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  if (peritagem) params.set('origem', 'peritagem');
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}
