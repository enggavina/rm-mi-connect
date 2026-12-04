import { displayProjectNumber } from '../src/domain/project-number';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { assignedForms, pendingProjectPhotos, projectPhotos, requiredPhotoProgress } from '../src/domain/journey';
import { galleryPhotos } from '../src/domain/gallery';
import { cellProjectStages } from '../src/domain/project-actions';
import { useRows } from '../src/ui/state';
import { useQueue } from '../src/ui/queue';
import { CellStatusAction } from '../src/ui/cell-status-action';
import { Badge, C, Notice, Screen, s } from '../src/ui/components';
import { JourneyUnavailable, ProjectSummary, journeyLabel, useJourney } from '../src/ui/journey';
import { ProjectOfflineControl, ProjectRefreshNotice, projectRows, useProjectSection } from '../src/ui/project-cache';

export default function Projeto() {
  const { celula, projeto } = useLocalSearchParams<{ celula?: string; projeto?: string }>(); const { width } = useWindowDimensions();
  const { rows: queue, ready: queueReady, error: queueError } = useQueue();
  const { context, error, retry, snapshot, legacy } = useJourney(celula, projeto);
  const cachedForms = useProjectSection(celula, projeto, 'forms', false);
  const cachedGallery = useProjectSection(celula, projeto, 'gallery', false);
  const forms = useRows('rm_forms', undefined, legacy);
  const records = useRows('rm_registros_formulario', { field: 'projeto_id', value: projeto }, legacy);
  const photos = useRows('rm_fotos', { field: 'projeto_id', value: projeto }, legacy);
  const stages = useRows('rm_aprovacoes_etapas', { field: 'projeto_id', value: projeto }, legacy);
  if (!context.ok) return <JourneyUnavailable context={context} error={error} retry={retry} />;
  const formsSnapshot = cachedForms.value ?? snapshot;
  const gallerySnapshot = cachedGallery.value ?? snapshot;
  const formRows = projectRows(formsSnapshot, 'rm_forms', forms.rows);
  const photosKnown = !!gallerySnapshot?.tables.rm_fotos || (legacy && photos.loaded && !photos.error);
  const photoRows = projectRows(gallerySnapshot, 'rm_fotos', photos.rows);
  const assigned = assignedForms(context.allocation, formRows);
  const formCount = formsSnapshot?.tables.rm_forms || (legacy && forms.loaded) ? assigned.length
    : new Set(Array.isArray(context.allocation.forms_ids) ? context.allocation.forms_ids : []).size;
  const gallery = projectPhotos(context, photoRows);
  const revisions = projectRows(formsSnapshot, 'rm_registros_formulario', records.rows).filter(r => r.projeto_id === projeto && r.celula_id === celula && r.status === 'direcionado' && assigned.some(form => form.id === r.form_id)).length;
  const pending = pendingProjectPhotos(context, photoRows, queue); const progress = requiredPhotoProgress(gallery.required, pending.slots);
  const approvals = cellProjectStages(context.allocation, projectRows(snapshot, 'rm_aprovacoes_etapas', stages.rows));
  const params = { celula: context.cell.id, projeto: context.project.id };
  const menus = [
    { title: 'Informações do projeto', icon: 'info' as const, route: '/informacoes-projeto', detail: 'Cliente, equipamento, prazos e planejamento' },
    { title: 'Apontamentos de execução', icon: 'activity' as const, route: '/execucao', detail: 'Início, pausas, retomada e encerramento do seu trabalho' },
    { title: 'Formulários', icon: 'clipboard' as const, route: '/formularios', detail: `${formCount} vinculados${revisions ? ` · ${revisions} revisões solicitadas` : ''}` },
    { title: 'Galeria', icon: 'image' as const, route: '/galeria', detail: photosKnown ? `${galleryPhotos(context, photoRows, queue).length} fotos registradas no projeto` : 'Fotos registradas no projeto' },
    { title: 'Registrar fotos', icon: 'camera' as const, route: '/registro-fotos', detail: 'Fotos obrigatórias ou complementares' },
    { title: 'Aprovações de etapas', icon: 'check-circle' as const, route: '/aprovacao', detail: `${approvals.filter(stage => stage.status === 'aprovado').length} aprovadas · ${approvals.filter(stage => !stage.status || stage.status === 'nulo').length} aguardando` },
    { title: 'Documentos', icon: 'folder' as const, route: '/documentos', detail: 'Anexos, nota fiscal e relatórios do projeto' },
    { title: 'Comentários', icon: 'message-circle' as const, route: '/comentarios', detail: 'Histórico e observações da célula' },
  ];
  return <Screen title={displayProjectNumber(context.project.numero) || 'Projeto em recebimento'} eyebrow={journeyLabel(context)} backHref={{ pathname: '/projetos', params: { celula: context.cell.id } }} backLabel="Projetos da célula" subtitle="Acesse as informações e atividades deste projeto.">
    <ProjectSummary context={context} snapshot={snapshot} legacy={legacy} />
    {context.allocation.status === 'finalizado' && <CellStatusAction allocation={context.allocation} queue={queue} ready={queueReady}
      records={[]} photos={[]} catalogsLoaded={false} />}
    <ProjectOfflineControl cellId={context.cell.id} projectId={context.project.id} automatic />
    {retry && <ProjectRefreshNotice error={error} cached={!!snapshot} retry={retry} />}
    {!!queueError && <Notice error>{queueError}</Notice>}
    {photosKnown && <View style={s.row}><Badge text={`${progress.registered} de ${gallery.required.length} fotos obrigatórias registradas`} /><Badge text={`${progress.confirmed} confirmadas · ${progress.pending} salvas para envio`} alert={!!progress.pending} /></View>}
    {!!progress.attention && <Notice error>Há um envio de foto que requer atenção. Consulte “Registrar fotos”.</Notice>}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>{menus.map(menu => <Pressable key={menu.route} accessibilityRole="button" accessibilityLabel={menu.title} onPress={() => router.push({ pathname: menu.route, params: menu.route === '/execucao' ? { ...params, allocation: context.allocation.id } : params } as Href)} style={({ pressed }) => [s.card, { flexBasis: width >= 700 ? '47%' : '100%', flexGrow: 1, minHeight: 142, opacity: pressed ? .7 : 1 }]}>
      <View style={[s.row, { justifyContent: 'space-between' }]}><Feather name={menu.icon} size={26} color={C.primary} /><Feather name="chevron-right" size={20} color={C.muted} /></View><Text style={s.h2}>{menu.title}</Text><Text style={s.muted}>{menu.detail}</Text>
    </Pressable>)}</View>
  </Screen>;
}
