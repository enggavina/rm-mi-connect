import { notFound } from 'next/navigation';
import { executionPath, type ExecutionPath } from '@/server/operation/project-execution';
import { loadBrowserProjectExecution } from '@/server/operation/session';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../../../../../../operation-screen';
import { OperationExecution } from '../../../../../../operation-execution';
import { operationProjectHref } from '../../../../../../operation-project-overview';

export default async function ProjectExecutionPage({ params }: { params: Promise<ExecutionPath> }) {
  const path = executionPath.safeParse(await params);
  if (!path.success) notFound();
  const result = await loadBrowserProjectExecution(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(path.data);
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow="Seu trabalho na etapa" title="Apontamentos de execução" />
    <OperationExecution entry={data} endpoint={`${project}/execucao/${path.data.allocationId}/registro`} operator={operatorName} />
  </OperationScreen>;
}
