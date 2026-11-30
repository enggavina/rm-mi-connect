import { getCatalogs } from '@/server/web/data';
import { PageHeading, Empty, Pagination, Status, display } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
import { requireWebUser } from '@/server/web/auth';
import { canManageCatalogs, catalogLabels, editableKind } from '@/components/web/catalog-model';
import { reportCatalogEnabled } from '@/server/reports/catalog';
const kinds: Record<string, string> = { clients: 'Clientes', cells: 'Células', types: 'Tipos de equipamento', users: 'Equipe', forms: 'Modelos de formulário' };
export default async function Cadastros({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams; const filters = Object.fromEntries(['kind', 'q', 'page'].map(key => [key, typeof params[key] === 'string' ? params[key] as string : undefined]));
  const access = await requireWebUser('em.catalogs.read'); const data = await getCatalogs(filters);
  const kind = editableKind(data.kind), managing = !!kind && canManageCatalogs(access);
  return <><PageHeading eyebrow="BASE DA OPERAÇÃO" title="Cadastros" description="Consulte os clientes, a equipe e os modelos que organizam o trabalho da oficina." actions={managing && kind ? <a className="button" href={`/cadastros/novo?kind=${kind}`}><Icon name="plus" size={16} />{catalogLabels[kind].create}</a> : undefined} />
    {(params.resultado === 'salvo' || params.resultado === 'excluido') && <div role="status" className="notice success">{params.resultado === 'salvo' ? 'Cadastro salvo.' : 'Cadastro excluído.'}</div>}
    <nav className="catalog-tabs" aria-label="Categorias de cadastro">{data.kinds.map(kind => <a key={kind} href={`/cadastros?kind=${kind}`} aria-current={data.kind === kind ? 'page' : undefined}>{kinds[kind]}</a>)}</nav>
    <nav className="catalog-tabs" aria-label="Gestão dos cadastros">
      {(!access.sso || access.sso.capabilities.includes('em.engineering.read')) && <><a href="/engenharia/titulos">Títulos de Fotos</a><a href="/engenharia">Gestão de Tipos de Equipamentos</a></>}
      {(!access.sso || access.sso.capabilities.includes('em.form_templates.read')) && <a href="/modelos-formularios">Gestão de Formulários</a>}
      {reportCatalogEnabled() && access.profile.perfil === 'administrador' && access.sso?.capabilities.includes('em.form_templates.manage')
        && <a href="/modelos-relatorio">Modelos de relatório</a>}
    </nav>
    <section className="panel"><div className="panel-header"><h2>{kinds[data.kind]} <span className="inline-count">{data.total}</span></h2><span className="panel-caption">{data.kind === 'users' && access.sso ? 'Vínculos ativos na Central de Acessos' : 'Catálogo compartilhado com o aplicativo'}</span></div>
      <form className="filters" action="/cadastros"><input type="hidden" name="kind" value={data.kind} /><div className="search-field"><Icon name="search" size={16} /><input aria-label="Buscar no cadastro" name="q" defaultValue={filters.q} maxLength={100} placeholder={`Buscar em ${kinds[data.kind].toLocaleLowerCase('pt-BR')}…`} /></div><button className="button secondary">Buscar</button></form>
      {data.rows.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>{data.kind === 'forms' ? 'Modelo' : 'Nome'}</th><th>{data.kind === 'users' ? 'Matrícula / cargo' : 'Código / descrição'}</th><th>{data.kind === 'users' ? 'Perfil' : data.kind === 'forms' ? 'Tipo' : data.kind === 'cells' ? 'Ordem de exibição' : 'Referência'}</th>{['users', 'forms'].includes(data.kind) && <th>Status</th>}{managing && <th>Ações</th>}</tr></thead><tbody>{data.rows.map(row => <tr key={row.id}><td className="table-title">{row.nome || row.titulo}</td><td>{data.kind === 'users' ? <>{row.matricula || '—'}<span className="table-subtitle">{row.cargo || 'Cargo não informado'}</span></> : row.codigo || row.descricao || row.sigla || '—'}</td><td>{data.kind === 'users' ? display(row.perfil) : data.kind === 'forms' ? display(row.tipo) : data.kind === 'cells' ? row.ordem ?? '—' : row.sigla || row.codigo || '—'}</td>{['users', 'forms'].includes(data.kind) && <td><Status value={data.kind === 'forms' ? row.ativo ? 'ativo' : 'inativo' : row.status} /></td>}{managing && <td><div className="heading-actions"><a className="text-link" href={`/cadastros/${data.kind}/${row.id}/editar`} aria-label={`Editar ${row.nome}`}><Icon name="edit" size={15} />Editar</a>{data.kind === 'types' && <a className="text-link" href={`/cadastros/types/${row.id}/editar?acao=excluir#delete-catalog`} aria-label={`Excluir tipo de equipamento ${row.nome}`}><Icon name="trash" size={15} />Excluir</a>}</div></td>}</tr>)}</tbody></table></div> : <Empty title="Nenhum cadastro encontrado" detail="Ajuste a busca para consultar outros itens." icon="settings" />}
      <Pagination {...data} base="/cadastros" filters={{ ...filters, kind: data.kind }} />
    </section></>;
}
