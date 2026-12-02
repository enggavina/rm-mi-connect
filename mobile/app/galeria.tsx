import { useRef, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { galleryPhotos, photoTitle } from '../src/domain/gallery';
import { pageItems } from '../src/domain/pagination';
import { service } from '../src/core';
import { ProjectCacheReadError } from '../src/core/project-cache';
import { useApp, useRows } from '../src/ui/state';
import { useQueue } from '../src/ui/queue';
import { PageControls } from '../src/ui/pagination';
import { Badge, Button, C, Card, Notice, Screen, Select, s } from '../src/ui/components';
import { MediaImage, ProjectPhotoPreview } from '../src/ui/media';
import { JourneyUnavailable, journeyLabel, projectHref, useJourney } from '../src/ui/journey';
import { ProjectRefreshNotice, projectRows } from '../src/ui/project-cache';
import { InViewport, useScrollViewport } from '../src/ui/viewport';

export default function Galeria() {
  const { celula, projeto } = useLocalSearchParams<{ celula?: string; projeto?: string }>();
  const { online } = useApp();
  const { context, error, retry, snapshot, legacy } = useJourney(celula, projeto, 'gallery');
  const photos = useRows('rm_fotos', { field: 'projeto_id', value: projeto }, legacy);
  const cells = useRows('rm_celulas', undefined, legacy); const users = useRows('rm_users', undefined, legacy);
  const { rows: queue, error: queueError } = useQueue();
  const [category, setCategory] = useState(''); const [page, setPage] = useState(0);
  const [currentCellOnly, setCurrentCellOnly] = useState(false);
  const saving = useRef(false);
  const [pendingCover, setPendingCover] = useState('');
  const [coverError, setCoverError] = useState<{ id: string; message: string }>();
  const scrollRef = useRef<ScrollView>(null);
  const { viewport, scrollEvents } = useScrollViewport();
  const changePage = (next: number) => { setPage(next); requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: 0, animated: false })); };
  if (!context.ok) return <JourneyUnavailable context={context} error={error} retry={retry} title="Galeria indisponível" />;
  const visible = galleryPhotos(context, projectRows(snapshot, 'rm_fotos', photos.rows), queue, { category, currentCellOnly });
  const cellRows = projectRows(snapshot, 'rm_celulas', cells.rows); const userRows = projectRows(snapshot, 'rm_users', users.rows);
  const paged = pageItems(visible, page, 12);
  const { id: projectId, foto_capa_id: coverId } = context.project;
  const canChooseCover = service.projectCacheEnabled && context.canEdit && coverId !== undefined;
  async function chooseCover(cellId: string, photoId: string) {
    if (saving.current) return;
    saving.current = true;
    setPendingCover(photoId);
    setCoverError(undefined);
    try { await service.setProjectCover(cellId, projectId, photoId); }
    catch (failure) {
      setCoverError({ id: photoId, message: failure instanceof ProjectCacheReadError ? failure.message : 'Não foi possível confirmar a capa do projeto. Confira a conexão e tente novamente.' });
    } finally {
      saving.current = false;
      setPendingCover('');
    }
  }
  return <Screen scrollRef={scrollRef} scrollEvents={scrollEvents} title="Galeria do projeto" eyebrow={journeyLabel(context)} backHref={projectHref(context)} backLabel="Detalhe do projeto" subtitle="Fotos já registradas no projeto. Abrir uma foto também salva uma cópia para consultar offline.">
    {retry && <ProjectRefreshNotice error={error} cached={!!snapshot} retry={retry} />}
    {(photos.error || queueError) && <Notice error>{photos.error || queueError}</Notice>}
    <Select label="Tipo de foto" value={category} options={[{ value: '', label: 'Todas' }, { value: 'obrigat_ria', label: 'Obrigatórias' }, { value: 'complementar', label: 'Complementares' }]} onChange={([value]) => { setCategory(value || ''); setPage(0); }} />
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <Text style={s.body}>Somente desta célula</Text>
      <Switch accessibilityLabel="Somente desta célula" value={currentCellOnly} trackColor={{ true: C.primary }}
        onValueChange={value => { setCurrentCellOnly(value); setPage(0); }} />
    </View>
    <Badge text={`${visible.length} ${visible.length === 1 ? 'foto registrada' : 'fotos registradas'}`} />
    {canChooseCover && !online && !!visible.length && <Notice>Conecte-se para escolher a foto de capa do projeto.</Notice>}
    {!visible.length && <Notice>Nenhuma foto registrada para esta seleção. Use “Registrar fotos” no projeto para adicionar uma evidência.</Notice>}
    <PageControls page={paged.page} pages={paged.pages} onChange={changePage} />
    {paged.items.map(photo => <InViewport key={photo.id} viewport={viewport}>{visibleCard => <Card>
      <Badge text={photo.tipo_recebimento ? 'Recebimento' : photo.categoria_foto === 'obrigat_ria' ? 'Obrigatória' : 'Complementar'} />
      <Text style={s.h2}>{photoTitle(photo)}</Text><Text style={s.muted}>{photo.celula_nome || cellRows.find(cell => cell.id === photo.celula_id)?.nome || 'Recebimento / projeto'}</Text>
      {service.projectCacheEnabled && !photo.operation_id
        ? <ProjectPhotoPreview uri={photo.foto_url} height={260} visible={visibleCard} label={photoTitle(photo)} />
        : <MediaImage uri={photo.foto_url} height={260} expand label={photoTitle(photo)} />}
      {!!photo.legenda && <Text style={s.body}>{photo.legenda}</Text>}{!!photo.descricao && <Text style={s.muted}>{photo.descricao}</Text>}
      {!!photo.registered_by && <Text style={s.muted}>Registrada por {userRows.find(user => user.id === photo.registered_by)?.nome || 'operador identificado'}</Text>}
      {!photo.operation_id && photo.id === coverId && <Badge text="Capa do projeto" />}
      {!photo.operation_id && photo.id !== coverId && canChooseCover && typeof photo.foto_url === 'string' && photo.foto_url.startsWith('https://') && <Button
        secondary title="Definir como capa" busy={pendingCover === photo.id} disabled={!online || !!pendingCover}
        onPress={() => { void chooseCover(context.cell.id, photo.id); }} />}
      {coverError?.id === photo.id && <Notice error>{coverError.message}</Notice>}
      {photo.operation_id && <><Badge text={photo.upload_status === 'failed' ? 'Envio requer atenção' : 'Salva para envio'} alert /><Button secondary title="Consultar envio" onPress={() => router.push({ pathname: '/confirmacao', params: { id: photo.operation_id, tipo: 'Foto', projeto, celula } })} /></>}
    </Card>}</InViewport>)}
    <PageControls page={paged.page} pages={paged.pages} onChange={changePage} />
  </Screen>;
}
