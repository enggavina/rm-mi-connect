import { loadOperation } from '@/server/operation/session';
import { OperationProjectSection } from '../../../../../operation-view';

export default async function OperationProjectForms({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  return <OperationProjectSection result={await loadOperation(await params)} section="formularios" />;
}
