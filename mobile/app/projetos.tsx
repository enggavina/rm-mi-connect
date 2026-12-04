import { displayProjectNumber } from '../src/domain/project-number';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { service, type OutboxRow, type Row } from '../src/core';
import { PROJECT_PAGE_SIZE, type ProjectCardSummary } from '../src/core/project-cache';
import { projectDeadline } from '../../desktop/src/shared/project-deadline';
import { defaultProjectCellStatuses, encodeProjectCellStatuses, matchesProjectCellStatuses } from '../../desktop/src/shared/project-cell-status-filter';
import { canAccessCell, cellAllocations } from '../src/domain/journey';
import { parseProjectQr, projectQrContextCurrent, projectQrContextKey, readProjectQr, type ProjectQrContext } from '../src/domain/project-qr';
import { cellProjectLogs, cellProjectStages, cellStatusOptions, indexProjectEquipment, projectClientName, projectCoverPhoto, projectEquipmentDescription, projectMatchesSearch, queuedProjectActions } from '../src/domain/project-actions';
import { label } from '../src/domain/forms';
import { pageItems } from '../src/domain/pagination';
import { useApp, useRouteFocused, useRows } from '../src/ui/state';
import { useQueue } from '../src/ui/queue';
import { PageControls } from '../src/ui/pagination';
import { CellFormPendencies } from '../src/ui/cell-form-pendencies';
import { CellStatusAction, CellStatusTrigger } from '../src/ui/cell-status-action';
import { ProjectPhotoPreview, QrScanner } from '../src/ui/media';
import { Badge, Button, C, Card, Field, Notice, Screen, Select, s } from '../src/ui/components';
import { useJourney } from '../src/ui/journey';
import { ProjectOfflineControl, ProjectRefreshNotice, projectRows, projectScopeKey, useProjectPage, useProjectSection } from '../src/ui/project-cache';
import { InViewport, useScrollViewport } from '../src/ui/viewport';

const coverText = { color: C.white };
type StatusFilterProps = { statuses: string[]; setStatuses: (statuses: string[]) => void };

function ProjectStatusFilter({ statuses, setStatuses, options = [...cellStatusOptions] }: StatusFilterProps & {
  options?: { value: string; label: string }[];
}) {
  return <>
    <Select label="Status na célula" multiple value={statuses}
      options={[...options, { value: 'waiting', label: 'Aguardando aprovação da etapa' }]} onChange={setStatuses} />
    <View style={s.row}>
      {!statuses.length && <Badge text="Todos os status" />}
      <Button title="Todos" secondary onPress={() => setStatuses([])} />
      <Button title="Restaurar padrão" secondary onPress={() => setStatuses(defaultProjectCellStatuses)} />
    </View>
  </>;
}

function ProjectListCard({ title, client, name, equipment, uri, visible, comments, children }: {
  title: string; client: string; name?: string | null; equipment?: string | null; uri?: string; visible: boolean;
  comments: () => void; children: React.ReactNode;
}) {
  function content(openPhoto?: () => void) {
    const text = openPhoto ? coverText : undefined;
    return <>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={[s.h2, text, { flex: 1 }]}>{title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={`Comentários · ${title}`} onPress={comments}
          style={{ minHeight: 46, minWidth: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: C.soft }}>
          <Feather name="message-square" size={22} color={C.primary} />
        </Pressable>
      </View>
      <View>
        <Text style={[s.body, text]}>{client}</Text>
        {!!name && <Text style={[s.muted, text]}>{name}</Text>}
        {!!equipment && equipment !== name && <Text style={[s.body, text]}>{equipment}</Text>}
      </View>
      {openPhoto && <Pressable accessibilityRole="button" accessibilityLabel={`Ampliar foto do equipamento · ${title}`} onPress={openPhoto}
        style={{ minHeight: 104, alignItems: 'flex-end', justifyContent: 'flex-end' }}>
        <View style={{ padding: 11, borderRadius: 10, backgroundColor: 'rgba(8, 15, 25, 0.8)' }}>
          <Feather name="maximize-2" size={20} color={C.white} />
        </View>
      </Pressable>}
      {children}
    </>;
  }
  return uri ? <ProjectPhotoPreview uri={uri} label={`Foto do equipamento · ${title}`} visible={visible} renderCover={content} />
    : <Card>{content()}</Card>;
}

function ProjectDeadlineBadges({ project }: { project?: Record<string, unknown> }) {
  if (!project) return null;
  const deadline = projectDeadline(project);
  return <>
    {project.status_pcp === 'atrasado' && <Badge text="Projeto atrasado" alert />}
    {deadline.text !== '—' && <Badge text={`Entrega prevista ${deadline.text}${deadline.overdue ? ' · Prazo vencido' : ''}`} alert={deadline.overdue} />}
  </>;
}

function ProjectCard({ allocation, project, clients, equipmentIndex, records, catalogsLoaded, stages, logs, users, queue, queueReady, visible }: { allocation: Row; project?: Row; clients: Row[]; equipmentIndex: ReadonlyMap<string, Row | null>; records: Row[]; catalogsLoaded: boolean; stages: Row[]; logs: Row[]; users: Row[]; queue: OutboxRow[]; queueReady: boolean; visible: boolean }) {
  const [history, setHistory] = useState(false);
  const photos = useRows('rm_fotos', { field: 'projeto_id', value: allocation.projeto_id }, !service.projectCacheEnabled || visible);
  const cover = projectCoverPhoto(allocation.projeto_id, photos.rows, project?.foto_capa_id); const ownStages = cellProjectStages(allocation, stages); const ownLogs = cellProjectLogs(allocation, logs);
  const number = project?.numero || allocation.numero_projeto; const title = displayProjectNumber(number) || 'Projeto em recebimento';
  const description = project?.id === allocation.projeto_id ? projectEquipmentDescription(project, equipmentIndex) : undefined;
  const params = { celula: allocation.celula_id, projeto: allocation.projeto_id };
  const approved = ownStages.filter(stage => stage.status === 'aprovado').length;
  return <ProjectListCard title={title} client={projectClientName(project, allocation, clients)}
    name={project?.nome || allocation.tipo_equipamento_nome_export || allocation.escopo_abreviado} equipment={description}
    uri={cover?.foto_url} visible={visible} comments={() => router.push({ pathname: '/comentarios', params })}>
    {!!photos.error && <Notice error>{photos.error}</Notice>}
    {service.projectCacheEnabled ? <CachedStatusControl cellId={allocation.celula_id} projectId={allocation.projeto_id} allocationId={allocation.id}
      status={allocation.status} queue={queue} ready={queueReady} />
      : <CellStatusAction allocation={allocation} queue={queue} ready={queueReady} records={records} photos={photos.rows} catalogsLoaded={catalogsLoaded && photos.loaded && !photos.error} />}
    <View style={s.row}><Badge text={`${approved} ${approved === 1 ? 'etapa aprovada' : 'etapas aprovadas'}`} /><Badge text={`${ownLogs.length} ${ownLogs.length === 1 ? 'registro no histórico' : 'registros no histórico'}`} /></View>
    {!!ownLogs.length && <Button secondary title={history ? 'Recolher histórico de aprovações' : 'Consultar histórico de aprovações'} onPress={() => setHistory(!history)} />}
    {history && ownLogs.map(log => <View key={log.id} style={{ gap: 4, borderTopWidth: 1, borderColor: C.line, paddingTop: 10 }}><Text style={[s.body, cover && coverText]}>{label(log.status_aprovacao)} · {users.find(user => user.id === log.aprovador_id)?.nome || 'Aprovador registrado'}</Text><Text style={[s.muted, cover && coverText]}>{new Date(log.data_aprovacao || log.created_at).toLocaleString('pt-BR')}</Text></View>)}
    {allocation.bloqueada === 'sim' && <Badge text="Execução bloqueada" alert />}
    <View style={s.row}><ProjectDeadlineBadges project={project} />
      {allocation.data_limite && <Badge text={`Prazo da célula: ${new Date(allocation.data_limite).toLocaleDateString('pt-BR')}`} alert={Date.parse(allocation.data_limite) < Date.now() && allocation.status !== 'finalizado'} />}
    </View>
    <ProjectOfflineControl cellId={allocation.celula_id} projectId={allocation.projeto_id} compact visible={visible} />
    <Button title="Abrir projeto" onPress={() => router.push({ pathname: '/projeto', params })} />
  </ProjectListCard>;
}

function LegacyProjects({ statuses, setStatuses }: StatusFilterProps) {
  const { celula } = useLocalSearchParams<{ celula?: string }>(); const app = useApp();
  const focused = useRouteFocused(); const active = useRef(false); const currentCell = useRef(celula); currentCell.current = celula;
  useFocusEffect(useCallback(() => { active.current = true; return () => { active.current = false; }; }, []));
  const cells = useRows('rm_celulas'); const projects = useRows('rm_projetos'); const allocations = useRows('rm_celulas_projeto'); const stages = useRows('rm_aprovacoes_etapas');
  const clients = useRows('rm_clientes'); const logs = useRows('rm_logs_aprovacao'); const users = useRows('rm_users'); const queue = useQueue();
  const equipment = useRows('rm_equipamentos');
  const equipmentIndex = useMemo(() => indexProjectEquipment(equipment.loaded && !equipment.error ? equipment.rows : []), [equipment.rows, equipment.loaded, equipment.error]);
  const records = useRows('rm_registros_formulario', { field: 'celula_id', value: celula });
  const [search, setSearch] = useState(''); const [page, setPage] = useState(0);
  const filter = encodeProjectCellStatuses(statuses);
  const [qrError, setQrError] = useState(''); const [qrBusy, setQrBusy] = useState(false); const qrReading = useRef(false);
  const [manualQr, setManualQr] = useState(false); const [qrValue, setQrValue] = useState('');
  const qrContext = (): ProjectQrContext => ({ ...service.getSnapshot(), cellId: currentCell.current, focused: active.current, catalogRevision: service.getCatalogRevision() });
  async function openQr(value: string) {
    if (qrReading.current || !active.current) return;
    qrReading.current = true; setQrBusy(true); setQrError('');
    try {
      const result = await readProjectQr(value, { context: qrContext, list: service.list });
      if (!active.current) return;
      if (!result.ok) { setQrError(result.reason); return; }
      if (!projectQrContextCurrent(result.contextKey, qrContext())) { setQrError('A célula, o operador ou o catálogo mudou. Leia o QR Code novamente.'); return; }
      setQrValue(''); setManualQr(false);
      router.push({ pathname: '/projeto', params: result.params });
    } finally { qrReading.current = false; setQrBusy(false); }
  }
  const scrollRef = useRef<ScrollView>(null);
  const { viewport, scrollEvents } = useScrollViewport();
  const changePage = (next: number) => { setPage(next); requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: 0, animated: false })); };
  const cell = cells.rows.find(row => row.id === celula); const allowed = canAccessCell(app.operator, celula);
  const confirmedCell = app.operator?.workshop_cells_confirmed && app.operator.celulas_vinculadas.find(link => link.celula_id === celula);
  const loading = allowed && !(cells.error || projects.error || allocations.error)
    && (!cells.loaded || !projects.loaded || !allocations.loaded || (app.syncing && !cell));
  const allocated = cellAllocations(app.operator, celula, projects.rows, allocations.rows);
  const visible = allocated.filter(allocation => {
    const project = projects.rows.find(row => row.id === allocation.projeto_id);
    return matchesProjectCellStatuses(filter, allocation.status, statuses.includes('waiting') &&
      cellProjectStages(allocation, stages.rows).some(stage => stage.status == null || stage.status === 'nulo'))
      && projectMatchesSearch(search, project, allocation, clients.rows, equipmentIndex);
  });
  const paged = pageItems(visible, page, 10);
  const error = allocations.error || projects.error || cells.error || clients.error || equipment.error || records.error || logs.error || queue.error;
  return <Screen scrollRef={scrollRef} scrollEvents={scrollEvents} title="Projetos alocados" eyebrow={cell?.nome || (confirmedCell && confirmedCell.nome) || 'Célula'} backHref="/celula" backLabel="Trocar célula" subtitle="Abra um projeto ou consulte as atividades da célula.">
    {loading && (!cell || !allocated.length) ? <Notice>Carregando os projetos desta célula…</Notice> : !allowed || !cell ? <><Notice error>{!allowed ? 'Escolha uma célula vinculada ao operador identificado.' : 'Esta célula ainda não está disponível no catálogo local.'}</Notice><Button title="Escolher célula" onPress={() => router.replace('/celula')} /></> : <>
      {!!celula && <CellFormPendencies cellId={celula} />}
      <Badge text={`${allocated.length} ${allocated.length === 1 ? 'projeto alocado' : 'projetos alocados'}`} />
      <Card><Text style={s.h2}>Abrir pelo QR Code</Text><Text style={s.muted}>Leia a etiqueta EM para abrir um projeto desta célula. Sem conexão, o projeto precisa estar disponível no catálogo deste dispositivo.</Text>
        <QrScanner key={projectQrContextKey({ ...app, cellId: celula, focused, catalogRevision: service.getCatalogRevision() })} disabled={!focused || qrBusy || app.syncing} onRead={value => { void openQr(value); }} />
        <Button secondary disabled={qrBusy} title={manualQr ? 'Cancelar digitação do código' : 'Digitar código do projeto'} onPress={() => { setManualQr(!manualQr); setQrValue(''); setQrError(''); }} />
        {manualQr && <><Field label="Código do projeto (UUID)" value={qrValue} onChangeText={setQrValue} autoCapitalize="none" autoCorrect={false} placeholder="Cole o código exibido na etiqueta EM" editable={!qrBusy} /><Button title="Abrir pelo código" busy={qrBusy} disabled={!qrValue} onPress={() => { void openQr(qrValue); }} /></>}
        {!!qrError && <Notice error>{qrError}</Notice>}
      </Card>
      <Field label="Buscar projeto / OS, cliente ou equipamento" value={search} onChangeText={value => { setSearch(value); setPage(0); }} />
      <ProjectStatusFilter statuses={statuses} setStatuses={values => { setStatuses(values); setPage(0); }} />
      {!!error && <Notice error>{error}</Notice>}
      {!visible.length && <Notice>{filter || search ? 'Nenhum projeto encontrado para os filtros selecionados.' : 'Nenhum projeto liberado para esta célula no catálogo local.'}</Notice>}
      <PageControls page={paged.page} pages={paged.pages} onChange={changePage} />
      {paged.items.map(allocation => <InViewport key={allocation.id} viewport={viewport}>{visible => <ProjectCard visible={visible} allocation={allocation} project={projects.rows.find(project => project.id === allocation.projeto_id)} clients={clients.rows} equipmentIndex={equipmentIndex} records={records.rows} catalogsLoaded={allocations.loaded && records.loaded && !allocations.error && !records.error} stages={stages.rows} logs={logs.rows} users={users.rows} queue={queue.rows} queueReady={queue.ready} />}</InViewport>)}
      <PageControls page={paged.page} pages={paged.pages} onChange={changePage} />
    </>}
  </Screen>;
}

type StatusControlProps = { cellId: string; projectId: string; allocationId: string; status?: string; queue: OutboxRow[]; ready: boolean };

function CachedStatusControl(props: StatusControlProps) {
  const [open, setOpen] = useState(false);
  const pending = queuedProjectActions(props.queue, 'rm_update_cell_status_v1', { field: 'p_celula_projeto_id', id: props.allocationId }).length > 0;
  return open ? <CachedStatusEditor {...props} dismiss={() => setOpen(false)} />
    : <CellStatusTrigger status={props.status} pending={pending} open={() => setOpen(true)} />;
}

function CachedStatusEditor({ cellId, projectId, allocationId, queue, ready, dismiss }: StatusControlProps & { dismiss: () => void }) {
  const { context, error, retry } = useJourney(cellId, projectId);
  const [completing, setCompleting] = useState(false);
  const forms = useProjectSection(cellId, projectId, completing ? 'forms' : undefined);
  const photos = useProjectSection(cellId, projectId, completing ? 'gallery' : undefined);
  const records = useRows('rm_registros_formulario', { field: 'projeto_id', value: projectId }, forms.legacy && completing);
  const legacyPhotos = useRows('rm_fotos', { field: 'projeto_id', value: projectId }, photos.legacy && completing);
  const requestFinalization = useCallback(() => setCompleting(true), []);
  if (!context.ok || context.allocation.id !== allocationId) {
    const loading = !context.ok && context.loading;
    return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={dismiss}><SafeAreaView style={{ flex: 1, backgroundColor: C.bg, padding: 24, gap: 20 }}>
      <Text style={s.h2}>Status da célula</Text>
      {loading ? <ActivityIndicator color={C.primary} accessibilityLabel="Carregando projeto" />
        : <Notice error>{error || 'Esta alocação mudou ou ainda não está disponível neste dispositivo.'}</Notice>}
      {!loading && retry && <Button secondary title="Tentar novamente" onPress={retry} />}
      <Button secondary title="Fechar" onPress={dismiss} />
    </SafeAreaView></Modal>;
  }
  const formsReady = !!forms.value || (forms.legacy && records.loaded && !records.error);
  const photosReady = !!photos.value || (photos.legacy && legacyPhotos.loaded && !legacyPhotos.error);
  const requirementsError = completing && (!formsReady || !photosReady)
    ? forms.error || photos.error || records.error || legacyPhotos.error
      || ((!formsReady && !forms.loading && !forms.legacy) || (!photosReady && !photos.loading && !photos.legacy) ? 'Conecte-se para carregar os requisitos da finalização.' : '')
    : '';
  return <CellStatusAction allocation={context.allocation} queue={queue} ready={ready}
    records={projectRows(forms.value, 'rm_registros_formulario', records.rows)} photos={projectRows(photos.value, 'rm_fotos', legacyPhotos.rows)}
    catalogsLoaded={formsReady && photosReady} dismiss={dismiss} requestFinalization={requestFinalization}
    requirementsError={requirementsError} retryRequirements={() => { forms.retry(); photos.retry(); }} />;
}

function CachedProjectCard({ summary, cellId, visible, queue }: { summary: ProjectCardSummary; cellId: string; visible: boolean; queue: ReturnType<typeof useQueue> }) {
  const [history, setHistory] = useState(false);
  const read = useProjectSection(cellId, summary.project_id, history ? 'project' : undefined);
  const legacyLogs = useRows('rm_logs_aprovacao', { field: 'projeto_id', value: summary.project_id }, history && read.legacy);
  const legacyUsers = useRows('rm_users', undefined, history && read.legacy);
  const allocation = { id: summary.allocation_id, projeto_id: summary.project_id, celula_id: cellId };
  const logs = cellProjectLogs(allocation, projectRows(read.value, 'rm_logs_aprovacao', read.legacy ? legacyLogs.rows : []));
  const users = projectRows(read.value, 'rm_users', read.legacy ? legacyUsers.rows : []);
  const number = summary.number; const title = displayProjectNumber(number) || 'Projeto em recebimento';
  const params = { celula: cellId, projeto: summary.project_id };
  const cover = (summary.cover_photo_url === undefined ? summary.front_photo_url : summary.cover_photo_url) || undefined;
  return <ProjectListCard title={title} client={summary.client || 'Cliente não informado'} name={summary.name}
    equipment={summary.equipment} uri={cover} visible={visible} comments={() => router.push({ pathname: '/comentarios', params })}>
    <CachedStatusControl cellId={cellId} projectId={summary.project_id} allocationId={summary.allocation_id} status={summary.status ?? undefined} queue={queue.rows} ready={queue.ready} />
    <View style={s.row}><Badge text={`${summary.approved_count} ${summary.approved_count === 1 ? 'etapa aprovada' : 'etapas aprovadas'}`} />
      <Badge text={`${summary.approval_log_count} ${summary.approval_log_count === 1 ? 'registro no histórico' : 'registros no histórico'}`} />
      {summary.blocked && <Badge text="Execução bloqueada" alert />}
      <ProjectDeadlineBadges project={summary} />
      {!!summary.deadline && <Badge text={`Prazo da célula: ${new Date(summary.deadline).toLocaleDateString('pt-BR')}`} alert={Date.parse(summary.deadline) < Date.now() && summary.status !== 'finalizado'} />}
    </View>
    {!!summary.approval_log_count && <Button secondary title={history ? 'Recolher histórico de aprovações' : 'Consultar histórico de aprovações'} onPress={() => setHistory(!history)} />}
    {history && <>
      {read.loading && <ActivityIndicator color={C.primary} accessibilityLabel="Carregando histórico" />}
      <ProjectRefreshNotice error={read.error} cached={!!read.value} retry={read.retry} />
      {!read.loading && !read.error && !logs.length && <Notice>{read.value || read.legacy ? 'Nenhum registro encontrado.' : 'Conecte-se para carregar o histórico deste projeto.'}</Notice>}
      {logs.map(log => <View key={log.id} style={{ gap: 4, borderTopWidth: 1, borderColor: C.line, paddingTop: 10 }}>
        <Text style={[s.body, cover && coverText]}>{label(log.status_aprovacao)} · {users.find(user => user.id === log.aprovador_id)?.nome || 'Aprovador registrado'}</Text>
        <Text style={[s.muted, cover && coverText]}>{new Date(log.data_aprovacao || log.created_at).toLocaleString('pt-BR')}</Text>
      </View>)}
    </>}
    <ProjectOfflineControl cellId={cellId} projectId={summary.project_id} compact visible={visible} />
    <Button title="Abrir projeto" onPress={() => router.push({ pathname: '/projeto', params })} />
  </ProjectListCard>;
}

function CachedProjects({ statuses, setStatuses }: StatusFilterProps) {
  const { celula: cellId } = useLocalSearchParams<{ celula?: string }>();
  const app = useApp(), focused = useRouteFocused(), queue = useQueue();
  const allowed = canAccessCell(app.operator, cellId);
  const scope = JSON.stringify([projectScopeKey(app), cellId]);
  const active = useRef(false), currentScope = useRef(scope);
  currentScope.current = scope;
  useFocusEffect(useCallback(() => { active.current = true; return () => { active.current = false; }; }, []));
  const [search, setSearch] = useState(''), [querySearch, setQuerySearch] = useState(''), [page, setPage] = useState(1);
  const filter = encodeProjectCellStatuses(statuses);
  const [statusOptions, setStatusOptions] = useState<{ value: string; label: string }[]>();
  useEffect(() => {
    if (search.trim() === querySearch) return;
    const wait = setTimeout(() => { setQuerySearch(search.trim()); setPage(1); }, 250);
    return () => clearTimeout(wait);
  }, [search, querySearch]);
  const listing = useProjectPage({ cellId: cellId ?? '', page, search: querySearch, status: filter });
  useEffect(() => { if (listing.value?.status_options) setStatusOptions(listing.value.status_options); }, [listing.value?.status_options]);
  const pages = Math.max(1, Math.ceil((listing.value?.total ?? 0) / PROJECT_PAGE_SIZE));
  useEffect(() => { if (listing.value && page > pages) setPage(pages); }, [listing.value, page, pages]);
  const [qrError, setQrError] = useState(''), [qrBusy, setQrBusy] = useState(false), [manualQr, setManualQr] = useState(false), [qrValue, setQrValue] = useState('');
  const scanning = useRef(false);
  async function openQr(value: string) {
    if (scanning.current || !active.current || !cellId || !allowed) return;
    const projectId = parseProjectQr(value);
    if (!projectId) { setQrError('Use o QR Code de projeto gerado no portal EM.'); return; }
    scanning.current = true; setQrBusy(true); setQrError('');
    try {
      const found = await service.resolveProjectQr(cellId, projectId);
      if (!active.current || currentScope.current !== scope) return;
      if (!found) { setQrError(app.online ? 'Este projeto não está disponível para esta célula.' : 'Conecte-se para consultar este projeto pela primeira vez.'); return; }
      setQrValue(''); setManualQr(false);
      router.push({ pathname: '/projeto', params: { celula: cellId, projeto: projectId } });
    } catch {
      if (active.current && currentScope.current === scope) setQrError('Não foi possível consultar este projeto. Confira a conexão e tente novamente.');
    } finally { scanning.current = false; setQrBusy(false); }
  }

  const scrollRef = useRef<ScrollView>(null);
  const { viewport, scrollEvents } = useScrollViewport();
  function changePage(next: number) { setPage(next + 1); requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: 0, animated: false })); }
  const cellName = listing.value?.cell_name ?? app.operator?.celulas_vinculadas.find(link => link.celula_id === cellId)?.nome ?? 'Célula';
  if (app.connectionKnown && !app.online && allowed && !listing.loading && !listing.denied && !listing.value) {
    return <LegacyProjects statuses={statuses} setStatuses={values => { setStatuses(values); setPage(1); }} />;
  }
  return <Screen scrollRef={scrollRef} scrollEvents={scrollEvents} title="Projetos alocados" eyebrow={cellName} backHref="/celula" backLabel="Trocar célula" subtitle="Abra um projeto ou consulte as atividades da célula.">
    {!allowed || !cellId ? <><Notice error>Escolha uma célula vinculada ao operador identificado.</Notice><Button title="Escolher célula" onPress={() => router.replace('/celula')} /></> : <>
      <CellFormPendencies cellId={cellId} />
      {!!listing.value && <Badge text={`${listing.value.total} ${app.online ? listing.value.total === 1 ? 'projeto alocado' : 'projetos alocados' : listing.value.total === 1 ? 'projeto encontrado neste tablet' : 'projetos encontrados neste tablet'}`} />}
      <Card><Text style={s.h2}>Abrir pelo QR Code</Text><Text style={s.muted}>Leia a etiqueta EM para abrir um projeto desta célula. Sem conexão, use um projeto já preparado no tablet.</Text>
        <QrScanner key={scope} disabled={!focused || qrBusy} onRead={value => { void openQr(value); }} />
        <Button secondary disabled={qrBusy} title={manualQr ? 'Cancelar digitação do código' : 'Digitar código do projeto'} onPress={() => { setManualQr(!manualQr); setQrValue(''); setQrError(''); }} />
        {manualQr && <><Field label="Código do projeto (UUID)" value={qrValue} onChangeText={setQrValue} autoCapitalize="none" autoCorrect={false} placeholder="Cole o código exibido na etiqueta EM" editable={!qrBusy} />
          <Button title="Abrir pelo código" busy={qrBusy} disabled={!qrValue} onPress={() => { void openQr(qrValue); }} /></>}
        {!!qrError && <Notice error>{qrError}</Notice>}
      </Card>
      <Field label="Buscar projeto / OS, cliente ou equipamento" value={search} maxLength={120} onChangeText={setSearch} />
      <ProjectStatusFilter options={statusOptions} statuses={statuses} setStatuses={values => { setStatuses(values); setPage(1); }} />
      <ProjectRefreshNotice error={listing.error} cached={!!listing.value} retry={listing.retry} />
      {!!queue.error && <Notice error>{queue.error}</Notice>}
      {listing.loading && <Notice>Carregando os projetos desta célula…</Notice>}
      {listing.value && !listing.value.items.length && page <= pages && <Notice>{querySearch || filter ? 'Nenhum projeto encontrado para os filtros selecionados.' : 'Nenhum projeto liberado para esta célula.'}</Notice>}
      <PageControls page={page - 1} pages={pages} onChange={changePage} />
      {listing.value?.items.map(summary => <InViewport key={summary.allocation_id} viewport={viewport}>{visible => <CachedProjectCard summary={summary} cellId={cellId} visible={visible} queue={queue} />}</InViewport>)}
      <PageControls page={page - 1} pages={pages} onChange={changePage} />
    </>}
  </Screen>;
}

function ProjectsForCell() {
  const [statuses, setStatuses] = useState(defaultProjectCellStatuses);
  return service.projectCacheEnabled ? <CachedProjects statuses={statuses} setStatuses={setStatuses} />
    : <LegacyProjects statuses={statuses} setStatuses={setStatuses} />;
}

export default function Projetos() {
  const { celula } = useLocalSearchParams<{ celula?: string }>();
  const { sessionUserId, operator } = useApp();
  return <ProjectsForCell key={JSON.stringify([sessionUserId, operator?.operador_id, operator?.authenticated_at, celula])} />;
}
