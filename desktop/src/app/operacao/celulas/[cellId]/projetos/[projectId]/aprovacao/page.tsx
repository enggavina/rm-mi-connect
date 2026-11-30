import { notFound } from 'next/navigation';
import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserStageApprovals } from '@/server/operation/session';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../../../../../operation-screen';
import { operationProjectHref } from '../../../../../operation-project-overview';
import { OperationStageApprovals } from '../../../../../operation-stage-approvals';

export default async function ProjectApprovalsPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  const result = await loadBrowserStageApprovals(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(path.data);
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={data.available ? project : `/operacao/celulas/${path.data.cellId}`}>
      {data.available ? 'Detalhe do projeto' : 'Projetos da célula'}
    </OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title="Aprovações da célula"
      description="Consulte as decisões e as ações disponíveis para esta etapa." />
    <OperationStageApprovals entry={data} endpoint={`${project}/aprovacao/registro`} operator={operatorName}
      cellHref={`/operacao/celulas/${path.data.cellId}`} />
  </OperationScreen>;
}
