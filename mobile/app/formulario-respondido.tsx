import { useLocalSearchParams } from 'expo-router';
import { FormHistoryRecord } from '../src/ui/form-history';
import { Notice, Screen } from '../src/ui/components';

export default function FormularioRespondido() {
  const { projeto, celula, registro } = useLocalSearchParams<{ projeto?: string; celula?: string; registro?: string }>();
  if (!projeto || !celula || !registro) return <Screen title="Formulário respondido" backHref="/celula">
    <Notice error>Selecione um formulário respondido em um projeto.</Notice>
  </Screen>;
  return <FormHistoryRecord projectId={projeto} cellId={celula} recordId={registro} />;
}
