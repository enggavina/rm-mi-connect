import { cellStatusLabels, type CellStatus } from '../web/cell-statuses';
import type { OperationProjectDetail, OperationProjectRow } from './project-cache';

type Row = OperationProjectRow;
type Format = (value: unknown) => unknown;
type Mapping = readonly [label: string, key: string, format?: Format];

export function projectText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function cellStatus(value: unknown) {
  const key = projectText(value);
  return key && Object.hasOwn(cellStatusLabels, key) ? cellStatusLabels[key as CellStatus] : projectLabel(key);
}

export function projectLabel(value: unknown) {
  const labels: Record<string, string> = { direcionado: 'Revisar', aprovado: 'Concluído', nulo: 'Ag. aprovação',
    reprovado: 'Retornado', em_an_lise: 'Em análise', sim: 'Sim', n_o: 'Não' };
  const text = projectText(value);
  return text ? (Object.hasOwn(labels, text) ? labels[text] : text.replace(/_/g, ' ')) : 'Pendente';
}

const operationalDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'numeric', year: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric', timeZone: 'America/Sao_Paulo' });

function timestamp(value: unknown) {
  const raw = projectText(value);
  if (!raw) return;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.split('-').reverse().join('/');
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : operationalDate.format(date);
}

function fields(row: Row | undefined, mapping: readonly Mapping[]): [string, unknown][] {
  return mapping.map(([label, key, format]) => [label, format ? format(row?.[key]) : row?.[key]]);
}

function printable(value: unknown): string | undefined {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) return value.map(printable).filter(Boolean).join(', ') || undefined;
  return projectText(value);
}

function group(title: string, items: [string, unknown][]) {
  return { title, fields: items.flatMap(([label, raw]) => {
    const value = printable(raw);
    return value === undefined ? [] : [{ label, value }];
  }) };
}

export function readProjectContext(detail: OperationProjectDetail) {
  // checkedProjectResult verifies the selected project and the one exact allocation.
  const project = detail.tables.rm_projetos![0];
  const allocation = detail.tables.rm_celulas_projeto![0];
  const equipment = detail.tables.rm_equipamentos?.find(row => row.id === project.equipamento_id && row.projeto_id === project.id);
  const customer = detail.tables.rm_clientes?.find(row => row.id === project.cliente_id);
  const type = detail.tables.rm_tipos_equipamento?.find(row => row.id === (project.tipo_equipamento_id || equipment?.tipo_equipamento_id));
  const number = projectText(project.numero);
  const client = projectText(customer?.nome) || projectText(project.cliente_nome_exportacao) || projectText(allocation.cliente_nome_export);
  const description = projectText(project.descricao_equipamento) || projectText(equipment?.descricao);
  const title = number ? `OS ${number}` : 'Projeto em recebimento';
  return { project, allocation, equipment, customer, client, description, number, title,
    typeName: projectText(type?.nome) || projectText(allocation.tipo_equipamento_nome_export),
    cell: detail.cell_name, cellId: detail.cell_id, projectId: detail.project_id };
}

export function operationProjectSummary(detail: OperationProjectDetail) {
  const { project, allocation, title, cell, cellId, projectId, client, description, typeName } = readProjectContext(detail);
  const approvals = detail.tables.rm_aprovacoes_etapas ?? [];
  return { title, cell, cellId, projectId, allocationId: allocation.id, status: cellStatus(allocation.status),
    equipment: description || projectText(project.nome) || typeName || 'Equipamento',
    client: client || 'Cliente não informado',
    scope: projectText(project.escopo_abreviado) || projectText(allocation.escopo_abreviado),
    blocked: allocation.bloqueada === 'sim'
      ? projectText(allocation.motivo_bloqueio) || 'Execução bloqueada pelo planejamento. A consulta continua disponível.'
      : undefined,
    formCount: new Set(Array.isArray(allocation.forms_ids) ? allocation.forms_ids : []).size,
    approvedStages: approvals.filter(stage => stage.status === 'aprovado').length,
    pendingStages: approvals.filter(stage => !stage.status || stage.status === 'nulo').length,
  };
}

export function operationFormCounts(detail: OperationProjectDetail) {
  const allocation = detail.tables.rm_celulas_projeto?.[0];
  const linked = new Set(Array.isArray(allocation?.forms_ids) ? allocation.forms_ids : []);
  const visible = new Set(detail.tables.rm_forms?.filter(row => linked.has(row.id)).map(row => row.id));
  const revisions = detail.tables.rm_registros_formulario?.filter(row => row.status === 'direcionado'
    && typeof row.form_id === 'string' && visible.has(row.form_id) && row.projeto_id === detail.project_id && row.celula_id === detail.cell_id).length;
  return { formCount: visible.size, revisions: revisions ?? 0 };
}

export function operationProjectInformation(detail: OperationProjectDetail) {
  const { project: p, allocation: a, equipment: e, customer, client, description, number, title, typeName, cell, cellId, projectId } =
    readProjectContext(detail);
  const users = new Map(detail.tables.rm_users?.map(row => [row.id, projectText(row.nome)]));
  const person = (id: unknown) => typeof id === 'string' ? users.get(id) : undefined;
  const history = Array.isArray(a.status_historico) ? a.status_historico.map(cellStatus).join(' → ') : undefined;
  return { title, cell, cellId, projectId, sections: [
    group('Cliente e projeto', [
      ['Número / OS', number || 'Aguardando numeração pelo planejamento'], ['Nome', p.nome], ['Cliente', client],
      ['Código do cliente', customer?.codigo], ['Sobre o cliente', customer?.descricao],
      ...fields(p, [['Contato', 'contato'], ['Proprietário', 'proprietario'], ['Parceiro', 'nome_parceiro']]),
      ['Tipo de equipamento', typeName], ['Descrição do equipamento', description],
      ...fields(p, [['Escopo', 'escopo_abreviado'], ['Descrição do escopo', 'descricao_cod_escopo'],
        ['Status do projeto', 'status', projectLabel], ['Status do planejamento', 'status_pcp', projectLabel],
        ['Gestor responsável', 'gestor_responsavel_id', person], ['Cadastrado por', 'created_by_user_id', person],
        ['Unidade de negócio', 'unidade_de_negocio_bu'], ['Centro de resultado', 'centro_de_resultado'],
        ['Número da nota fiscal', 'nota_fiscal'], ['Eventualidades', 'eventualidades']]),
    ]),
    group('Prazos e datas', fields(p, [
      ['Chegada do equipamento', 'chegada_do_equipamento', timestamp], ['Nota de entrada', 'data_nota_entrada', timestamp],
      ['Início previsto', 'data_prevista_inicio', timestamp], ['Fim previsto', 'data_prevista_final', timestamp],
      ['Data contratual', 'data_contratual', timestamp], ['Data renegociada', 'data_renegociada', timestamp],
      ['Prazo de execução', 'prazo_execucao'], ['Início do delineamento', 'data_inicio_delineamento', timestamp],
      ['Fim do delineamento', 'data_final_delineamento', timestamp], ['Envio para o comercial', 'data_envio_para_comercial', timestamp],
      ['Handover', 'data_de_handover', timestamp], ['Entrega realizada', 'data_real_de_entrega', timestamp],
      ['Motivo do replanejamento', 'replanejamento_motivo'], ['Cadastro', 'created_at', timestamp], ['Última atualização', 'updated_at', timestamp],
    ])),
    group('Identificação do equipamento', [
      ['Placa do motor', e?.placa_motor ? e.placa_motor === 'c___placa' ? 'Com placa' : 'Sem placa' : undefined],
      ...fields(e, [['Descrição', 'descricao'], ['Fabricante', 'fabricante'], ['Modelo', 'modelo'], ['Número de série', 'numero_serie'],
        ['Embarcação', 'embarcacao'], ['Certificado', 'certificado'], ['Norma', 'norma']]),
    ]),
    group('Dados elétricos', fields(e, [
      ['Potência', 'potencia'], ['Rotação', 'rotacao'], ['Tensão do estator', 'tensao_estator'], ['Tipo de tensão', 'tipo_tensao'],
      ['Corrente do estator', 'corrente_estator'], ['Corrente de partida', 'corrente_partida'], ['Frequência', 'frequencia'],
      ['Classe de isolamento', 'classe_isolamento'], ['Fator de potência', 'fp'], ['Fator de serviço', 'fs'],
      ['Número de cabos', 'numero_cabos'], ['Ligação', 'ligacao'],
    ])),
    group('Construção e condição cadastrada', fields(e, [
      ['Grau IP', 'grau_ip'], ['Forma', 'forma'], ['Regime', 'regime'], ['Peso', 'peso'], ['Componentes', 'componentes'],
      ['Desmontar para orçar', 'desmontar_para_orcar', value => value && projectLabel(value)],
      ['Ensaiar antes de desmontar', 'ensaiar_antes_desmontar', value => value && projectLabel(value)],
      ['Teste intermediário', 'teste_intermediario', value => value && projectLabel(value)],
    ])),
    group(`Execução · ${cell}`, [
      ['Status', cellStatus(a.status)], ['Histórico de status', history],
      ...fields(a, [['Responsável', 'responsavel_id', person], ['Equipe', 'equipe'], ['Oficina', 'oficina'],
        ['Prioridade', 'prioridade'], ['Criticidade', 'criticidade'], ['Horas previstas', 'horas_previstas'],
        ['Horas realizadas', 'horas_realizadas'], ['Início', 'data_inicio', timestamp], ['Prazo', 'data_limite', timestamp],
        ['Fim realizado', 'data_fim_real', timestamp], ['Replanejada em', 'replanejada_em', timestamp],
        ['Replanejada por', 'replanejada_por_id', person], ['Última alteração por', 'modified_by_id', person]]),
      ['Bloqueada', a.bloqueada === 'sim'],
      ...fields(a, [['Motivo do bloqueio', 'motivo_bloqueio'], ['Motivo do atraso', 'motivo_atraso'],
        ['Observação', 'observacao'], ['Dependências', 'depende_de']]),
    ]),
  ] };
}
