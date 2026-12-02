import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Crypto from 'expo-crypto';
import { service, type Row } from '../core';
import { canEditPhoto, type JourneyContext, type PendingPhoto } from '../domain/journey';
import { cellPhotoSubmissions, restorePhotoDraft, updateDraftPhotos, type PhotoDraft, type StoredPhotoDraft } from '../domain/photo-draft';
import { useApp } from './state';
import { Badge, Button, Card, Field, Notice, s } from './components';
import { MediaImage, Photos } from './media';

const freshPhoto = (): PhotoDraft => ({ files: [], title: '', caption: '' });

export function PhotoEditor({ slot, context, queuedPhoto }: { slot?: Row; context: Extract<JourneyContext, { ok: true }>; queuedPhoto?: PendingPhoto }) {
  const app = useApp(); const [data, setData] = useState<PhotoDraft | null>(null); const [saved, setSaved] = useState('');
  const [open, setOpen] = useState(!slot?.foto_url); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [saving, setSaving] = useState(0); const [mediaBusy, setMediaBusy] = useState(false); const [confirmedCount, setConfirmedCount] = useState(0);
  const current = useRef<PhotoDraft | null>(null); const pending = useRef(Promise.resolve()); const saveError = useRef(''); const inFlight = useRef(false);
  const key = `gallery-draft:${app.operator?.operador_id}:${context.allocation.id}:${slot?.id ?? 'new'}`;
  const actorId = app.operator?.operador_id; const activeKey = useRef(key); activeKey.current = key;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const editable = !queuedPhoto && (slot ? canEditPhoto(context, slot) : context.canEdit);
  useEffect(() => { let live = true; setData(null); current.current = null;
    Promise.all([service.getLocal<StoredPhotoDraft>(key), service.getLocal<{ uri: string }>(`photo-slot:${slot?.id ?? context.allocation.id}`)]).then(async ([stored, legacy]) => {
      // Recover an enqueue that succeeded just before the local submitted marker could be saved.
      const draft = stored ? restorePhotoDraft(stored) : freshPhoto();
      const operations = draft.files.length ? await service.operations(draft.files.map(file => file.id)) : [];
      if (!live) return;
      const value = { ...draft, submitted: draft.submitted || (!!draft.files.length && operations.length === draft.files.length) };
      current.current = value;
      setData(value);
      setConfirmedCount(operations.filter(operation => operation.status === 'completed').length);
      setSaved(legacy?.uri ?? '');
      setOpen(!value.submitted && (!slot?.foto_url || !!value.files.length));
    }).catch(e => { if (live) setError(e.message); }); return () => { live = false; };
  }, [key]);
  useEffect(() => {
    let live = true;
    if (data?.submitted && data.files.length) {
      service.operations(data.files.map(file => file.id)).then(operations => {
        if (live) setConfirmedCount(operations.filter(operation => operation.status === 'completed').length);
      }).catch(e => { if (live) setError(e.message); });
    }
    return () => { live = false; };
  }, [data?.files, data?.submitted, app.revision]);
  function persist(next: PhotoDraft) {
    current.current = next; setData(next); setSaving(n => n + 1);
    const write = service.saveLocal(key, next).then(() => { saveError.current = ''; }).catch(e => { saveError.current = e.message; setError(`Não foi possível salvar o rascunho: ${e.message}`); }).finally(() => setSaving(n => Math.max(0, n - 1)));
    pending.current = Promise.all([pending.current, write]).then(() => undefined);
  }
  function update(patch: Partial<PhotoDraft>) { if (current.current && editable && !busy && !current.current.submitted) persist({ ...current.current, ...patch }); }
  async function submit() {
    if (inFlight.current || !editable || !current.current || current.current.submitted || mediaBusy) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      await pending.current; if (saveError.current) throw new Error(saveError.current);
      const draft = current.current;
      const entries = cellPhotoSubmissions(draft, context, slot);
      // Persist these IDs before inserting the photos together into the offline queue.
      await service.saveLocal(key, draft);
      if (!mounted.current || activeKey.current !== key || service.getSnapshot().operator?.operador_id !== actorId) throw new Error('O operador ou projeto mudou. O rascunho foi preservado; volte com o autor para enviar.');
      await service.enqueueCellPhotos(entries);
      if (!mounted.current || activeKey.current !== key || service.getSnapshot().operator?.operador_id !== actorId) return;
      const submitted = { ...draft, submitted: true };
      current.current = submitted;
      setData(submitted);
      if (slot) setSaved(draft.files[0].uri);
      setConfirmedCount(0);
      setOpen(false);
      await service.saveLocal(key, submitted);
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível registrar a foto.'); } finally { inFlight.current = false; setBusy(false); }
  }
  const count = data?.files.length ?? 0;
  const confirmed = count > 0 && confirmedCount === count;
  const preview = queuedPhoto?.uri || (data?.submitted && count === 1 ? (confirmed && slot?.foto_url) || data.files[0].uri : slot?.foto_url || saved);
  const params = { projeto: context.project.id, celula: context.cell.id };
  return <Card><View style={s.row}><Badge text={slot?.categoria_foto === 'obrigat_ria' ? 'Obrigatória' : 'Complementar'} /><Badge text={queuedPhoto ? queuedPhoto.status === 'failed' ? 'Envio requer atenção' : 'Salva para envio' : data?.submitted ? confirmed ? 'Envio confirmado' : 'Salva para envio' : preview ? 'Registrada' : slot ? 'Foto pendente' : 'Nova foto'} alert={!!queuedPhoto || (!!slot && !preview)} /></View>
    <Text style={s.h2}>{slot?.titulo || (data?.submitted && data.title) || 'Adicionar fotos complementares'}</Text>{!!slot?.descricao && <Text style={s.muted}>{slot.descricao}</Text>}
    {!!preview && <MediaImage uri={preview} height={230} />}{!!(queuedPhoto?.caption || slot?.legenda) && <Text style={s.muted}>{queuedPhoto?.caption || slot?.legenda}</Text>}
    {queuedPhoto && <><Notice>{queuedPhoto.operatorId === app.operator?.operador_id ? 'Sua foto está salva e aguarda confirmação do envio.' : 'Uma foto foi salva por outro operador. O envio mantém a autoria original.'} Este item poderá receber outra foto após a confirmação. Seus rascunhos permanecem preservados.</Notice>{!!queuedPhoto.error && <Notice error>{queuedPhoto.error}</Notice>}<Button secondary title="Consultar envio da foto" onPress={() => router.push({ pathname: '/confirmacao', params: { id: queuedPhoto.operationId, tipo: 'Foto', projeto: context.project.id, celula: context.cell.id } })} /></>}
    {!queuedPhoto && data?.submitted && count === 1 && <>
      <Notice>{confirmed ? 'O envio desta foto foi confirmado.' : 'A foto está salva no dispositivo. Acompanhe a confirmação do envio.'}</Notice>
      <Button secondary title="Consultar envio da foto" onPress={() => router.push({ pathname: '/confirmacao', params: { ...params, id: data.files[0].id, tipo: 'Foto' } })} />
    </>}
    {data?.submitted && count > 1 && <>
      <Notice>{confirmed ? `${count} fotos enviadas.` : `${confirmedCount} de ${count} fotos enviadas. As demais estão salvas no dispositivo.`}</Notice>
      <Button secondary title="Consultar fotos na galeria" onPress={() => router.push({ pathname: '/galeria', params })} />
    </>}
    {!data && editable && <Notice>Carregando rascunho da foto…</Notice>}
    {editable && data && (data.submitted || !open) && <Button secondary title={slot ? 'Registrar outra foto neste item' : 'Adicionar mais fotos complementares'} disabled={busy || !!saving} onPress={() => { if (data.submitted) persist(freshPhoto()); setOpen(true); setError(''); }} />}
    {editable && data && open && !data.submitted && <>
      {!slot && <Field label="Título para as fotos *" value={data.title} onChangeText={title => update({ title })} editable={!busy} />}
      <Photos single={!!slot} addLabel={slot ? undefined : 'Adicionar fotos'} values={data.files.map(file => file.uri)}
        onChange={uris => update({ files: updateDraftPhotos(current.current?.files ?? [], uris, Crypto.randomUUID) })}
        disabled={busy} onBusyChange={setMediaBusy} />
      <Field label={slot ? 'Comentário da foto (opcional)' : 'Comentário para as fotos (opcional)'} value={data.caption}
        onChangeText={caption => update({ caption })} multiline editable={!busy} />
      {!!saving && <Text style={s.muted}>Salvando rascunho…</Text>}{mediaBusy && <Notice>Salvando no dispositivo…</Notice>}
      <Button title={count > 1 ? `Salvar ${count} fotos` : 'Salvar foto'} busy={busy} disabled={!count || !!saving || mediaBusy} onPress={() => { void submit(); }} />
    </>}{!!error && <Notice error>{error}</Notice>}
  </Card>;
}
