import { notFound } from 'next/navigation';
import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserFormCatalog } from '@/server/operation/session';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../../../../../operation-screen';
import { operationProjectHref } from '../../../../../operation-project-overview';
import { OperationFormCatalog } from '../../../../../operation-form-catalog';

export default async function ProjectFormsPage({ params, searchParams }: {
  params: Promise<{ cellId: string; projectId: string }>;
  searchParams: Promise<{ tipo?: string }>;
}) {
  const selection = projectActivityPath.safeParse(await params);
  if (!selection.success) notFound();
  const peritagem = (await searchParams).tipo === 'peritagem';
  const result = await loadBrowserFormCatalog(selection.data, peritagem);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const project = operationProjectHref(data);
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={project}>Detalhe do projeto</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title={peritagem ? 'Peritagem' : 'Formulários do projeto'}
      description="Modelos vinculados a este projeto e célula, com seus registros e revisões." />
    <OperationFormCatalog data={data} href={`${project}/formularios`} peritagem={peritagem} />
  </OperationScreen>;
}
