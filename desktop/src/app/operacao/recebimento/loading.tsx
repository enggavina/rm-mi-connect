import { OperationBack, OperationHeading, OperationNotice, OperationScreen } from '../operation-screen';

export default function LoadingReceiving() {
  return <OperationScreen>
    <OperationBack href="/operacao">Voltar às células</OperationBack>
    <OperationHeading title="Recebimento de equipamento" />
    <OperationNotice>Carregando rascunho…</OperationNotice>
  </OperationScreen>;
}
