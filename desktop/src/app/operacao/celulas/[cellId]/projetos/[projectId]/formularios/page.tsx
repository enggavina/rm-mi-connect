import { loadOperation } from '@/server/operation/session';
import { OperationProjectForms } from '../../../../../operation-view';

export default async function ProjectFormsPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  return <OperationProjectForms result={await loadOperation(await params)} />;
}
