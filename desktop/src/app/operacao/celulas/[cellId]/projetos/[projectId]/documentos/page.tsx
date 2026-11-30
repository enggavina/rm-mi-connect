import { notFound } from 'next/navigation';
import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserProjectDocuments } from '@/server/operation/session';
import { OperationProjectDocuments } from '../../../../../operation-project-library';

export default async function Documents({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  return <OperationProjectDocuments result={await loadBrowserProjectDocuments(path.data)} />;
}
