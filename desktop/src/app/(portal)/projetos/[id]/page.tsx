import { ProjectPlanningOverview } from '@/components/web/project-planning-overview';
import { allocationMobileLabel } from '@/shared/allocation-availability';
import { getExecutionSnapshot } from '@/server/web/execution-data';
import { ContextBackLink } from '@/components/web/portal-navigation';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getProject, type WebRow } from '@/server/web/data';
import { requireWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { editorChoices } from '@/server/web/choices';
import { PageHeading, ProjectDeadline, Status, Details, Empty, Pagination, date, calendarDate, display } from '@/components/web/ui';
import { Icon } from '@/components/web/icons';
import { ProjectPhotoGallery } from '@/components/web/project-photo-gallery';
import { CellEditor } from '@/components/web/editor';
import { getCellAvailability } from '@/server/web/cell-availability-data';
import { scheduleId } from '@/server/web/project-schedule-policy';
import { availabilityMatchesContext } from '@/components/web/cell-availability-model';
import { AllocationPlanningPanel } from '@/components/web/allocation-planning-panel';
import { ProjectDocumentsPanel, ProjectCommentsPanel } from '@/components/web/project-dossier-panels';
import { readDossierSearchQuery } from '@/components/web/project-dossier-search-model';
import { getProjectComments, getProjectDocuments } from '@/server/web/project-dossier-search-data';
import type { ProjectCommentPage, ProjectDocumentPage } from '@/server/web/project-dossier-search-policy';
import { getProjectEquipment } from '@/server/web/project-equipment-data';
import type { ProjectEquipmentSnapshot } from '@/server/web/project-equipment-policy';
import { ProjectEquipmentPanel } from '@/components/web/project-equipment-panel';
import { projectEquipmentDisplayFromSnapshot } from '@/components/web/project-equipment-display';
import { projectTabs, selectedProjectTab } from '@/components/web/project-tabs';
import { getProjectRoute } from '@/server/web/project-route-data';
import { ProjectRouteWorkspace } from '@/components/web/project-route-workspace';
import { projectRouteMatchesContext } from '@/components/web/project-route-model';
import { getOperationalPhotos } from '@/server/web/operational-photo-data';
import { getOperationalStageRules } from '@/server/web/operational-stage-rule-data';
import { getProjectRouteCell } from '@/server/web/project-route-cell-data';
import { getProjectAudit } from '@/server/web/project-audit-data';
import { ProjectAuditPanel } from '@/components/web/project-audit-panel';
import { ProjectDeleteButton } from '@/components/web/project-delete-button';
import { getProjectEquipmentType } from '@/server/web/project-equipment-type-data';
import { projectEquipmentTypeDisplay } from '@/components/web/project-equipment-type-display';
import { ProjectLiveUpdates } from '@/components/web/project-live-updates';
import { projectLiveTab } from '@/shared/project-live';
import { ProjectReportsPanel } from '@/components/web/reports/project-reports-panel';
import { projectReportsEnabled } from '@/server/reports/project-report-data';
import { canAcceptProjectReport, projectDossiersEnabled, reportJobsEnabled } from '@/server/reports/project-report-jobs';
import s from './project-detail.module.css';

export default async function Projeto({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id: rawId } = await params; const id = rawId.toLowerCase(); const query = await searchParams;
  const selection = query.selection === 'selected' ? 'selected' : 'all';
  const photoOrder = query.photo_order === 'selected' ? 'selected' : 'sequence';
  const session = await requireWebUser('em.projects.read');
  const reportsEnabled = !!session.sso && projectReportsEnabled();
  const tabs = projectTabs.filter(item => hasWebCapability(session, item.capability) && (item.id !== 'relatorios' || reportsEnabled));
  const tab = selectedProjectTab(query, tabs.map(item => item.id));
  const reportRecordId = tab === 'relatorios' ? scheduleId(query.registro) : undefined;
  const liveTab = projectLiveTab(tab);
  const data = await getProject(id, { photoPage: typeof query.page === 'string' ? query.page : undefined, selection, photoOrder, includeDossier: false, includeEquipment: false, liveTab });
  if (!data) notFound();
  const commentQuery = readDossierSearchQuery('comments', query), documentQuery = readDossierSearchQuery('documents', query);
  let commentPage: ProjectCommentPage | null = null, documentPage: ProjectDocumentPage | null = null;
  let commentError = commentQuery.errors.join(' '), documentError = documentQuery.errors.join(' ');
  let equipmentSnapshot: ProjectEquipmentSnapshot | null = null;
  let equipmentType: WebRow | null = null, equipmentTypeError = false;
  if (tab === 'informacoes') {
    try {
      equipmentSnapshot = await getProjectEquipment(id);
      equipmentType = await getProjectEquipmentType(data.project, equipmentSnapshot);
    }
    catch { equipmentTypeError = true; /* Keep the dossier readable without trusting an unchecked equipment binding. */ }
  }
  if (tab === 'comentarios' && !commentError) {
    try { commentPage = await getProjectComments(id, commentQuery.filters); }
    catch { commentError = 'Não foi possível consultar os comentários agora. Confira os filtros ou recarregue a página.'; }
  }
  if (tab === 'documentos' && !documentError) {
    try { documentPage = await getProjectDocuments(id, documentQuery.filters); }
    catch { documentError = 'Não foi possível consultar os documentos agora. Confira os filtros ou recarregue a página.'; }
  }
  const project = data.project; const equipmentDescription = projectEquipmentDisplayFromSnapshot(project, equipmentSnapshot); const cellNames = new Map(data.cells.map(cell => [cell.id, cell.nome])); const userNames = new Map(data.users.map(user => [user.id, user.nome])); const formNames = new Map(data.forms.map(form => [form.id, form.titulo]));
  const manager = ['administrador', 'padr_o'].includes(session.profile.perfil);
  const canPlan = manager && hasWebCapability(session, 'em.planning.manage');
  const canEdit = manager && hasWebCapability(session, 'em.projects.manage');
  const closed = !!project.data_real_de_entrega || ['cancelado', 'finalizando_para_faturar'].includes(project.status_pcp);
  const choices = tab === 'planejamento' && canPlan ? await editorChoices('planning') : null;
  const activeAllocations = data.allocations.filter(allocation => allocation.retirada !== true), retiredAllocations = data.allocations.filter(allocation => allocation.retirada === true);
  const selectedAllocationId = tab === 'planejamento' ? scheduleId(query.allocation) : undefined;
  const selectedAllocation = selectedAllocationId ? data.allocations.find(allocation => allocation.id === selectedAllocationId && allocation.projeto_id === id) : undefined;
  const availability = selectedAllocation ? await getCellAvailability(id, selectedAllocation.id) : null;
  const availabilityCurrent = !!availability && !!selectedAllocation && availabilityMatchesContext(availability, project, selectedAllocation);
  const newCells = data.cells.filter(cell => !data.allocations.some(allocation => allocation.celula_id === cell.id));
  const projectData = data;
  function allocationPanel(allocation: WebRow) {
    const selected = allocation.id === selectedAllocationId;
    const destination = `/projetos/${id}?tab=planejamento&allocation=${allocation.id}#celula-${allocation.id}`;
    return <section className="panel" key={allocation.id} id={`celula-${allocation.id}`} data-project-allocation={allocation.id}>
      <div className="panel-header"><div><h2>{cellNames.get(allocation.celula_id) || 'Célula'}</h2><p>{allocation.forms_ids?.length || 0} formulários vinculados · {allocation.retirada ? 'Retirada do planejamento · consulta histórica' : allocationMobileLabel(allocation)}</p></div><Status value={allocation.status} /></div>
      <div className="panel-content"><Details values={[
        ['Início previsto', date(allocation.data_inicio)], ['Prazo', date(allocation.data_limite)], ['Responsável', userNames.get(allocation.responsavel_id)], ['Horas previstas', allocation.horas_previstas],
        ['Fim realizado', date(allocation.data_fim_real)], ['Motivo do atraso', allocation.motivo_atraso], ['Execução', allocation.bloqueada === 'sim' ? `Bloqueada · ${allocation.motivo_bloqueio || 'Motivo não informado'}` : 'Sem bloqueio'], ['Observação', allocation.observacao],
      ]} />{!!allocation.forms_ids?.length && <p className="form-note" style={{ margin: '22px 0 0' }}>{allocation.forms_ids.map((formId: string) => formNames.get(formId) || 'Modelo indisponível').join(' · ')}</p>}
        {selected ? <><div className="form-actions"><a className="button small secondary" href={`/projetos/${id}?tab=planejamento#celula-${allocation.id}`}>Fechar disponibilidade</a></div>
          <AllocationPlanningPanel key={`${allocation.id}:${availability?.context_version ?? allocation.updated_at}`} projectId={id} allocation={allocation} cells={projectData.cells}
            forms={choices?.forms ?? projectData.forms} users={choices?.users ?? projectData.users} snapshot={availability} canManage={canPlan} canPlan={!!choices}
            destination={destination} current={availabilityCurrent} /></>
          : <div style={{ marginTop: 20 }}><div className="heading-actions">
            {choices && !allocation.retirada && allocation.status !== 'n_a' && <CellEditor projectId={id} allocation={allocation} cells={projectData.cells} forms={choices.forms} users={choices.users} destination={destination} />}
            <a className="button small secondary" href={destination} aria-label={`${canPlan ? 'Gerenciar' : 'Consultar'} disponibilidade de ${cellNames.get(allocation.celula_id) || 'célula'}`}>Disponibilidade da célula</a>
            {!allocation.retirada&&<a className="button small secondary" href={`/projetos/${id}?tab=roteiro&route_allocation=${allocation.id}#configuracao-roteiro`}>Configurar roteiro da célula</a>}
          </div></div>}
      </div>
    </section>;
  }
  const route = tab === 'roteiro' ? await getProjectRoute(id).catch(() => null) : null;
  const routeCurrent = projectRouteMatchesContext(route, project, data.allocations);
  const routeSelection = scheduleId(query.route_allocation);
  const routeAllocation = tab === 'roteiro' && routeCurrent ? activeAllocations.find(allocation => allocation.id === routeSelection) ?? (!routeSelection ? activeAllocations.find(allocation => route?.items[0]?.id === allocation.id) : undefined) : undefined;
  const routeDestination = `/projetos/${id}?tab=roteiro${routeAllocation ? `&route_allocation=${routeAllocation.id}` : ''}`;
  const [routePhotos, routeRules, routeForms, cellAudit, operationalAudit] = await Promise.all([
    routeAllocation && hasWebCapability(session, 'em.photos.read') ? getOperationalPhotos(id, routeAllocation.id).catch(() => null) : null,
    routeAllocation && hasWebCapability(session, 'em.approvals.read') ? getOperationalStageRules(id, routeAllocation.id).catch(() => null) : null,
    routeAllocation && hasWebCapability(session, 'em.forms.read') ? getProjectRouteCell(id, routeAllocation.id).catch(() => null) : null,
    tab === 'planejamento' && hasWebCapability(session, 'em.history.read') ? getProjectAudit(id, 'cells', typeof query.cellAuditPage === 'string' ? query.cellAuditPage : undefined).catch(() => null) : null,
    tab === 'historico' ? getProjectAudit(id, 'operations', typeof query.auditPage === 'string' ? query.auditPage : undefined).catch(() => null) : null,
  ]);
  const execution = tab === 'informacoes' && hasWebCapability(session, 'em.planning.read')
    ? await getExecutionSnapshot({ project_id: id, cell_id: null, session_id: null, include_closed: true }).catch(() => null) : null;
  const activeExecution = new Set(execution?.complete ? execution.sessions.filter(item => item.state === 'running').map(item => item.allocation_id) : []);
  const latest = execution?.complete ? execution.sessions.map(item => item.last_received_at).filter((value): value is string => !!value)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] : undefined;
  const approvalAccess = hasWebCapability(session, 'em.approvals.read');
  const stagesForOverview = [...activeAllocations].sort((a,b) => (a.indice ?? Infinity) - (b.indice ?? Infinity) || a.id.localeCompare(b.id)).map(allocation => {
    const approval = approvalAccess && data.stages.find(stage => stage.ativo && stage.celula_origem_id === allocation.celula_id
      && stage.status_cel_proj === allocation.status && (!stage.status || stage.status === 'nulo')
      && (!stage.celula_projeto_id || stage.celula_projeto_id === allocation.id));
    return { id: allocation.id, name: cellNames.get(allocation.celula_id) || 'Célula', status: allocation.status, blocked: allocation.bloqueada === 'sim',
      running: activeExecution.has(allocation.id), reason: allocation.motivo_bloqueio, owner: userNames.get(allocation.responsavel_id), due: allocation.data_limite, estimate: allocation.horas_previstas,
      approvedAction: approval ? `/aprovacoes/${approval.id}` : undefined,
    };
  });
  const title = project.numero ? `OS ${project.numero.trim()}` : 'Projeto em recebimento';
  return <>{liveTab && data.liveVersion && <ProjectLiveUpdates id={id} tab={liveTab} version={data.liveVersion} selected={liveTab === 'fotos' && selection === 'selected'} />}
    <ContextBackLink href="/projetos"><Icon name="back" size={15} />Todos os projetos</ContextBackLink><PageHeading eyebrow="ACOMPANHAMENTO DO PROJETO" title={title} description={equipmentDescription || project.nome || 'Informações e registros do equipamento em uma mesma jornada.'} actions={<>{hasWebCapability(session, 'em.planning.read') && <Link className="button secondary" href={`/cronograma?view=gantt&scope=project&project=${id}`}><Icon name="calendar" size={15} />Gantt do projeto</Link>}{['administrador', 'padr_o', 'auditor'].includes(session.profile.perfil) && <a className="button secondary" href={`/projetos/${id}/qr`}><Icon name="image" size={15} />Identificação por QR</a>}{canEdit && <Link className="button secondary" href={`/projetos/${id}/editar`}><Icon name="edit" size={15} />Editar projeto</Link>}{session.profile.perfil === 'administrador' && canEdit && <ProjectDeleteButton projectId={id} />}</>} />
    <section className="panel"><div className="panel-content project-summary"><div><h2>{data.client?.nome || project.cliente_nome_exportacao || 'Cliente não informado'}</h2><div className="summary-meta"><span>Chegada: {date(project.chegada_do_equipamento)}</span><span>Entrega prevista: <ProjectDeadline project={project} /></span>{hasWebCapability(session, 'em.planning.read') && <span>{activeAllocations.length} células no planejamento{retiredAllocations.length ? ` · ${retiredAllocations.length} retiradas` : ''}</span>}</div></div><Status value={project.status_pcp} /></div></section>
    <nav className="tabs" aria-label="Áreas do projeto">{tabs.map(item => <a key={item.id} href={`/projetos/${id}?tab=${item.id}`} aria-current={tab === item.id ? 'page' : undefined}>{item.label}</a>)}</nav>
    {tab === 'informacoes' && <>
      {hasWebCapability(session, 'em.planning.read') && <ProjectPlanningOverview project={{
        id, committed: project.data_renegociada || project.data_contratual, forecast: project.data_prevista_final,
        delivered: project.data_real_de_entrega, owner: userNames.get(project.gestor_responsavel_id),
      }} stages={stagesForOverview} latest={latest} executionKnown={!!execution?.complete} closed={closed} />}
      <section className="panel"><div className="panel-header"><h2>Informações do projeto</h2></div><div className="panel-content"><Details values={[
        ['OS / número', project.numero], ['Nome', project.nome], ['Cliente', data.client?.nome || project.cliente_nome_exportacao], ['Descrição do equipamento', equipmentDescription], ['Tipo de equipamento', equipmentTypeError ? 'Não foi possível consultar' : projectEquipmentTypeDisplay(project, equipmentSnapshot, equipmentType)], ['Contato', project.contato], ['Proprietário', project.proprietario], ['Status PCP', display(project.status_pcp)], ['Etapa do projeto', display(project.status)], ['Nota fiscal', project.nota_fiscal], ['Chegada do equipamento', date(project.chegada_do_equipamento, true)], ['Início previsto', date(project.data_prevista_inicio)], ['Entrega prevista', <ProjectDeadline project={project} />], ['Data contratual', date(project.data_contratual)], ['Data renegociada', date(project.data_renegociada)], ['Início da peritagem', calendarDate(project.data_inicio_peritagem)], ['Fim da peritagem', calendarDate(project.data_fim_peritagem)], ['Início do reparo', calendarDate(project.data_inicio_reparo)], ['Fim do reparo', calendarDate(project.data_fim_reparo)], ['Entrega realizada', date(project.data_real_de_entrega)], ['Última atualização', date(project.updated_at, true)], ['Escopo', project.escopo_abreviado], ['Eventualidades', project.eventualidades], ['Motivo de replanejamento', project.replanejamento_motivo],
      ]} />{project.arquivo_nota_fiscal_url && <div style={{ marginTop: 25 }}><a className="button small secondary" href={`/api/web/documents/${id}?source=invoice`} target="_blank" rel="noopener noreferrer"><Icon name="download" size={14} />Abrir nota fiscal</a></div>}</div></section>
      <ProjectEquipmentPanel snapshot={equipmentSnapshot} project={{ id: project.id, updated_at: project.updated_at, equipamento_id: project.equipamento_id,
        tipo_equipamento_id: project.tipo_equipamento_id, status_pcp: project.status_pcp, data_real_de_entrega: project.data_real_de_entrega }} canManage={canEdit} />
    </>}
    {tab === 'roteiro' && <section className="panel" data-project-route><div className="panel-header"><div><h2>Roteiro deste projeto</h2><p>As células e suas configurações pertencem a este projeto. Alterações no modelo do tipo de equipamento não substituem este roteiro.</p></div></div><div className="panel-content">
      {route?.initialized_from_type === false && <p className="notice">Projeto legado: o planejamento existente foi preservado. Nenhum roteiro modelo foi aplicado automaticamente.</p>}
      {!route || !routeCurrent ? <p className="notice" role="status">O roteiro mudou durante a consulta ou não está disponível. Recarregue a página para conferir a sequência completa.</p> : <ProjectRouteWorkspace key={`${route.project.id}:${route.route_version}:${routeAllocation?.id??''}`} route={route} canManage={canPlan} destination={routeDestination}
        allocationId={routeAllocation?.id} allocationName={cellNames.get(routeAllocation?.celula_id)} photos={routePhotos} forms={routeForms} rules={routeRules}
        canReadPhotos={hasWebCapability(session,'em.photos.read')} canReadForms={hasWebCapability(session,'em.forms.read')} canReadApprovals={hasWebCapability(session,'em.approvals.read')} initialTab={typeof query.route_tab==='string'?query.route_tab:undefined}
        itemDetails={Object.fromEntries(route.items.map(item => { const allocation = data.allocations.find(row => row.id === item.id); return [item.id, <><span>{hasWebCapability(session, 'em.forms.read') ? `${allocation?.forms_ids?.length || 0} formulários vinculados` : 'Configuração da célula'} · Início: {date(allocation?.data_inicio)} · Prazo: {date(allocation?.data_limite)}</span><a className="text-link" href={`/projetos/${id}?tab=roteiro&route_allocation=${item.id}#configuracao-roteiro`}>{canPlan?'Configurar célula':'Consultar configuração'}</a></>]; }))} />}
      {query.route_allocation && !routeAllocation && <p className="notice" role="status">A célula solicitada não está disponível neste roteiro. Escolha uma célula da sequência.</p>}
    </div></section>}
    {tab === 'planejamento' && <>
      {query.allocation && !selectedAllocation && <p className="notice" role="status">A célula solicitada não pertence a este projeto ou não está disponível. Escolha uma alocação abaixo.</p>}
      {activeAllocations.map(allocationPanel)}
      {!activeAllocations.length && <section className="panel"><Empty title="Nenhuma célula ativa no planejamento" detail="Aloque uma nova célula ou consulte as retiradas preservadas. Formulários, fotos e regras existentes não serão copiados novamente ao restaurar." icon="board" /></section>}
      {retiredAllocations.length > 0 && <details data-restore-open="retired-allocations" open={selectedAllocation?.retirada === true}><summary className="back-link">Células retiradas ({retiredAllocations.length})</summary>{retiredAllocations.map(allocationPanel)}</details>}
      {choices && newCells.length > 0 && <div className={s.allocationActions}><CellEditor projectId={id} cells={newCells} forms={choices.forms} users={choices.users} destination={`/projetos/${id}?tab=planejamento`} /></div>}
      {hasWebCapability(session, 'em.history.read') && <ProjectAuditPanel projectId={id} kind="cells" data={cellAudit} names={{ cells: data.cells, users: data.users, forms: data.forms }} />}
    </>}
    {tab === 'formularios' && <section className="panel"><div className="panel-header"><h2>Registros do projeto <span className="inline-count">{data.records.length}</span></h2></div>{data.records.length ? <div className="table-scroll"><table className="data-table"><thead><tr><th>Formulário</th><th>Célula</th><th>Operador</th><th>Status</th><th>Enviado em</th><th className="table-action">Abrir</th></tr></thead><tbody>{data.records.map(record => <tr key={record.id}><td><Link className="table-title" href={`/formularios/${record.id}`}>{formNames.get(record.form_id) || 'Formulário'}</Link><span className="table-subtitle">Registro {record.codigo_text || record.codigo || 'sem código'}</span></td><td>{cellNames.get(record.celula_id) || 'Projeto'}</td><td>{userNames.get(record.identidade_user_id) || userNames.get(record.created_by_user_id) || 'Não informado'}</td><td><Status value={record.status} /></td><td>{date(record.created_at)}</td><td className="table-action"><Link href={`/formularios/${record.id}`} aria-label="Consultar respostas"><Icon name="arrow" size={15} /></Link></td></tr>)}</tbody></table></div> : <Empty title="Nenhum formulário enviado" detail="Os registros enviados pelos operadores aparecerão aqui após a sincronização." icon="clipboard" />}</section>}
    {tab === 'fotos' && <>
      <div className="section-divider"><h2>Fotos registradas <span className="inline-count">{data.photoTotal}</span></h2><span className="panel-caption">Toque em uma foto para ampliar</span></div>
      <form className="filters" action={`/projetos/${id}`}><input type="hidden" name="tab" value="fotos" />
        <select name="selection" aria-label="Seleção para relatório" defaultValue={selection}><option value="all">Todas as fotos</option><option value="selected">Selecionadas para relatório</option></select>
        <select name="photo_order" aria-label="Ordenação das fotos" defaultValue={photoOrder}><option value="sequence">Número da foto</option><option value="selected">Selecionadas primeiro</option></select>
        <button type="submit" className="button secondary">Aplicar</button>
      </form>
      {data.photos.length ? <ProjectPhotoGallery projectId={id} canSelect={canEdit && hasWebCapability(session, 'em.photos.read')}
        destination={`/projetos/${id}?tab=fotos&selection=${selection}&photo_order=${photoOrder}&page=${data.photoPage}`}
        photos={data.photos.map(photo => ({ id: photo.id, titulo: photo.titulo, foto_url: photo.foto_url, categoria_foto: photo.categoria_foto,
          cellName: cellNames.get(photo.celula_id) || 'Projeto / recebimento', legenda: photo.legenda, selecao_relatorio: photo.selecao_relatorio, updated_at: photo.updated_at }))} />
        : <section className="panel"><Empty title={selection === 'selected' ? 'Nenhuma foto selecionada' : 'Nenhuma foto registrada'} detail={selection === 'selected' ? 'Exiba todas as fotos para selecionar as que devem compor o relatório.' : 'As fotos capturadas pela equipe aparecerão aqui após a sincronização.'} icon="image" /></section>}
      <Pagination page={data.photoPage} pageSize={data.photoPageSize} total={data.photoTotal} base={`/projetos/${id}`} filters={{ tab: 'fotos', selection, photo_order: photoOrder }} />
    </>}
    {tab === 'documentos' && <ProjectDocumentsPanel projectId={id} projectVersion={project.updated_at} data={documentPage} filters={documentQuery.filters} error={documentError || undefined} canAdd={canEdit} closed={closed} />}
    {tab === 'relatorios' && (query.registro !== undefined && !reportRecordId
      ? <p className="notice error" role="alert">Registro de formulário inválido. <Link href={`/projetos/${id}?tab=relatorios`}>Ver todos os modelos da OS</Link></p>
      : <ProjectReportsPanel key={reportRecordId ?? id} projectId={id} recordId={reportRecordId}
        canManage={session.profile.perfil === 'administrador' && hasWebCapability(session, 'em.form_templates.manage')}
        showHistory={reportJobsEnabled()} canIssue={canEdit} showDossier={projectDossiersEnabled()}
        canAccept={canAcceptProjectReport(session)} />)}
    {tab === 'historico' && <ProjectAuditPanel projectId={id} kind="operations" data={operationalAudit} names={{ cells: data.cells, users: data.users, forms: data.forms }} />}
    {tab === 'comentarios' && <ProjectCommentsPanel projectId={id} projectVersion={project.updated_at} data={commentPage} filters={commentQuery.filters} error={commentError || undefined} cells={data.cells} allocations={data.allocations} canAdd={canEdit && hasWebCapability(session, 'em.planning.read')} closed={closed} />}
  </>;
}
