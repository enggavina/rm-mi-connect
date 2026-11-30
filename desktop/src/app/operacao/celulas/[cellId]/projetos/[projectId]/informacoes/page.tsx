import { notFound } from 'next/navigation';
import { loadBrowserProjectInformation } from '@/server/operation/session';
import { projectActivityPath } from '@/server/operation/project-activity';
import { OperationProjectInformation } from '../../../../../operation-project-overview';

export default async function ProjectInformationPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  return <OperationProjectInformation result={await loadBrowserProjectInformation(path.data)} />;
}
