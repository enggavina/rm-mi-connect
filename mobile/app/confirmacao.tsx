import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { service, type Row } from '../src/core';
import { showSyncRecovery } from '../src/core/sync-recovery';
import { EXECUTION_RPC, parseExecutionReceipt } from '../src/core/execution';
import type { ReceivingOpeningState } from '../src/core/receiving-opening';
import { useApp, useRows } from '../src/ui/state';
import { Button, Card, Notice, Screen, s } from '../src/ui/components';
export default function Confirmacao() {
  const { id, tipo, projeto, celula } = useLocalSearchParams<{ id?: string; tipo?: string; projeto?: string; celula?: string }>(); const state = useApp(); const [loadedItem,setItem] = useState<Row | null>(null);
  const item = loadedItem && loadedItem.id === id && loadedItem.actor_id === state.operator?.operador_id ? loadedItem : null;
  const [openingState, setOpening] = useState<ReceivingOpeningState | null>(null);
  const opening = openingState?.owner === state.sessionUserId && openingState.actor === state.operator?.operador_id && openingState.receivingId === id ? openingState : null;
  const allocations = useRows('rm_celulas_projeto');
  const closed = allocations.rows.some(row => row.projeto_id === projeto && row.celula_id === celula && row.visibilidade === false);
  const destination: Href = projeto && celula ? closed ? { pathname: '/projetos', params: { celula } } : { pathname: '/projeto', params: { projeto, celula } } : '/celula';
  const backLabel = projeto && celula ? closed ? 'Projetos da célula' : 'Voltar ao projeto' : 'Escolher célula';
  let executionReview = false;
  if (item?.rpc_name === EXECUTION_RPC && item.status === 'completed') { try { executionReview = parseExecutionReceipt(item.result).disposition === 'review'; } catch { /* A malformed result does not authorize another command. */ } }
  useEffect(() => { let live = true; if (id) {
    service.operation(id).then(value => { if (live) setItem(value); }).catch(() => {});
    service.receivingOpeningInfo(id).then(value => { if (live) setOpening(value); }).catch(() => { if (live) setOpening(null); });
  } return () => { live = false; }; }, [id,state.revision,state.operator?.operador_id,state.sessionUserId]);
  const sending = item?.status === 'syncing';
  const recovering = showSyncRecovery(state);
  const formNeedsReview = item?.status === 'review_form';
  const duplicateForm = item?.rpc_name === 'rm_submit_form_inspection_v1' && item.result?.reason === 'form_already_submitted';
  const mayRetry = !duplicateForm && !formNeedsReview && item?.status !== 'completed' && state.online
    && (recovering || item?.status === 'failed' || item?.rpc_name === 'rm_submit_recebimento_v1');
  const completedForm = item?.status === 'completed' && item.result?.novo_status === 'concluido' &&
    ['rm_submit_form_inspection_v1', 'rm_submit_form_revision_v1'].includes(item.rpc_name);
  const title = formNeedsReview ? 'Formulário precisa de conferência' : duplicateForm ? 'Formulário já respondido' : completedForm ? 'Formulário concluído com sucesso' : executionReview ? 'Recebido para revisão' : item?.status === 'completed' ? 'Registro confirmado no banco' : opening?.receipt?.attachments_pending ? opening.receipt.opening_created ? 'Projeto aberto com anexos pendentes' : 'Projeto identificado com anexos pendentes' : opening?.receipt ? 'Projeto confirmado no banco' : sending ? 'Enviando ao banco' : state.connectionKnown && !state.online ? 'Aguardando conexão' : 'Aguardando envio';
  const message = formNeedsReview ? 'Suas respostas continuam no rascunho. Abra o formulário para conferir o envio.' : completedForm ? 'As respostas foram confirmadas no banco e estão disponíveis em Respondidos.' : duplicateForm ? 'O registro original está disponível em Formulários do projeto.' : executionReview ? 'O apontamento foi recebido e preservado. A gestão precisa conferir o registro antes de confirmar a mudança no acompanhamento.' : item?.status === 'completed' ? 'O envio foi confirmado. Você pode continuar as atividades do projeto.'
    : opening?.receipt?.attachments_pending ? opening.receipt.opening_created ? 'O projeto já está disponível em Recebimentos no portal web. Fotos e nota fiscal continuam sendo enviadas, com o mesmo protocolo.' : 'O projeto foi identificado. Fotos e nota fiscal continuam sendo enviadas, com o mesmo protocolo.'
    : opening?.receipt ? 'O recebimento já está confirmado no banco. A confirmação final deste dispositivo continua na fila, com o protocolo original.' : item?.rpc_name === 'rm_submit_recebimento_v1' ? 'Você pode continuar trabalhando. Com conexão, a abertura do projeto tem prioridade sobre o envio dos anexos. Os dados permanecem salvos até a confirmação.' : 'Você pode continuar trabalhando. O envio será processado quando houver conexão e uma sessão válida.';
  return <Screen title="Registro salvo" subtitle={`${tipo || 'Atividade'} armazenado neste dispositivo.`} backHref={destination} backLabel={backLabel}><Card><Text style={s.h2}>{title}</Text><Notice>{message}</Notice>{item?.last_error && <Notice error>{item.last_error}</Notice>}{item?.status !== 'completed' && opening?.error && <Notice error>A abertura ainda não foi confirmada: {opening.error}</Notice>}{(item || opening) && <Text selectable style={s.muted}>Protocolo: {id}</Text>}{formNeedsReview && projeto && celula && <Button title="Abrir formulários" onPress={() => router.replace({ pathname: '/formularios', params: { projeto, celula } })} />}<Button title={backLabel} onPress={() => router.replace(destination)} />{mayRetry && <Button secondary title={recovering ? 'Sincronizar agora' : 'Tentar envio novamente'} busy={sending} onPress={() => { void service.retryOutbound().catch(() => {}); }} />}</Card></Screen>;
}
