import { displayProjectNumber } from '@/shared/project-number';
import Link from 'next/link';
import { listProjects } from '@/server/web/data';
import { requireWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { listAdvancedProjects } from '@/server/web/project-list-data';
import { readWorkshopOperations } from '@/server/web/workshop-operation-reader';
import { emptyProjectView, projectListHref } from '@/shared/project-list-view';
import { ProjectListPanel } from '@/components/web/project-list-panel';
import { Empty, PageHeading, Pagination, ProjectDeadline, Status, date } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
const mobileVisibilityLabels = new Map([
  ['visible', 'Visível no Mobile'], ['hidden', 'Oculto no Mobile'],
  ['mixed', 'Visível em algumas células'], ['unconfigured', 'Sem configuração'],
]);

export default async function Projetos({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams; const filters = Object.fromEntries(['q', 'status', 'client', 'cell', 'page', 'mobile_visibility', 'equipment_type', 'from', 'until', 'due', 'sort'].map(key => [key, typeof params[key] === 'string' ? params[key] as string : undefined]));
  const session = await requireWebUser('em.projects.read');
  const canPlan = ['administrador', 'padr_o'].includes(session.profile.perfil) && hasWebCapability(session, 'em.projects.manage');
  const canCheckProtocol = !!session.sso && hasWebCapability(session, 'em.history.read');
  const heading = <PageHeading eyebrow="PROJETOS DA OFICINA" title="Projetos" description="Consulte o equipamento, organize as células e acompanhe os registros do início à entrega." actions={(canCheckProtocol || canPlan) && <>
    {canCheckProtocol && <Link className="button secondary" href="/projetos/protocolo"><Icon name="search" size={16} />Protocolo do Android</Link>}
    {canPlan && <Link className="button" href="/projetos/novo"><Icon name="plus" size={16} />Novo projeto</Link>}
  </>} />;
  const read = await readWorkshopOperations(session);
  if (read) {
    const planning = hasWebCapability(session, 'em.planning.read');
    try {
      const data = await listAdvancedProjects(read, params, planning);
      return <>{heading}<ProjectListPanel key={JSON.stringify([data.view, data.selected])} data={data} planning={planning} /></>;
    } catch {
      return <>{heading}<section className="panel"><div className="panel-content">
        <p className="notice error" role="alert">Não foi possível aplicar os filtros. Confira os valores e as permissões da sua oficina.</p>
        <Link href={projectListHref(emptyProjectView)} className="button secondary">Limpar filtros</Link>
      </div></section></>;
    }
  }
  const data = await listProjects({ ...filters, mobile_visibility: filters.mobile_visibility ?? '' });
  return <>{heading}<section className="panel"><div className="panel-header"><h2>Projetos <span className="inline-count">{data.total}</span></h2><span className="panel-caption">Dados compartilhados com o aplicativo EM</span></div>
      <form className="filters" action="/projetos"><div className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar projeto, OS ou equipamento" name="q" defaultValue={filters.q} placeholder="Buscar OS, projeto ou equipamento…" maxLength={100} /></div><select name="status" aria-label="Status PCP" defaultValue={filters.status || ''}><option value="">Todos os status</option>{data.statuses.map(option => <option key={option.id} value={option.option_key}>{option.bubble_display}</option>)}</select><select name="client" aria-label="Cliente" defaultValue={filters.client || ''}><option value="">Todos os clientes</option>{data.clients.map(client => <option key={client.id} value={client.id}>{client.nome}</option>)}</select>{hasWebCapability(session, 'em.planning.read') && <select name="cell" aria-label="Célula" defaultValue={filters.cell || ''}><option value="">Todas as células</option>{data.cells.map(cell => <option key={cell.id} value={cell.id}>{cell.nome}</option>)}</select>}<label className="field"><span>Visibilidade no Mobile</span><select name="mobile_visibility" defaultValue={filters.mobile_visibility || ''}><option value="">Todos</option><option value="visible">Visível no Mobile</option><option value="hidden">Oculto no Mobile</option></select></label>
      <label className="field"><span>Ordenar por</span><select name="sort" defaultValue={filters.sort || ''}><option value="">Última atualização</option><option value="number">Número do projeto</option><option value="deadline">Data limite</option></select></label>
      <button className="button secondary">Filtrar</button>{Object.values(filters).some(Boolean) && <Link href="/projetos" className="button ghost">Limpar</Link>}
      <details style={{ flexBasis: '100%' }} open={!!(filters.equipment_type || filters.from || filters.until || filters.due)}>
        <summary>Mais filtros</summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12, marginTop: 12 }}>
          <label className="field"><span>Tipo de equipamento</span><select name="equipment_type" defaultValue={filters.equipment_type || ''}>
            <option value="">Todos os tipos</option>{data.types.map(type => <option key={type.id} value={type.id}>{type.nome}</option>)}</select></label>
          <label className="field"><span>Recebimento a partir de</span><input type="date" name="from" defaultValue={filters.from} /></label>
          <label className="field"><span>Recebimento até</span><input type="date" name="until" defaultValue={filters.until} /></label>
          <label className="field"><span>Data limite até</span><input type="date" name="due" defaultValue={filters.due} /></label>
        </div>
      </details></form>
      {filters.mobile_visibility && mobileVisibilityLabels.get(filters.mobile_visibility) && <div className="panel-content"><span className="status">{mobileVisibilityLabels.get(filters.mobile_visibility)}</span></div>}
      {data.rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Projeto / equipamento</th><th>Cliente</th><th>Status PCP</th><th>Visibilidade no Mobile</th><th>Prazo previsto</th><th>Atualizado</th><th className="table-action">Abrir</th></tr></thead><tbody>{data.rows.map(project => <tr key={project.id}><td><Link className="table-title" href={`/projetos/${project.id}`}>{displayProjectNumber(project.numero) || 'Recebimento sem OS'}</Link><span className="table-subtitle">{project.descricao_equipamento_exibicao || project.nome || 'Equipamento não descrito'}</span></td><td>{project.cliente_nome || 'Não informado'}</td><td><Status value={project.status_pcp} /></td><td><span className="status">{mobileVisibilityLabels.get(project.mobile_visibility) ?? 'Sem configuração'}</span></td><td className="table-number"><ProjectDeadline project={project} /></td><td className="table-number">{date(project.updated_at)}</td><td className="table-action"><Link href={`/projetos/${project.id}`} aria-label={`Abrir projeto ${displayProjectNumber(project.numero) || 'em recebimento'}`}><Icon name="arrow" size={15} /></Link></td></tr>)}</tbody></table></div> : <Empty title="Nenhum projeto encontrado" detail="Ajuste a busca e os filtros para consultar outros projetos." />}
      <Pagination {...data} base="/projetos" filters={filters} />
    </section></>;
}
