import { displayProjectNumber } from '@/shared/project-number';
import { ContextBackLink } from '@/components/web/portal-navigation';
import { listReceiving, type ReceivingReason } from '@/server/web/pcp-data';
import { requireWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { PcpNavigation } from '@/components/web/pcp-navigation';
import { PageHeading, Stat, Empty, Pagination, Status, date } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
import { ReceivingRefresh } from '@/components/web/receiving-refresh';
import s from '@/components/web/pcp.module.css';

const reasonLabels = { without_number: 'Sem OS', without_type: 'Sem tipo de equipamento', without_allocation: 'Sem célula alocada', awaiting_arrival: 'Aguardando chegada', legacy_type_locked: 'Tipo legado exige revisão' } as const;
export default async function Recebimentos({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const q = typeof query.q === 'string' ? query.q : undefined, page = typeof query.page === 'string' ? query.page : undefined;
  const reason = typeof query.reason === 'string' && Object.hasOwn(reasonLabels, query.reason) ? query.reason as ReceivingReason : 'all';
  const [session, data] = await Promise.all([requireWebUser('em.projects.read'), listReceiving({ q, page, reason })]);
  const canPlanning = hasWebCapability(session, 'em.planning.read');
  const canEdit = hasWebCapability(session, 'em.projects.manage') && ['administrador', 'padr_o'].includes(session.profile.perfil);
  return <><ContextBackLink href="/projetos"><Icon name="back" size={15} />Todos os projetos</ContextBackLink>
    <PageHeading eyebrow="PCP · ENTRADA E IDENTIFICAÇÃO" title="Recebimentos" description="Organize as pendências de identificação e alocação dos projetos ativos. Abra o projeto para conferir o equipamento, atribuir a OS e planejar suas células." />
    <PcpNavigation active="receiving" canPlanning={canPlanning} />
    <ReceivingRefresh />
    <div className="stats-grid"><Stat label="Sem número de OS" value={data.summary.without_number} icon="folder" /><Stat label="Sem tipo de equipamento" value={data.summary.without_type} icon="settings" /><Stat label="Sem célula alocada" value={data.summary.without_allocation} icon="board" /><Stat label="Aguardando chegada" value={data.summary.awaiting_arrival} icon="clock" /></div>
    <p className={s.note} style={{ marginBottom: 20 }}>Os indicadores consideram todos os projetos ativos com pendências, independentemente dos filtros abaixo. Os motivos podem se sobrepor.</p>
    <div className="notice">Os recebimentos sem OS podem ser classificados antes de iniciar o roteiro. Quando já há células alocadas, roteiro ou trabalho operacional, o tipo permanece protegido para preservar os modelos e registros existentes.</div>
    <section className="panel"><div className="panel-header"><h2>Projetos com pendências <span className="inline-count">{data.total}</span></h2><span className="panel-caption">Um projeto pode ter mais de uma pendência</span></div>
      <form className="filters" action="/recebimentos"><div className="search-field"><Icon name="search" size={16} /><input name="q" aria-label="Buscar OS, cliente, equipamento ou nota fiscal" placeholder="Buscar OS, cliente, equipamento ou NF…" defaultValue={q} maxLength={100} /></div><select name="reason" aria-label="Pendência de recebimento" defaultValue={reason}><option value="all">Todas as pendências</option>{Object.entries(reasonLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="button secondary" type="submit">Filtrar</button>{(q || reason !== 'all') && <a className="button ghost" href="/recebimentos">Limpar</a>}</form>
      {data.items.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Projeto / equipamento</th><th>Cliente / tipo</th><th>Chegada / nota fiscal</th><th>Pendências</th><th>Células</th><th className="table-action">Consultar</th></tr></thead><tbody>{data.items.map(item => <tr key={item.id}><td><a className="table-title" href={`/projetos/${item.id}`}>{displayProjectNumber(item.numero) || 'Recebimento sem OS'}</a><span className="table-subtitle">{item.descricao_equipamento || item.nome || 'Equipamento não descrito'}</span><Status value={item.status_pcp} /></td><td><span className="table-title">{item.cliente_nome || item.cliente_nome_exportacao || 'Cliente não informado'}</span><span className="table-subtitle">{item.tipo_equipamento_nome || 'Tipo não informado'}</span></td><td><span className="table-title">{item.chegada_do_equipamento ? date(item.chegada_do_equipamento, true) : 'Aguardando chegada'}</span><span className="table-subtitle">NF {item.nota_fiscal || 'não informada'}</span></td><td><div className={s.missing}>{item.reasons.map(value => <span className={`${s.pill} ${value === 'awaiting_arrival' ? s.neutralPill : ''}`} key={value}>{reasonLabels[value as keyof typeof reasonLabels] || value}</span>)}</div></td><td>{item.allocation_count}<span className="table-subtitle">{item.allocation_count === 1 ? 'alocação' : 'alocações'}</span></td><td className="table-action"><div className={s.actions}>{canEdit && <a href={`/projetos/${item.id}/editar`} aria-label={`Editar identificação de ${displayProjectNumber(item.numero) || 'recebimento sem OS'}`} title={item.reasons.includes('legacy_type_locked') ? 'Editar dados; tipo de equipamento permanece protegido' : 'Editar identificação'}><Icon name="edit" size={15} /></a>}{canPlanning && <a href={`/projetos/${item.id}?tab=planejamento`} aria-label={`Planejar células de ${displayProjectNumber(item.numero) || 'recebimento sem OS'}`}><Icon name="board" size={15} /></a>}<a href={`/projetos/${item.id}`} aria-label={`Consultar ${displayProjectNumber(item.numero) || 'recebimento sem OS'}`}><Icon name="arrow" size={15} /></a></div></td></tr>)}</tbody></table></div> : <Empty title="Nenhuma pendência encontrada" detail="Os projetos ativos sem OS, tipo de equipamento ou célula alocada aparecerão aqui. Ajuste os filtros para consultar outras pendências." icon="folder" />}
      <Pagination page={data.page} pageSize={data.page_size} total={data.total} base="/recebimentos" filters={{ q, reason }} />
    </section>
  </>;
}
