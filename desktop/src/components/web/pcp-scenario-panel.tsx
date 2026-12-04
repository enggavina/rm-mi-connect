import type { CapacitySnapshot } from '@/server/web/capacity-data';
import type { GanttItem } from '@/server/web/gantt-data';
import { formatGanttDay } from '@/server/web/gantt';
import { comparePcpScenario } from './pcp-scenario';
import { formatMinutesPt } from './capacity-model';

export function PcpScenarioPanel({ original, proposed, capacity, projectId }: {
  original: GanttItem[]; proposed: GanttItem[]; capacity: CapacitySnapshot | null; projectId: string;
}) {
  const scenario = comparePcpScenario(original, proposed, capacity);
  return <section className="panel" aria-label="Comparar replanejamento">
    <div className="panel-header"><h2>Comparar replanejamento</h2><a className="text-link" href={`/planejamento/capacidade?project=${projectId}`}>Conferir reservas</a></div>
    <div className="panel-content">
      <dl className="details-grid">
        <div><dt>Término das etapas no plano vigente</dt><dd>{scenario.beforeEnd === null ? 'Datas incompletas' : formatGanttDay(scenario.beforeEnd)}</dd></div>
        <div><dt>Término das etapas na proposta</dt><dd>{scenario.proposedEnd === null ? 'Datas incompletas' : formatGanttDay(scenario.proposedEnd)}</dd></div>
        <div><dt>Reservas a revisar</dt><dd>{scenario.complete ? scenario.moves.length : 'Capacidade indisponível'}</dd></div>
      </dl>
      {capacity?.complete && <p>Janela de simulação a partir de {capacity.start.split('-').reverse().join('/')} · {capacity.days} dias.</p>}
      {(scenario.missing.length > 0 || scenario.outside.length > 0) && <p className="notice">
        {scenario.missing.length} etapa(s) alterada(s) sem reserva na janela · {scenario.outside.length} etapa(s) com datas ou reservas fora da cobertura da proposta.
      </p>}
      {scenario.affected.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Recurso / Dia</th><th>Carga vigente</th><th>Carga simulada / Disponível</th><th>Outras OS no recurso</th></tr></thead>
        <tbody>{scenario.affected.map(row => <tr key={`${row.resource}:${row.day}`}>
          <td>{row.resource} · {row.day.split('-').reverse().join('/')}</td><td>{formatMinutesPt(row.before)}</td>
          <td>{formatMinutesPt(row.after)} / {formatMinutesPt(row.available)}{row.conflict && <span className="table-subtitle">Sobrecarga</span>}</td>
          <td>{row.otherOrders.join(', ') || '—'}</td>
        </tr>)}</tbody>
      </table></div>}
      <p className="form-note">A confirmação abaixo grava as datas do Gantt. Para alterar reservas, confirme a revisão na tela de capacidade.</p>
    </div>
  </section>;
}
