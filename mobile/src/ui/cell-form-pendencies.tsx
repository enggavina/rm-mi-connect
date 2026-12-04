import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { service } from '../core';
import { inspectionIssues, type CellFormPending } from '../core/inspection-pending';
import { Badge, Button, Card, s } from './components';
import { useApp, useRouteFocused } from './state';

export function CellFormPendencies({ cellId }: { cellId: string }) {
  const app = useApp();
  const focused = useRouteFocused();
  const [pending, setPending] = useState<CellFormPending[]>([]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let live = true;
    if (focused && app.ready) service.listCellFormPendencies(cellId).then(items => {
      if (live) setPending(items);
    }).catch(() => { if (live) setPending([]); });
    return () => { live = false; };
  }, [app.ready, app.revision, focused, cellId]);
  if (!pending.length) return null;
  return <Card>
    <Text style={s.h2}>Formulários pendentes nesta célula</Text>
    <Text style={s.body}>{pending.length} {pending.length === 1 ? 'formulário salvo' : 'formulários salvos'} neste tablet.</Text>
    <Button secondary title={expanded ? 'Ocultar pendências' : 'Ver pendências dos formulários'}
      onPress={() => setExpanded(!expanded)} />
    {expanded && pending.map(item => {
      const params = { projeto: item.projectId, celula: cellId };
      const waiting = ['ready_to_sync', 'pending', 'syncing', 'failed'].includes(item.status);
      const status = item.issue ? inspectionIssues[item.issue]
        : item.status === 'failed' ? 'O envio precisa de atenção'
          : waiting ? app.online ? 'Aguardando envio' : 'Aguardando conexão' : 'Rascunho em preenchimento';
      const callToAction = item.issue === 'cell_work_locked' ? 'Abrir célula do projeto'
        : item.issue === 'form_already_submitted' ? 'Ver formulário enviado'
          : waiting ? 'Consultar envio' : item.issue ? 'Conferir formulário' : 'Retomar formulário';
      function open() {
        if (item.issue === 'cell_work_locked') router.push({ pathname: '/projeto', params });
        else if (item.issue === 'form_already_submitted') router.push({ pathname: '/registro-form', params: { ...params, form: item.formId } });
        else if (waiting) router.push({ pathname: '/confirmacao', params: { ...params, id: item.protocol, tipo: 'Formulário' } });
        else router.push({ pathname: '/registro-form', params: { ...params, form: item.formId } });
      }
      return <View key={item.protocol} style={{ gap: 7, paddingTop: 8 }}>
        <Text style={s.h2}>{item.formTitle}</Text>
        <Text style={s.muted}>Projeto {item.projectLabel}</Text>
        <Badge text={status} alert={!!item.issue || item.status === 'failed'} />
        {!item.issue && !!item.lastError && <Text style={s.muted}>{item.lastError}</Text>}
        <Button secondary title={callToAction} onPress={open} />
      </View>;
    })}
  </Card>;
}
