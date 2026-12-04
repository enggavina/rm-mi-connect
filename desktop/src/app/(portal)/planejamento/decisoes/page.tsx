import { displayProjectNumber } from '@/shared/project-number';
import { PageHeading, Stat, Pagination, Empty } from '@/components/web/ui';
import { PcpNavigation } from '@/components/web/pcp-navigation';
import { dailyLoad, formatMinutesPt } from '@/components/web/capacity-model';
import { getCapacitySnapshot } from '@/server/web/capacity-data';
import { getPcpDecisions } from '@/server/web/pcp-decisions';

const labels = {
  overdue: 'Prazo vencido', delivery_risk: 'Entrega em risco', blocked: 'Etapa bloqueada',
  resource_conflict: 'Conflito de recurso', approval: 'Aguardando aprovação de etapa',
  missing_dates: 'Datas pendentes', missing_owner: 'Sem responsável', missing_estimate: 'Sem estimativa', missing_booking: 'Sem reserva na janela',
};
const civil = (value: string | null) => value ? value.split('-').reverse().join('/') : '—';

export default async function Decisoes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const data = await getPcpDecisions(params.cell, params.page, params.reason);
  const capacity = await getCapacitySnapshot({ start: data.today, days: 14, project_id: null }).catch(() => null);
  const coverage = data.coverage;
  const load = capacity?.complete ? dailyLoad(capacity.resources, capacity.bookings, capacity.start, capacity.days) : null;
  const resources = load?.rows.filter(row => row.resource.active)
    .sort((a, b) => b.totals.overloadedDays - a.totals.overloadedDays || a.resource.name.localeCompare(b.resource.name, 'pt-BR')).slice(0, 8) ?? [];
  return <>
    <PageHeading title="Decisões do planejamento" description={`Janela de capacidade de ${civil(data.today)} a ${civil(data.through)}`} />
    <PcpNavigation active="decisions" />
    <div className="stats-grid">
      <Stat label="Etapas com decisão pendente" value={data.total} icon="alert" accent />
      <Stat label="Sem estimativa" value={coverage.missing_estimate} detail={`de ${coverage.open} etapas abertas`} icon="clock" />
      <Stat label="Sem responsável" value={coverage.missing_owner} detail={`de ${coverage.open} etapas abertas`} icon="users" />
      <Stat label="Com reserva na janela" value={coverage.reserved} detail={`de ${coverage.window} etapas com datas na janela`} icon="calendar" />
    </div>
    <section className="panel">
      <div className="panel-header"><h2>Decisões por OS e célula</h2></div>
      <form className="filters" action="/planejamento/decisoes">
        <select aria-label="Célula" name="cell" defaultValue={data.cell ?? ''}><option value="">Todas as células</option>{data.cells.map(cell => <option key={cell.id} value={cell.id}>{cell.name}</option>)}</select>
        <select aria-label="Motivo" name="reason" defaultValue={data.reason ?? ''}><option value="">Todos os motivos</option>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <button className="button secondary">Filtrar</button>{(data.cell || data.reason) && <a href="/planejamento/decisoes" className="button ghost">Limpar</a>}
      </form>
      {data.rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr>
        <th>OS / Célula</th><th>Motivos</th><th>Compromisso / Previsão</th><th>Responsável</th><th>Ações</th>
      </tr></thead><tbody>{data.rows.map(row => <tr key={row.id}>
        <td><a className="table-title" href={`/projetos/${row.project}`}>{displayProjectNumber(row.number) || (row.project_name ?? 'Recebimento sem OS')}</a><span className="table-subtitle">{row.cell_name}</span></td>
        <td><strong>{labels[row.reasons[0]]}</strong>{row.reasons.slice(1).length > 0 && <span className="table-subtitle">{row.reasons.slice(1).map(reason => labels[reason]).join(' · ')}</span>}
          {(row.block_reason || row.resource) && <span className="table-subtitle">{[row.block_reason, row.resource].filter(Boolean).join(' · ')}</span>}</td>
        <td>{civil(row.committed)} / {civil(row.forecast)}<span className="table-subtitle">Prazo da célula {civil(row.due)}</span></td>
        <td>{row.owner ?? 'A atribuir'}</td>
        <td><a className="text-link" href={`/projetos/${row.project}?tab=planejamento&allocation=${row.id}#celula-${row.id}`}>Abrir etapa</a><br />
          {row.approval && <><a className="text-link" href={`/aprovacoes/${row.approval}`}>Conferir aprovação</a><br /></>}
          <a className="text-link" href={`/cronograma?view=gantt&scope=project&project=${row.project}&allocation=${row.id}`}>Comparar no Gantt</a>
        </td>
      </tr>)}</tbody></table></div> : <Empty title="Nenhuma decisão no recorte" />}
      <Pagination base="/planejamento/decisoes" page={data.page} pageSize={25} total={data.total} filters={{ cell: data.cell ?? undefined, reason: data.reason ?? undefined }} />
    </section>
    <section className="panel">
      <div className="panel-header"><h2>Capacidade cadastrada da oficina</h2><a href="/planejamento/capacidade" className="text-link">Abrir mapa de capacidade</a></div>
      <div className="panel-content"><p>As reservas abaixo são da oficina inteira. Demandas sem estimativa e etapas sem reserva aparecem na triagem.</p></div>
      {resources.length ? <div className="table-scroll"><table className="data-table">
        <thead><tr><th>Recurso</th>{resources[0].days.map(day => <th key={day.date}>{civil(day.date).slice(0, 5)}</th>)}</tr></thead>
        <tbody>{resources.map(row => <tr key={row.resource.id}><th>{row.resource.name}</th>{row.days.map(day => <td key={day.date} style={day.overloaded ? { background: '#fff0ef', color: '#9d2637' } : undefined}>
          <span style={{ whiteSpace: 'nowrap' }}>{formatMinutesPt(day.bookedMinutes)} / {formatMinutesPt(day.availableMinutes)}</span>
          {day.overloaded && <span className="table-subtitle">Sobrecarga</span>}
        </td>)}</tr>)}</tbody></table></div> : <Empty title={load ? 'Nenhum recurso ativo cadastrado' : 'Capacidade indisponível no período'} />}
    </section>
  </>;
}
