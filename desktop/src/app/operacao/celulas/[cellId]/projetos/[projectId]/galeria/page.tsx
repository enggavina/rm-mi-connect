import { z } from 'zod';
import { notFound } from 'next/navigation';
import { projectActivityPath } from '@/server/operation/project-activity';
import { galleryTypes } from '@/server/operation/project-library';
import { loadBrowserProjectGallery } from '@/server/operation/session';
import { OperationProjectGallery } from '../../../../../operation-project-library';
import { operationPageNumber } from '../../../../../operation-view';

export default async function Gallery({ params, searchParams }: { params: Promise<{ cellId: string; projectId: string }>;
  searchParams: Promise<{ tipo?: string | string[]; pagina?: string | string[] }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  const query = await searchParams;
  const type = z.enum(galleryTypes).safeParse(query.tipo).data ?? '';
  const page = operationPageNumber(query.pagina) || 1;
  return <OperationProjectGallery result={await loadBrowserProjectGallery(path.data, type, Math.min(page, 10_000))} type={type} />;
}
