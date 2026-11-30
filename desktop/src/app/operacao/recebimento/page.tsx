import { loadBrowserReceiving } from '@/server/operation/session';
import { OperationReceivingWizard } from '../operation-receiving-wizard';
import { OperationBack, OperationHeading, OperationScreen, operationIssue } from '../operation-screen';

export default async function OperationReceivingPage() {
  const result = await loadBrowserReceiving();
  if (result.status !== 'ok') return operationIssue(result.status);
  return <OperationScreen workshop={result.workshop} operatorName={result.operatorName}>
    <OperationBack href="/operacao">Voltar às células</OperationBack>
    <OperationHeading title="Recebimento de equipamento" description="Registre a chegada, a nota fiscal e as fotos do equipamento." />
    <OperationReceivingWizard setup={result.data} />
  </OperationScreen>;
}
