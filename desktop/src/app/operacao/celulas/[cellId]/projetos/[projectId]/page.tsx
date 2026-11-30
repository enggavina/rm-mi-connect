import { notFound } from 'next/navigation';
import { loadBrowserProjectSummary } from '@/server/operation/session';
import { projectActivityPath } from '@/server/operation/project-activity';
import { OperationProjectOverview } from '../../../../operation-project-overview';

export default async function OperationProjectPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  return <OperationProjectOverview result={await loadBrowserProjectSummary(path.data)} />;
}
