import { projectDeadline } from '@/shared/project-deadline';
import { z } from 'zod';
import { dailyLoad } from '@/components/web/capacity-model';
import { hasWebCapability } from '@/server/web/auth-policy';
import { createCapacityData, type CapacitySnapshot } from '@/server/web/capacity-data';
import { createExecutionData, ExecutionSelectionUnavailable, type ExecutionSnapshot } from '@/server/web/execution-data';
import { EXECUTION_READ_SCOPES } from '@/server/web/execution-policy';
import { createGanttData, GanttSelectionUnavailable, type GanttSnapshot } from '@/server/web/gantt-data';
import { isoCalendarDay, planningDay, saoPauloDay } from '@/server/web/gantt';
import { createPcpData, type PcpCellQueue } from '@/server/web/pcp-data';
import { createProjectRouteData, type ProjectRouteSnapshot } from '@/server/web/project-route-data';
import { createStageApprovalData, type StageApprovalPage } from '@/server/web/stage-approval-data';
import { readSsoWorkshopContext, ssoWorkshopRead } from '@/server/web/sso-bridge';
import { ReportCatalogError } from './catalog';
import type { readMcpAccess } from './mcp-auth';

type Session = Awaited<ReturnType<typeof readMcpAccess>>;
export const operationalPage = z.number().int().min(1).max(1000);
export const cellQueueFields = {
  celula: z.string().trim().min(1).max(140),
  dias: z.number().int().min(1).max(28).optional(),
  visao: z.enum(['todas', 'em_execucao', 'pausadas', 'previstas', 'bloqueadas', 'sem_data']).optional(),
  pagina: operationalPage.optional(),
};
type QueueInput = z.infer<z.ZodObject<typeof cellQueueFields>>;
type Window = { start: number; days: number };
const pageSize = 25;
const terminal = (status: string | null) => status === 'finalizado' || status === 'n_a';
const shorten = (text: string | null | undefined) => text?.slice(0, 240) ?? null;

function pageOf<T>(items: T[], page: number) {
  const start = (page - 1) * pageSize;
  return { total: items.length, pagina: page, proxima_pagina: start + pageSize < items.length ? page + 1 : null,
    itens: items.slice(start, start + pageSize) };
}

function projectLinks(gantt: GanttSnapshot) {
  const byAllocation = new Map(gantt.items.map(row => [row.id, row]));
  const predecessors = new Map<string, { alocacao: string; celula: string; nome: string | null; status: string | null; espera_dias: number }[]>();
  for (const link of gantt.links) {
    const predecessor = byAllocation.get(link.predecessor_id)!;
    const items = predecessors.get(link.successor_id) ?? [];
    items.push({ alocacao: predecessor.id, celula: predecessor.celula_id, nome: predecessor.celula_nome,
      status: predecessor.status, espera_dias: link.lag_days });
    predecessors.set(link.successor_id, items);
  }
  return { byAllocation, predecessors };
}

function executionByAllocation(snapshot: ExecutionSnapshot) {
  const allocations = new Map(snapshot.allocations.map(row => [row.id, row]));
  const sessions = new Map<string, ExecutionSnapshot['sessions']>();
  for (const row of snapshot.sessions) {
    const items = sessions.get(row.allocation_id) ?? [];
    items.push(row);
    sessions.set(row.allocation_id, items);
  }
  return (id: string, updatedAt: string, projectClosed = false) => {
    const allocation = allocations.get(id);
    if (!snapshot.complete || !allocation || allocation.retired
      || allocation.project_closed !== projectClosed || allocation.updated_at !== updatedAt) return null;
    const valid = (sessions.get(id) ?? []).filter(row => row.state !== 'void');
    const last = valid.reduce<ExecutionSnapshot['sessions'][number] | null>((latest, row) => {
      if (!row.last_received_at) return latest;
      return !latest?.last_received_at || Date.parse(row.last_received_at) > Date.parse(latest.last_received_at) ? row : latest;
    }, null);
    return {
      em_execucao: valid.filter(row => row.state === 'running').length,
      pausados: valid.filter(row => row.state === 'paused').length,
      encerrados: valid.filter(row => row.state === 'finished').length,
      em_revisao: valid.filter(row => row.needs_review).length,
      ultimo_evento_apontado_em: last?.last_captured_at ?? null,
      ultimo_evento_recebido_em: last?.last_received_at ?? null,
      aviso_de_relogio: valid.some(row => row.clock_warning),
    };
  };
}

export function projectOperationalView(route: ProjectRouteSnapshot, gantt: GanttSnapshot, execution: ExecutionSnapshot,
  approvals: StageApprovalPage | null, page: number) {
  const readExecution = executionByAllocation(execution);
  const { byAllocation, predecessors } = projectLinks(gantt);
  const plan = gantt.projects.find(project => project.id === route.project.id);
  const planRevisionMatches = !!plan && plan.updated_at === route.project.updated_at;
  const stages = route.items.map(row => {
    const planned = byAllocation.get(row.id);
    const aligned = planRevisionMatches && planned?.updated_at === row.updated_at ? planned : null;
    const observed = readExecution(row.id, row.updated_at, route.project.closed);
    const isOpen = !route.project.closed && !terminal(row.status);
    return {
      alocacao: row.id, celula: row.celula_id, nome: row.celula_nome, ordem: row.indice,
      status: row.status, visivel_no_operacional: row.visibilidade, atualizado_em: row.updated_at, aberta: isOpen,
      inicio_previsto: aligned?.data_inicio ?? null, fim_previsto: aligned?.data_limite ?? null,
      bloqueada: aligned ? aligned.bloqueada === 'sim' : null, motivo_bloqueio: shorten(aligned?.motivo_bloqueio),
      predecessoras: aligned ? (predecessors.get(row.id) ?? []).slice(0, 12) : null,
      total_predecessoras: aligned ? predecessors.get(row.id)?.length ?? 0 : null,
      agenda_conferida: !!aligned, apontamentos: observed,
    };
  });
  const open = stages.filter(row => row.aberta);
  const current = open.filter(row => row.apontamentos?.em_execucao || row.apontamentos?.pausados);
  const pending = open.filter(row => !row.apontamentos?.em_execucao && !row.apontamentos?.pausados);
  return {
    projeto: { id: route.project.id, os: route.project.numero, nome: route.project.nome, status: route.project.status_pcp,
      status_rotulo: route.project.status_pcp === 'atrasado' ? 'Atrasado' : null,
      prazo_vencido: !route.project.closed && planRevisionMatches && projectDeadline({
        data_prevista_final: plan.planned_end, status_pcp: route.project.status_pcp, data_real_de_entrega: route.project.data_real_de_entrega,
      }).overdue,
      encerrado: route.project.closed, entregue_em: route.project.data_real_de_entrega,
      inicio_previsto: planRevisionMatches ? plan.planned_start : null, fim_previsto: planRevisionMatches ? plan.planned_end : null,
      prazo_contratual: planRevisionMatches ? plan.contract_date : null, prazo_renegociado: planRevisionMatches ? plan.renegotiated_date : null,
      link: `/projetos/${route.project.id}?tab=planejamento` },
    fontes: { roteiro: { versao: route.route_version, projeto_atualizado_em: route.project.updated_at },
      cronograma: { consultado_em: gantt.as_of, versao: planRevisionMatches ? plan.plan_version : null, completo: gantt.complete,
        etapas_sem_agenda_conferida: stages.filter(row => !row.agenda_conferida).length },
      apontamentos: { consultado_em: execution.as_of, completo: execution.complete,
        etapas_abertas_sem_leitura_conferida: open.filter(row => !row.apontamentos).length } },
    situacao_apontamentos: route.project.closed ? 'projeto_encerrado' : current.length ? 'com_apontamento_ativo'
      : open.some(row => !row.apontamentos) ? 'consulta_incompleta' : 'sem_apontamento_ativo',
    celulas_atuais: { total: current.length, itens: current.slice(0, pageSize) },
    etapas_abertas_no_roteiro: { total: pending.length, itens: pending.slice(0, 5) },
    roteiro: pageOf(stages, page),
    aprovacoes_pendentes: approvals ? { estado: 'consultadas', pagina: approvals.page, total: approvals.total,
      proxima_pagina: approvals.page * approvals.page_size < approvals.total ? approvals.page + 1 : null,
      itens: approvals.items.map(({ stage, origin, destination }) => ({
        id: stage.id, alocacao_origem: stage.celula_projeto_id, celula_origem: stage.celula_origem_id,
        nome_origem: origin?.nome ?? null, celula_destino: stage.celula_destino_id, nome_destino: destination?.nome ?? null,
        bloqueia_avanco: stage.bloquear_avanco_sem_aprov, atualizado_em: stage.updated_at, link: `/aprovacoes/${stage.id}`,
      })) } : { estado: 'sem_permissao' },
  };
}

function capacityForQueue(snapshot: CapacitySnapshot, queue: PcpCellQueue, window: Window) {
  if (!snapshot.complete) return { estado: 'incompleta', consultada_em: snapshot.as_of };
  const allocations = new Map(queue.items.map(item => [item.id, item]));
  const load = dailyLoad(snapshot.resources, snapshot.bookings, snapshot.start, snapshot.days);
  const changed = new Set<string>();
  const coverage = new Set<string>();
  const end = isoCalendarDay(window.start + window.days - 1);
  const matchingBookings = new Set(snapshot.bookings.flatMap(booking => {
    const allocation = allocations.get(booking.allocation_id);
    if (!allocation || booking.day > end) return [];
    if (booking.project_id !== allocation.projeto_id || booking.retired || booking.project_closed
      || allocation.updated_at !== booking.allocation_updated_at) {
      changed.add(booking.allocation_id);
      return [];
    }
    return [booking.id];
  }));
  const days = Array.from({ length: window.days }, (_, index) => {
    const date = isoCalendarDay(window.start + index);
    const kinds = new Map<string, { tipo: 'pessoa' | 'maquina'; recursos: number; minutos_disponiveis: number;
      minutos_reservados_oficina: number; minutos_reservados_celula: number; recursos_sobrecarregados: number; minutos_excedentes: number }>();
    for (const { resource, days } of load.rows) {
      const day = days[index];
      const reserved = day.bookings.filter(booking => matchingBookings.has(booking.id));
      if (!reserved.length || day.availableMinutes === null) continue;
      const kind = kinds.get(resource.kind) ?? { tipo: resource.kind, recursos: 0, minutos_disponiveis: 0,
        minutos_reservados_oficina: 0, minutos_reservados_celula: 0, recursos_sobrecarregados: 0, minutos_excedentes: 0 };
      kind.recursos++;
      kind.minutos_disponiveis += day.availableMinutes;
      kind.minutos_reservados_oficina += day.bookedMinutes;
      kind.minutos_reservados_celula += reserved.reduce((total, booking) => total + booking.minutes, 0);
      kind.recursos_sobrecarregados += Number(day.overloaded === true);
      kind.minutos_excedentes += Math.max(0, day.bookedMinutes - day.availableMinutes);
      kinds.set(resource.kind, kind);
      for (const booking of reserved) coverage.add(booking.allocation_id);
    }
    return { data: date, recursos_por_tipo: [...kinds.values()] };
  });
  return { estado: changed.size ? 'revisoes_divergentes' : coverage.size ? 'reservas_encontradas' : 'sem_reservas_no_periodo',
    escopo: 'recursos com reserva para etapas abertas da célula no dia; ocupação de toda a oficina nesses recursos',
    consultada_em: snapshot.as_of, etapas_com_reserva: coverage.size, etapas_com_revisao_divergente: changed.size,
    dias_com_sobrecarga: days.filter(day => day.recursos_por_tipo.some(kind => kind.recursos_sobrecarregados)).map(day => day.data), dias: days };
}

export function cellOperationalView(queue: PcpCellQueue, execution: ExecutionSnapshot, capacity: CapacitySnapshot, window: Window,
  input: Pick<QueueInput, 'visao' | 'pagina'>, queueReadAt: string) {
  const readExecution = executionByAllocation(execution);
  const rows = queue.items.map(item => {
    const observed = readExecution(item.id, item.updated_at);
    const day = planningDay(item.data_inicio);
    const previsto = day !== null && day >= window.start && day < window.start + window.days
      && !observed?.em_execucao && !observed?.pausados && !observed?.encerrados;
    return {
      os: item.numero_projeto, projeto: item.projeto_id, alocacao: item.id, equipamento: item.tipo_equipamento_nome_export,
      posicao: item.posicao, prioridade: item.prioridade, status: item.status, visivel_no_operacional: item.visibilidade,
      bloqueada: item.bloqueada === 'sim', motivo_bloqueio: shorten(item.motivo_bloqueio),
      inicio_previsto: item.data_inicio, fim_previsto: item.data_limite, horas_previstas: item.horas_previstas,
      horas_realizadas: item.horas_realizadas, atualizado_em: item.updated_at, apontamentos: observed,
      prevista_no_periodo: previsto, link: `/projetos/${item.projeto_id}?tab=planejamento`,
    };
  });
  const groups = {
    todas: rows, em_execucao: rows.filter(row => row.apontamentos?.em_execucao),
    pausadas: rows.filter(row => row.apontamentos?.pausados), previstas: rows.filter(row => row.prevista_no_periodo),
    bloqueadas: rows.filter(row => row.bloqueada), sem_data: rows.filter(row => row.inicio_previsto === null),
  };
  const view = input.visao ?? 'todas';
  return {
    celula: { id: queue.cell.id, nome: queue.cell.nome, atualizada_em: queue.cell.updated_at, link: `/planejamento/fila?cell=${queue.cell.id}` },
    periodo: { inicio: isoCalendarDay(window.start), fim_inclusivo: isoCalendarDay(window.start + window.days - 1), dias: window.days, fuso: 'America/Sao_Paulo' },
    fontes: { fila_pcp: { consultada_em: queueReadAt, versao: queue.queue_version }, apontamentos: { consultados_em: execution.as_of,
      completo: execution.complete, etapas_sem_leitura_conferida: rows.filter(row => !row.apontamentos).length } },
    resumo: { os_distintas: new Set(rows.map(row => row.projeto)).size, etapas_abertas: rows.length,
      em_execucao_confirmada: groups.em_execucao.length, pausadas_confirmadas: groups.pausadas.length,
      previstas_no_periodo: groups.previstas.length, previstas_sem_leitura_de_apontamentos: groups.previstas.filter(row => !row.apontamentos).length,
      bloqueadas: groups.bloqueadas.length, sem_data_inicio: groups.sem_data.length, sem_estimativa: rows.filter(row => row.horas_previstas === null).length },
    capacidade: capacityForQueue(capacity, queue, window),
    fila: { visao: view, ...pageOf(groups[view], input.pagina ?? 1) },
  };
}

function operationalAccess(session: Session) {
  const { access, context } = session;
  if (!EXECUTION_READ_SCOPES.every(scope => hasWebCapability(access, scope))) {
    throw new ReportCatalogError(403, 'A consulta operacional exige acesso a Projetos e Planejamento no EM.');
  }
  return [access.client, access.sso.capabilities, ssoWorkshopRead(access.sso, access.client, context.workshop.id)] as const;
}

async function confirmWorkshop(session: Session) {
  const current = await readSsoWorkshopContext(session.access.sso);
  if (current.workshop.id !== session.context.workshop.id) throw new ReportCatalogError(403, 'A oficina da sessão foi alterada.');
}

export async function readProjectOperationalContext(session: Session, project: string, page = 1) {
  const access = operationalAccess(session);
  try {
    const [route, gantt, execution, approvals] = await Promise.all([
      createProjectRouteData(...access).getProjectRoute(project),
      createGanttData(...access).getGanttSnapshot({ project_id: project, cell_id: null, include_closed: true }),
      createExecutionData(...access).getExecutionSnapshot({ project_id: project, cell_id: null, session_id: null, include_closed: true }),
      hasWebCapability(session.access, 'em.approvals.read')
        ? createStageApprovalData(...access).listStageApprovals({ project, state: 'pending', page }) : null,
    ]);
    if (!route) throw new ReportCatalogError(404, 'Projeto indisponível nesta oficina.');
    if (!route.complete) throw new ReportCatalogError(413, 'O roteiro excede o limite da consulta operacional.');
    await confirmWorkshop(session);
    return { oficina: session.context.workshop.code, ...projectOperationalView(route, gantt, execution, approvals, page) };
  } catch (error) {
    if (error instanceof GanttSelectionUnavailable || error instanceof ExecutionSelectionUnavailable) {
      throw new ReportCatalogError(404, 'Projeto indisponível nesta oficina.');
    }
    throw error;
  }
}

const normalizedCellName = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function readCellOperationalContext(session: Session, input: QueueInput) {
  const access = operationalAccess(session);
  const pcp = createPcpData(...access);
  const today = saoPauloDay(new Date())!;
  const days = input.dias ?? 5;
  let cell = input.celula.toLowerCase();
  if (!z.uuid().safeParse(cell).success) {
    const { cells } = await pcp.getPcpChoices();
    const matches = cells.filter(item => normalizedCellName(item.nome) === normalizedCellName(input.celula));
    if (!matches.length) throw new ReportCatalogError(404, 'Célula indisponível nesta oficina. Informe o nome completo ou o UUID.');
    if (matches.length > 1) {
      await confirmWorkshop(session);
      return { oficina: session.context.workshop.code, estado: 'nome_ambiguo', total: matches.length,
        celulas: matches.slice(0, pageSize), mensagem: 'Escolha a célula pelo UUID.' };
    }
    cell = matches[0].id;
  }
  const queue = await pcp.getCellQueue(cell);
  if (!queue) throw new ReportCatalogError(404, 'Célula indisponível nesta oficina.');
  if (!queue.complete) throw new ReportCatalogError(413, 'A fila excede o limite da consulta operacional.');
  const queueReadAt = new Date().toISOString();
  let execution, capacity;
  try {
    [execution, capacity] = await Promise.all([
      createExecutionData(...access).getExecutionSnapshot({ project_id: null, cell_id: cell, session_id: null, include_closed: false }),
      createCapacityData(...access).getCapacitySnapshot({ start: isoCalendarDay(today), days: days <= 7 ? 7 : days <= 14 ? 14 : 28, project_id: null }),
    ]);
  } catch (error) {
    if (error instanceof ExecutionSelectionUnavailable) throw new ReportCatalogError(404, 'Célula indisponível nesta oficina.');
    throw error;
  }
  await confirmWorkshop(session);
  return { oficina: session.context.workshop.code, ...cellOperationalView(queue, execution, capacity, { start: today, days }, input, queueReadAt) };
}
