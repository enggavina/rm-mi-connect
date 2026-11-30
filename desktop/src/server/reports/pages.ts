import { notFound, redirect } from 'next/navigation';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { WorkshopContextError } from '@/server/web/workshop-context';
import { ReportCatalogError } from './catalog';

export function reportPageFailure(error: unknown): never {
  if (error instanceof ReportCatalogError || error instanceof CorporateAuthError || error instanceof WorkshopContextError) {
    if (error.status === 404) notFound();
    if (error.status === 401) redirect('/login');
    if (error.status === 403) redirect('/acesso?motivo=permissao');
  }
  redirect('/acesso?motivo=indisponivel');
}
