import { notFound, redirect } from 'next/navigation';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '@/app/operacao/operation-screen';
import { operationProjectHref } from '@/app/operacao/operation-project-overview';
import { operationFormHref } from '@/app/operacao/operation-form-links';
import { OperationFormRecord } from '@/app/operacao/operation-form-record';
import { formModelPath } from '@/server/operation/form-records';
import { loadBrowserFormEntry } from '@/server/operation/session';

export default async function OperationFormPage({ params, searchParams }: {
  params: Promise<{ cellId: string; projectId: string; formId: string }>;
  searchParams: Promise<{ origem?: string }>;
}) {
  const path = formModelPath.safeParse(await params);
  if (!path.success) notFound();
  const result = await loadBrowserFormEntry(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, operatorName, workshop } = result;
  const catalog = `${operationProjectHref(path.data)}/formularios`;
  const peritagem = data.peritagem && (await searchParams).origem === 'peritagem';
  if ('submittedRecordId' in data) redirect(operationFormHref(`${catalog}/registros/${data.submittedRecordId}`, peritagem));
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={peritagem ? `${catalog}?tipo=peritagem` : catalog}>{peritagem ? 'Peritagem' : 'Formulários do projeto'}</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`} title={data.model} description={data.description ?? undefined} />
    <OperationFormRecord data={data} href={`${catalog}/${path.data.formId}`} catalog={catalog}
      selection={{ ...path.data, recordId: null }} correction={false} peritagem={peritagem} />
  </OperationScreen>;
}
