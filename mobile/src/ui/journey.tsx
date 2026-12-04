import { displayProjectNumber } from '../domain/project-number';
import { ActivityIndicator, Text } from 'react-native';
import { router, type Href } from 'expo-router';
import { service } from '../core';
import type { ProjectSection, ProjectSnapshot } from '../core/project-cache';
import { cellWorkReason, resolveJourneyContext, type JourneyContext } from '../domain/journey';
import { indexProjectEquipment, projectEquipmentDescription } from '../domain/project-actions';
import { label } from '../domain/forms';
import { useApp, useRows } from './state';
import { Badge, Button, Card, Notice, Screen, s } from './components';
import { projectRows, useProjectSection } from './project-cache';

export function useJourney(cellId?: string, projectId?: string, section: ProjectSection = 'project') {
  const app = useApp();
  const read = useProjectSection(cellId, projectId, section);
  const cells = useRows('rm_celulas', undefined, read.legacy);
  const projects = useRows('rm_projetos', undefined, read.legacy);
  const allocations = useRows('rm_celulas_projeto', { field: 'celula_id', value: cellId }, read.legacy);
  const localError = read.legacy ? cells.error || projects.error || allocations.error : '';
  const snapshot = read.value;
  const context = resolveJourneyContext(app.operator, cellId, projectId, projectRows(snapshot, 'rm_celulas', read.legacy ? cells.rows : []),
    projectRows(snapshot, 'rm_projetos', read.legacy ? projects.rows : []), projectRows(snapshot, 'rm_celulas_projeto', read.legacy ? allocations.rows : []));
  const loading = !context.ok && (read.loading || (read.legacy && !localError && (!cells.loaded || !projects.loaded || !allocations.loaded)));
  const unavailable = !context.ok && service.projectCacheEnabled && !app.online && !!projectId && !loading;
  return {
    context: loading ? { ok: false as const, reason: 'Carregando projeto…', loading: true } : context,
    error: localError || read.error || (unavailable ? 'Conecte-se para carregar esta seção do projeto.' : ''),
    legacy: read.legacy, snapshot, retry: app.online && service.projectCacheEnabled ? read.retry : undefined,
  };
}

export function projectHref(context: JourneyContext): Href {
  return context.ok ? { pathname: '/projeto', params: { celula: context.cell.id, projeto: context.project.id } } : '/celula';
}

export function journeyLabel(context: JourneyContext): string {
  return context.ok ? `${context.cell.nome} · ${displayProjectNumber(context.project.numero || context.allocation.numero_projeto) || 'Recebimento'}` : 'Célula · Projeto';
}

export function JourneyUnavailable({ context, error, title = 'Projeto indisponível', retry }: { context: JourneyContext; error?: string; title?: string; retry?: () => void }) {
  if (!context.ok && context.loading) return <Screen title="Carregando projeto"><ActivityIndicator /><Text style={s.muted}>{context.reason}</Text></Screen>;
  return <Screen title={title} backHref="/celula" backLabel="Escolher célula"><Notice error>{error || (!context.ok ? context.reason : 'Selecione novamente o projeto.')}</Notice>{retry && <Button secondary title="Tentar novamente" onPress={retry} />}<Button title="Escolher célula" onPress={() => router.replace('/celula')} /></Screen>;
}

export function CellWorkNotice({ context, showLink = true }: { context: JourneyContext; showLink?: boolean }) {
  if (!context.ok || context.canEdit) return null;
  return <><Notice error>{cellWorkReason(context.allocation)}</Notice>
    {showLink && context.allocation.status === 'finalizado' && <Button title="Ir para reabertura da célula" secondary
      onPress={() => router.push(projectHref(context))} />}</>;
}

export function ProjectSummary({ context, snapshot, legacy }: { context: JourneyContext; snapshot: ProjectSnapshot | null; legacy: boolean }) {
  const clients = useRows('rm_clientes', undefined, legacy);
  const equipment = useRows('rm_equipamentos', { field: 'projeto_id', value: context.ok ? context.project.id : undefined }, legacy);
  if (!context.ok) return null;
  const { project, allocation } = context;
  const description = projectEquipmentDescription(project, indexProjectEquipment(projectRows(snapshot, 'rm_equipamentos', equipment.rows)));
  const customer = projectRows(snapshot, 'rm_clientes', clients.rows).find(client => client.id === project.cliente_id);
  return <Card><Badge text={label(allocation.status)} /><Text style={s.h2}>{description || project.nome || allocation.tipo_equipamento_nome_export || 'Equipamento'}</Text><Text style={s.body}>{customer?.nome || project.cliente_nome_exportacao || allocation.cliente_nome_export || 'Cliente não informado'}</Text>{(project.escopo_abreviado || allocation.escopo_abreviado) && <Text style={s.muted}>{project.escopo_abreviado || allocation.escopo_abreviado}</Text>}<CellWorkNotice context={context} showLink={false} /></Card>;
}
