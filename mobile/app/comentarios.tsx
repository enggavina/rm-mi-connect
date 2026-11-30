import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { service, type OutboxRow } from '../src/core';
import { cellProjectComments, confirmedCellComment, queuedProjectActions } from '../src/domain/project-actions';
import { useApp, useRouteFocused, useRows } from '../src/ui/state';
import { useQueue } from '../src/ui/queue';
import { useActionDraft } from '../src/ui/action-draft';
import { Badge, Button, Card, Field, Notice, Screen, s } from '../src/ui/components';
import { JourneyUnavailable, journeyLabel, projectHref, useJourney } from '../src/ui/journey';
import { ProjectRefreshNotice, projectRows } from '../src/ui/project-cache';

export default function Comentarios() {
  const { celula, projeto } = useLocalSearchParams<{ celula?: string; projeto?: string }>();
  const { context, error, retry, snapshot, legacy } = useJourney(celula, projeto, 'comments');
  const allocationId = context.ok ? context.allocation.id : undefined;
  const comments = useRows('rm_comentarios', { field: 'projeto_id', value: context.ok ? context.project.id : undefined }, legacy);
  const users = useRows('rm_users', undefined, legacy);
  const queue = useQueue();
  const app = useApp();
  const focused = useRouteFocused();
  const draft = useActionDraft(`comment:${projeto}:${celula}`, { text: '' });
  const submission = draft.draft?.submitted ? draft.draft.id : undefined;
  const [receipts, setReceipts] = useState<OutboxRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  useEffect(() => {
    if (!legacy || !focused || !app.online || !allocationId) { setRefreshing(false); return; }
    let active = true;
    setRefreshing(true);
    setRefreshError(false);
    void service.refreshComments().catch(() => { if (active) setRefreshError(true); })
      .finally(() => { if (active) setRefreshing(false); });
    return () => { active = false; };
  }, [legacy, focused, app.online, app.operator?.operador_id, allocationId]);
  useEffect(() => {
    if (!focused || !allocationId) return;
    let active = true;
    void service.commentReceipts(allocationId).then(items => { if (active) setReceipts(items); })
      .catch(() => { if (active) setReceipts([]); });
    return () => { active = false; };
  }, [focused, allocationId, app.revision]);
  if (!context.ok) return <JourneyUnavailable context={context} error={error} retry={retry} title="Comentários indisponíveis" />;
  const allocation = context.allocation;
  const rows = cellProjectComments(allocation, projectRows(snapshot, 'rm_comentarios', comments.rows));
  const userRows = projectRows(snapshot, 'rm_users', users.rows);
  const acknowledged = receipts.flatMap(receipt => {
    const comment = confirmedCellComment(allocation, receipt, app.operator?.operador_id);
    return comment ? [{ ...comment, submission: receipt.id }] : [];
  });
  const confirmedProtocols = new Set(acknowledged.map(comment => comment.submission));
  const savedIds = new Set(rows.map(row => row.id));
  const confirmedPreviews = acknowledged.filter(comment => !savedIds.has(comment.id));
  const pending = queuedProjectActions(queue.rows, 'rm_add_cell_comment_v1', { field: 'p_celula_projeto_id', id: allocation.id })
    .filter(({ operation }) => !confirmedProtocols.has(operation.id));
  function showReceipt(id: string) { router.push({ pathname: '/confirmacao', params: { id, tipo: 'Comentário', projeto: projeto!, celula: celula! } }); }
  async function submit() {
    if (!context.ok || !queue.ready) return;
    await draft.submit('rm_add_cell_comment_v1', values => {
      const text = values.text.trim(); if (!text || text.length > 10000) throw new Error('Informe um comentário de até 10000 caracteres.');
      return { p_celula_projeto_id: context.allocation.id, p_comentario: text };
    });
  }
  return <Screen title="Comentários da célula" eyebrow={journeyLabel(context)} backHref={projectHref(context)} backLabel="Detalhe do projeto" subtitle="Registre observações e acompanhe o histórico desta célula no projeto.">
    {retry && <ProjectRefreshNotice error={error} cached={!!snapshot} retry={retry} />}
    {(comments.error || queue.error) && <Notice error>{comments.error || queue.error}</Notice>}
    <Card><Text style={s.h2}>Novo comentário</Text>{!draft.draft || !queue.ready ? <Notice>Carregando rascunho e envios locais…</Notice> : draft.draft.submitted ? <><Notice>{submission && confirmedProtocols.has(submission) ? 'Seu comentário foi confirmado no banco.' : 'Seu comentário foi salvo neste dispositivo.'}</Notice><Button secondary title="Consultar envio" onPress={() => showReceipt(draft.draft!.id)} /><Button title="Escrever outro comentário" onPress={draft.startAnother} disabled={draft.busy || !!draft.saving} /></> : <>
      <Field label="Comentário" multiline maxLength={10000} value={draft.draft.values.text} onChangeText={text => draft.update({ text })} editable={!draft.busy} />
      <Text style={s.muted}>{draft.saving ? 'Salvando rascunho…' : `${draft.draft.values.text.length}/10000 caracteres`}</Text>
      <Button title="Salvar comentário" busy={draft.busy} disabled={!draft.draft.values.text.trim() || !!draft.saving} onPress={() => { void submit(); }} />
    </>}{!!draft.error && <Notice error>{draft.error}</Notice>}</Card>
    {!!pending.length && <Text style={s.h2}>Aguardando confirmação</Text>}
    {pending.map(({ operation, params }) => <Card key={operation.id}><Badge text={operation.status === 'failed' ? 'Envio requer atenção' : 'Salvo para envio'} alert /><Text selectable style={s.body}>{String(params.p_comentario || '')}</Text><Text style={s.muted}>{userRows.find(user => user.id === operation.actor_id)?.nome || 'Operador responsável'} · {new Date(operation.created_at).toLocaleString('pt-BR')}</Text>{!!operation.last_error && <Notice error>{operation.last_error}</Notice>}<Button secondary title="Consultar envio" onPress={() => showReceipt(operation.id)} /></Card>)}
    <Text style={s.h2}>Histórico da célula</Text>
    {refreshError && <Notice error>Não foi possível atualizar os comentários da oficina.</Notice>}
    {!rows.length && !confirmedPreviews.length && <Notice>{refreshing || (legacy && !comments.loaded && !comments.error) ? 'Carregando comentários…' : 'Nenhum comentário sincronizado para esta célula no projeto.'}</Notice>}
    {confirmedPreviews.map(comment => <Card key={comment.id}><Badge text="Confirmado no banco" /><Text selectable style={s.body}>{comment.text}</Text></Card>)}
    {rows.map(comment => <Card key={comment.id}>
      <Text selectable style={s.body}>{comment.evento}</Text>
      <Text style={s.muted}>{userRows.find(user => user.id === comment.cadastrado_por_id)?.nome || 'Autor registrado'} · {new Date(comment.created_at).toLocaleString('pt-BR')}</Text>
    </Card>)}
  </Screen>;
}
