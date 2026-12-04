import { projectCalendarDay } from '@/shared/project-deadline';
import { date, Status } from './ui';

type Stage = { id: string; name: string; status: string | null; blocked: boolean; running: boolean; reason?: string | null;
  owner?: string; due?: string | null; estimate?: string | number | null; approvedAction?: string };

const dayText = (value: string | null | undefined) => projectCalendarDay(value)?.split('-').reverse().join('/') ?? 'Não informada';
export function ProjectPlanningOverview({ project, stages, latest, executionKnown, closed }: {
  project: { id: string; committed?: string | null; forecast?: string | null; delivered?: string | null; owner?: string };
  stages: Stage[]; latest?: string; executionKnown: boolean; closed: boolean;
}) {
  const open = stages.filter(stage => stage.status !== 'finalizado' && stage.status !== 'n_a');
  const running = open.filter(stage => stage.running);
  const ready = open.filter(stage => stage.status === 'para_execu__o' || stage.status === 'retornado');
  const next = closed ? null : open.find(stage => stage.blocked) ?? open.find(stage => stage.approvedAction)
    ?? open.find(stage => !stage.owner || stage.estimate == null || !stage.due) ?? ready[0];
  const commitment = projectCalendarDay(project.committed);
  const scheduled = projectCalendarDay(project.delivered || project.forecast);
  const deviation = commitment && scheduled
    ? (Date.parse(scheduled) - Date.parse(commitment)) / 86_400_000 : null;
  const action = next?.blocked ? next.reason || 'Conferir bloqueio' : next?.approvedAction ? 'Conferir aprovação da etapa'
    : next && (!next.owner || next.estimate == null || !next.due) ? 'Completar o planejamento da etapa' : 'Acompanhar início da etapa';
  const plannedUrl = next ? `/projetos/${project.id}?tab=planejamento&allocation=${next.id}#celula-${next.id}` : '';
  return <section className="panel" aria-label="Visão geral do planejamento">
    <div className="panel-header"><h2>Visão geral do planejamento</h2><a className="text-link" href={`/cronograma?view=gantt&scope=project&project=${project.id}`}>Abrir Gantt</a></div>
    <div className="panel-content">
      <dl className="details-grid">
        <div><dt>Entrega acordada</dt><dd>{dayText(project.committed)}</dd></div>
        <div><dt>{project.delivered ? 'Entrega realizada' : 'Previsão cadastrada'}</dt><dd>{dayText(project.delivered || project.forecast)}</dd></div>
        <div><dt>{project.delivered ? 'Desvio realizado' : 'Desvio previsto'}</dt><dd>{deviation == null ? 'Sem base para comparação' : `${deviation > 0 ? '+' : ''}${deviation} dia(s) corrido(s)`}</dd></div>
      </dl>
      <h3>Etapas do projeto</h3>
      {stages.length ? <ul className="catalog-tabs" style={{ listStyle: 'none', flexWrap: 'wrap', padding: 0 }}>
        {stages.map(stage => <li key={stage.id}><strong>{stage.name}</strong>{' '}<Status value={stage.blocked ? 'inativo' : stage.status} label={stage.blocked ? 'Bloqueada' : undefined} /></li>)}
      </ul> : <p className="form-note">Nenhuma célula planejada.</p>}
      {running.length > 0 && <p><strong>Em execução com apontamento ativo</strong> · {running.map(stage => stage.name).join(', ')}</p>}
      {next && <div className="notice"><h3>Próxima decisão</h3><p><strong>{next.name}</strong> · {action}</p>
        <p>Responsável · {next.owner || project.owner || 'A atribuir'} · Prazo da etapa · {dayText(next.due)}</p>
        <a className="text-link" href={next.approvedAction && !next.blocked ? next.approvedAction : plannedUrl}>{next.approvedAction && !next.blocked ? 'Conferir aprovação' : 'Abrir etapa'}</a>
      </div>}
      <p className="form-note">Último apontamento recebido · {latest ? date(latest, true) : executionKnown ? 'Sem apontamento recebido' : 'Consulta indisponível'}</p>
    </div>
  </section>;
}
