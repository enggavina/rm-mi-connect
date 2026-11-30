import { notFound } from 'next/navigation';
import { loadBrowserProjectComments } from '@/server/operation/session';
import { projectActivityPath } from '@/server/operation/project-activity';
import { OperationComments } from '@/app/operacao/operation-comments';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '@/app/operacao/operation-screen';

export default async function OperationCommentsPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  const { cellId, projectId } = path.data;
  const result = await loadBrowserProjectComments(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const project = `/operacao/celulas/${cellId}/projetos/${projectId}`;
  const { data, workshop, operatorName } = result;
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading title="Comentários da célula" eyebrow={`${data.cell} · ${data.title}`}
      description="Registre observações e acompanhe o histórico desta célula no projeto." />
    <OperationComments endpoint={`${project}/comentarios/enviar`} proof={data.proof} timeline={data.timeline} />
  </OperationScreen>;
}
