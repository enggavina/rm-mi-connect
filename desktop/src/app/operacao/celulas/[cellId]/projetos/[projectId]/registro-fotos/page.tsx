import { notFound } from 'next/navigation';
import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserProjectPhotoEntry } from '@/server/operation/session';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../../../../../operation-screen';
import { operationProjectHref } from '../../../../../operation-project-overview';
import { OperationPhotoRegistration } from '../../../../../operation-photo-registration';

export default async function ProjectPhotoRegistrationPage({ params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) notFound();
  const result = await loadBrowserProjectPhotoEntry(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(data);
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title="Registrar fotos"
      description="Escolha o tipo de foto que deseja registrar nesta célula." />
    <OperationPhotoRegistration entry={data} project={project} />
  </OperationScreen>;
}
