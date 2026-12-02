import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellOperationalView, projectOperationalView } from '../src/server/reports/operational-context';
import type { CapacitySnapshot } from '../src/server/web/capacity-data';
import type { ExecutionSnapshot } from '../src/server/web/execution-data';
import type { GanttSnapshot } from '../src/server/web/gantt-data';
import { calendarDay } from '../src/server/web/gantt';
import type { PcpCellQueue } from '../src/server/web/pcp-data';
import type { ProjectRouteSnapshot } from '../src/server/web/project-route-data';
import type { StageApprovalPage } from '../src/server/web/stage-approval-data';

const updated = '2026-12-01T12:00:00Z';
const changed = '2026-12-02T18:00:00Z';
const start = '2026-12-02';
const window = { start: calendarDay(start)!, days: 5 };
const version = 'a'.repeat(64);
const route: ProjectRouteSnapshot = {
  project: { id: 'p1', numero: 'OS-1', nome: 'Motor', status_pcp: 'aberto', data_real_de_entrega: null, updated_at: updated, closed: false },
  items: [
    { id: 'a1', celula_id: 'c1', celula_nome: 'Recebimento', status: 'finalizado', visibilidade: true, indice: 1, updated_at: updated },
    { id: 'a2', celula_id: 'c2', celula_nome: 'Peritagem Mecânica', status: 'aberto', visibilidade: true, indice: 2, updated_at: updated },
    { id: 'a3', celula_id: 'c3', celula_nome: 'Ensaios', status: 'aberto', visibilidade: false, indice: 3, updated_at: updated },
    { id: 'a4', celula_id: 'c4', celula_nome: 'Montagem', status: 'aberto', visibilidade: true, indice: 4, updated_at: updated },
  ], route_version: version, total: 4, complete: true,
};
const gantt: GanttSnapshot = {
  as_of: updated, filters: { project_id: 'p1', cell_id: null, include_closed: true }, total: 4, complete: true,
  items: route.items.map(row => ({ ...row, projeto_id: 'p1', celula_id: row.celula_id!, numero_projeto: 'OS-1',
    cliente_nome_export: 'Cliente', bloqueada: row.id === 'a4' ? 'sim' : 'n_o',
    motivo_bloqueio: row.id === 'a4' ? 'Aguardando material' : null, prioridade: 'media',
    posicao: null, responsavel_nome: 'Responsável privado', data_inicio: changed, data_limite: null, can_edit: false })),
  projects: [{ id: 'p1', numero: 'OS-1', nome: 'Motor', updated_at: updated, plan_version: version, closed: false,
    planned_start: updated, planned_end: null, contract_date: changed, renegotiated_date: null }],
  cells: route.items.map(row => ({ id: row.celula_id!, nome: row.celula_nome })),
  links: [{ projeto_id: 'p1', predecessor_id: 'a3', successor_id: 'a4', lag_days: 2 }], baseline: null, settings: [],
};
const allocations: ExecutionSnapshot['allocations'] = route.items.map(row => ({ id: row.id, project_id: 'p1', cell_id: row.celula_id!,
  numero_projeto: 'OS-1', cliente_nome: null, cell_name: row.celula_nome, status: row.status, retired: false, project_closed: false,
  visible: row.visibilidade, blocked: row.id === 'a4', planned_start: changed, planned_end: null, updated_at: updated }));
const session = (row: ExecutionSnapshot['allocations'][number], state: ExecutionSnapshot['sessions'][number]['state']) => ({
  id: 'session-' + row.id, allocation_id: row.id, project_id: row.project_id, cell_id: row.cell_id,
  numero_projeto: row.numero_projeto, cell_name: row.cell_name, operator_id: 'nome-privado', operator_name: 'Operador privado',
  state, needs_review: false, last_event_id: null, last_captured_at: updated, last_received_at: changed, version,
  confirmed_minutes: null, effort_source: null, clock_warning: false, has_review: false,
});
const execution: ExecutionSnapshot = { as_of: changed, filters: { project_id: 'p1', cell_id: null, session_id: null, include_closed: true },
  complete: true, total: 4, allocations, sessions: [session(allocations[0], 'running'), session(allocations[1], 'running'),
    session(allocations[2], 'paused'), session(allocations[3], 'void')], detail: null };
const approvals: StageApprovalPage = { page: 1, page_size: 25, total: 1, items: [{
  stage: { id: 'ap1', projeto_id: 'p1', celula_projeto_id: 'a3', celula_origem_id: 'c3', celula_destino_id: 'c4',
    status: 'nulo', status_cel_proj: null, bloquear_avanco_sem_aprov: true, aprovador_id: 'privado',
    aprovadores_ids: ['privado'], aprovadores_retorno_ids: [], aprovado_por_id: null, data_aprovacao: null, created_at: updated, updated_at: updated },
  allocation: null, project: null, origin: { id: 'c3', nome: 'Ensaios' }, destination: { id: 'c4', nome: 'Montagem' },
  available_actions: [], action_reason: null,
}] };

test('a OS distingue execução, pausa, roteiro, dependência e aprovação sem devolver identidades', () => {
  const result = projectOperationalView(route, gantt, execution, approvals, 1);
  assert.equal(result.situacao_apontamentos, 'com_apontamento_ativo');
  assert.deepEqual(result.celulas_atuais.itens.map(row => [row.alocacao, row.apontamentos?.em_execucao, row.apontamentos?.pausados]), [
    ['a2', 1, 0], ['a3', 0, 1],
  ]);
  assert.deepEqual(result.etapas_abertas_no_roteiro.itens.map(row => row.alocacao), ['a4']);
  assert.equal(result.roteiro.itens[3].predecessoras?.[0].espera_dias, 2);
  assert.equal(result.roteiro.itens[3].motivo_bloqueio, 'Aguardando material');
  assert.equal(result.aprovacoes_pendentes.itens?.[0].celula_destino, 'c4');
  assert.doesNotMatch(JSON.stringify(result), /privad[oa]/);
});

test('uma revisão divergente mantém o roteiro e identifica lacunas em agenda e apontamentos', () => {
  const result = projectOperationalView(route, { ...gantt, projects: [{ ...gantt.projects[0], updated_at: changed }] },
    { ...execution, allocations: allocations.map(row => ({ ...row, updated_at: changed })) }, null, 1);
  assert.equal(result.situacao_apontamentos, 'consulta_incompleta');
  assert.equal(result.celulas_atuais.total, 0);
  assert.equal(result.roteiro.itens[3].bloqueada, null);
  assert.equal(result.roteiro.itens[3].inicio_previsto, null);
  assert.equal(result.roteiro.total, 4);
  assert.equal(result.fontes.apontamentos.etapas_abertas_sem_leitura_conferida, 3);
  assert.equal(result.aprovacoes_pendentes.estado, 'sem_permissao');
});

const queue: PcpCellQueue = {
  cell: { id: 'c2', nome: 'Peritagem Mecânica', updated_at: updated }, total: 30, queue_version: version, complete: true,
  items: Array.from({ length: 30 }, (_, index) => ({ id: 'q' + index, projeto_id: 'p' + index, celula_id: 'c2',
    numero_projeto: 'OS-' + index, cliente_nome_export: 'Privado', tipo_equipamento_nome_export: 'Motor',
    status: 'aberto', bloqueada: index === 2 ? 'sim' : 'n_o', motivo_bloqueio: null, visibilidade: true, prioridade: 'media',
    indice: 1, posicao: index, horas_previstas: null, horas_realizadas: '1.25',
    data_inicio: index === 3 ? '2026-12-02T01:00:00Z' : changed, data_limite: null,
    responsavel_id: 'privado', responsavel_nome: 'Privado', updated_at: updated, })),
};
const queueAllocations = queue.items.map(row => ({ ...allocations[1], id: row.id, project_id: row.projeto_id, numero_projeto: row.numero_projeto }));
const queueExecution: ExecutionSnapshot = { ...execution, allocations: queueAllocations, total: 30,
  sessions: [session(queueAllocations[0], 'running'), session(queueAllocations[1], 'finished')] };
const resource = (id: string, kind: 'pessoa' | 'maquina', available: number) => ({
  id, name: 'Privado ' + id, kind, active: true, updated_at: updated, version, weekly_minutes: Array(7).fill(available),
  exceptions: [], booked_days: [],
});
const booking = (id: string, resource: string, allocation: string, minutes: number) => ({
  id, resource_id: resource, allocation_id: allocation, day: start, minutes, updated_at: updated,
  allocation_updated_at: updated, project_id: queue.items.find(row => row.id === allocation)?.projeto_id ?? 'outra',
  numero_projeto: 'Outra OS', cell_name: null, status: 'aberto',
  retired: false, project_closed: false, planned_start: null, planned_end: null, project_working: true,
});
const capacity: CapacitySnapshot = {
  as_of: changed, start, days: 7, complete: true, totals: { resources: 3, bookings: 4 },
  resources: [resource('r1', 'pessoa', 480), resource('r2', 'pessoa', 480), resource('r3', 'maquina', 600)],
  bookings: [booking('b1', 'r1', 'q0', 240), booking('b2', 'r1', 'outra', 300),
    booking('b3', 'r2', 'outra', 500), booking('b4', 'r3', 'q1', 120)], project_plan: null,
};

test('a fila filtra as chegadas pelo dia local e calcula sobrecarga por recurso vinculado', () => {
  const result = cellOperationalView(queue, queueExecution, capacity, window, { visao: 'previstas' }, changed);
  assert.equal(result.resumo.em_execucao_confirmada, 1);
  assert.equal(result.resumo.previstas_no_periodo, 27);
  assert.deepEqual(result.fila.itens.slice(0, 2).map(row => row.os), ['OS-2', 'OS-4']);
  assert.equal(result.fila.proxima_pagina, 2);
  assert.deepEqual(result.capacidade.dias_com_sobrecarga, [start]);
  assert.deepEqual(result.capacidade.dias?.[0].recursos_por_tipo, [
    { tipo: 'pessoa', recursos: 1, minutos_disponiveis: 480, minutos_reservados_oficina: 540,
      minutos_reservados_celula: 240, recursos_sobrecarregados: 1, minutos_excedentes: 60 },
    { tipo: 'maquina', recursos: 1, minutos_disponiveis: 600, minutos_reservados_oficina: 120,
      minutos_reservados_celula: 120, recursos_sobrecarregados: 0, minutos_excedentes: 0 },
  ]);
  assert.equal(result.capacidade.dias?.[1].recursos_por_tipo.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /privado|Outra OS/i);
});

test('reserva de outra célula ou período incompleto não informa disponibilidade para a célula', () => {
  const other = cellOperationalView(queue, queueExecution, { ...capacity, bookings: [booking('b2', 'r1', 'outra', 500)] }, window, {}, changed);
  assert.equal(other.capacidade.estado, 'sem_reservas_no_periodo');
  assert.deepEqual(other.capacidade.dias_com_sobrecarga, []);
  const partial = cellOperationalView(queue, queueExecution, { ...capacity, complete: false }, window, {}, changed);
  assert.equal(partial.capacidade.estado, 'incompleta');
  assert.equal(partial.capacidade.dias, undefined);
});
