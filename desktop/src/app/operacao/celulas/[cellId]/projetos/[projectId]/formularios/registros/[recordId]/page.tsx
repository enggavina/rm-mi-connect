import { notFound } from 'next/navigation';
import { formRecordPath } from '@/server/operation/form-records';
import { loadBrowserFormRecord } from '@/server/operation/session';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../../../../../../../operation-screen';
import { operationProjectHref } from '../../../../../../../operation-project-overview';
import { OperationFormRecord } from '../../../../../../../operation-form-record';

export default async function RecordPage({ params, searchParams }: {
  params: Promise<{ cellId: string; projectId: string; recordId: string }>;
  searchParams: Promise<{ modo?: string; questao?: string; origem?: string }>;
}) {
  const path = formRecordPath.safeParse(await params);
  if (!path.success) notFound();
  const result = await loadBrowserFormRecord(path.data);
  if (result.status !== 'ok') return operationIssue(result.status);
  const { data, workshop, operatorName } = result;
  const catalog = `${operationProjectHref(path.data)}/formularios`;
  const { modo, questao, origem } = await searchParams;
  const peritagem = data.peritagem && origem === 'peritagem';
  return <OperationScreen workshop={workshop} operatorName={operatorName}>
    <OperationBack href={peritagem ? `${catalog}?tipo=peritagem` : catalog}>{peritagem ? 'Peritagem' : 'Formulários do projeto'}</OperationBack>
    <OperationHeading eyebrow={`${data.cell} · ${data.title}`}
      title={data.record.title || data.model} description={data.record.code ? `Registro ${data.record.code}` : undefined} />
    <OperationFormRecord data={data} href={`${catalog}/registros/${path.data.recordId}`} catalog={catalog}
      selection={{ ...path.data, formId: data.record.formId! }} correction={modo === 'corrigir'} focus={questao} peritagem={peritagem} />
  </OperationScreen>;
}
