import Link from 'next/link';
import { listProjects } from '@/server/web/data';
import { requireWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { Empty, PageHeading, Pagination, ProjectDeadline, Status, date } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
export default async function Projetos({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams; const filters = Object.fromEntries(['q', 'status', 'client', 'cell', 'page'].map(key => [key, typeof params[key] === 'string' ? params[key] as string : undefined]));
  const [data, session] = await Promise.all([listProjects(filters), requireWebUser('em.projects.read')]);
  const canPlan = ['administrador', 'padr_o'].includes(session.profile.perfil) && hasWebCapability(session, 'em.projects.manage');
  const canCheckProtocol = !!session.sso && hasWebCapability(session, 'em.history.read');
  return <><PageHeading eyebrow="PROJETOS DA OFICINA" title="Projetos" description="Consulte o equipamento, organize as células e acompanhe os registros do início à entrega." actions={(canCheckProtocol || canPlan) && <>
    {canCheckProtocol && <Link className="button secondary" href="/projetos/protocolo"><Icon name="search" size={16} />Protocolo do Android</Link>}
    {canPlan && <Link className="button" href="/projetos/novo"><Icon name="plus" size={16} />Novo projeto</Link>}
  </>} />
    <section className="panel"><div className="panel-header"><h2>Todos os projetos <span className="inline-count">{data.total}</span></h2><span className="panel-caption">Dados compartilhados com o aplicativo EM</span></div>
      <form className="filters" action="/projetos"><div className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar projeto, OS ou equipamento" name="q" defaultValue={filters.q} placeholder="Buscar OS, projeto ou equipamento…" maxLength={100} /></div><select name="status" aria-label="Status PCP" defaultValue={filters.status || ''}><option value="">Todos os status</option>{data.statuses.map(option => <option key={option.id} value={option.option_key}>{option.bubble_display}</option>)}</select><select name="client" aria-label="Cliente" defaultValue={filters.client || ''}><option value="">Todos os clientes</option>{data.clients.map(client => <option key={client.id} value={client.id}>{client.nome}</option>)}</select>{hasWebCapability(session, 'em.planning.read') && <select name="cell" aria-label="Célula" defaultValue={filters.cell || ''}><option value="">Todas as células</option>{data.cells.map(cell => <option key={cell.id} value={cell.id}>{cell.nome}</option>)}</select>}<button className="button secondary">Filtrar</button>{Object.values(filters).some(Boolean) && <Link href="/projetos" className="button ghost">Limpar</Link>}</form>
      {data.rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Projeto / equipamento</th><th>Cliente</th><th>Status PCP</th><th>Prazo previsto</th><th>Atualizado</th><th className="table-action">Abrir</th></tr></thead><tbody>{data.rows.map(project => <tr key={project.id}><td><Link className="table-title" href={`/projetos/${project.id}`}>{project.numero ? `OS ${project.numero.trim()}` : 'Recebimento sem OS'}</Link><span className="table-subtitle">{project.descricao_equipamento_exibicao || project.nome || 'Equipamento não descrito'}</span></td><td>{project.cliente_nome || 'Não informado'}</td><td><Status value={project.status_pcp} /></td><td className="table-number"><ProjectDeadline project={project} /></td><td className="table-number">{date(project.updated_at)}</td><td className="table-action"><Link href={`/projetos/${project.id}`} aria-label={`Abrir projeto ${project.numero || 'em recebimento'}`}><Icon name="arrow" size={15} /></Link></td></tr>)}</tbody></table></div> : <Empty title="Nenhum projeto encontrado" detail="Ajuste a busca e os filtros para consultar outros projetos." />}
      <Pagination {...data} base="/projetos" filters={filters} />
    </section></>;
}
