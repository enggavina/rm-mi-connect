import { notFound } from 'next/navigation';
import { z } from 'zod';
import { browserProjectFilters } from '@/server/operation/browser-catalog';
import { loadBrowserOperationProjects } from '@/server/operation/session';
import { OperationProjectList } from '../../operation-project-list';

export default async function OperationProjectsPage({ params, searchParams }: {
  params: Promise<{ cellId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ cellId }, query] = await Promise.all([params, searchParams]);
  const filters = browserProjectFilters.safeParse(query);
  if (!z.uuid().safeParse(cellId).success || !filters.success) notFound();
  const { page, q, status } = filters.data;
  return <OperationProjectList result={await loadBrowserOperationProjects({ mode: 'list', cellId, page, search: q, status })}
    filters={filters.data} />;
}
