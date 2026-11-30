import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Text } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AndroidUpdater } from '../modules/android-updater';
import { service } from '../src/core';
import { sameAndroidUpdate, type AndroidUpdate } from '../src/core/android-update';
import { Button, Card, Notice, Screen, s } from '../src/ui/components';
import { useApp } from '../src/ui/state';

const storageOrigin = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const size = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export default function Atualizacoes() {
  const { online } = useApp();
  const installed = service.installedAndroidUpdateBuild;
  const [offer, setOffer] = useState<AndroidUpdate | null>();
  const [staged, setStaged] = useState<AndroidUpdate | null>(null);
  const [installAllowed, setInstallAllowed] = useState(() => AndroidUpdater?.getInstallSourceAllowed() ?? false);
  const [busy, setBusy] = useState<'checking' | 'downloading' | 'installing' | 'settings' | null>(null);
  const [error, setError] = useState('');
  const [installerOpened, setInstallerOpened] = useState(false);
  const current = useRef<AbortController | null>(null);
  const active = useRef(false);

  const run = useCallback(async (kind: NonNullable<typeof busy>, work: (signal: AbortSignal) => Promise<void>) => {
    if (current.current || !active.current) return;
    const controller = new AbortController();
    current.current = controller;
    setBusy(kind);
    setError('');
    try { await work(controller.signal); }
    catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Não foi possível atualizar o EM. Tente novamente.');
    } finally {
      if (current.current === controller) { current.current = null; setBusy(null); }
    }
  }, []);

  const check = useCallback(() => {
    void run('checking', async signal => {
      const result = await service.androidUpdate(signal);
      if (signal.aborted) return;
      setOffer(result.offer);
    });
  }, [run]);

  useFocusEffect(useCallback(() => {
    active.current = true;
    setBusy(null);
    if (online && AndroidUpdater) check();
    return () => { active.current = false; current.current?.abort(); current.current = null; };
  }, [online, check]));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setInstallAllowed(AndroidUpdater?.getInstallSourceAllowed() ?? false);
    });
    return () => { subscription.remove(); };
  }, []);

  const download = () => {
    if (!offer || !AndroidUpdater) return;
    const updater = AndroidUpdater;
    void run('downloading', async signal => {
      setInstallerOpened(false);
      const { download } = await service.androidUpdate(signal, offer);
      if (!download || signal.aborted) return;
      await updater.downloadUpdate(download.downloadUrl, download.sha256, download.bytes, download.build, storageOrigin);
      if (!signal.aborted) setStaged(offer);
    });
  };

  const install = () => {
    if (!offer || !staged || !sameAndroidUpdate(offer, staged) || !AndroidUpdater) return;
    const updater = AndroidUpdater;
    void run('installing', async signal => {
      const result = await service.androidUpdate(signal);
      if (signal.aborted) return;
      if (!sameAndroidUpdate(result.offer, staged)) {
        setOffer(result.offer);
        setStaged(null);
        await updater.discardDownloadedUpdate();
        throw new Error('A versão disponível mudou. Baixe a versão atual para instalar.');
      }
      await service.prepareForAndroidInstall();
      if (signal.aborted || AppState.currentState !== 'active') return;
      await updater.installDownloadedUpdate(staged.sha256, staged.build);
      if (!signal.aborted) setInstallerOpened(true);
    });
  };

  const ready = !!staged && sameAndroidUpdate(offer ?? null, staged);
  const updater = AndroidUpdater;
  return <Screen title="Atualizações" backHref="/celula" backLabel="Minhas células">
    {!installed || !updater ? <Notice>O atualizador está disponível no EM para Android.</Notice> : <Card>
      <Text style={s.muted}>Versão instalada {installed.version} · código {installed.build}</Text>
      {!online && <Notice>Conecte-se à internet para consultar e instalar atualizações.</Notice>}
      {error ? <Notice error>{error}</Notice> : null}
      {offer === null && online && !error && <Text style={s.body}>Nenhuma atualização disponível para este tablet.</Text>}
      {offer && <>
        <Text style={s.h2}>Atualização {offer.version}</Text>
        <Text style={s.muted}>{size.format(offer.bytes / (1024 * 1024))} MB</Text>
        {!ready && <Button title={busy === 'downloading' ? 'Baixando atualização…' : 'Baixar atualização'}
          busy={busy === 'downloading'} disabled={!online || !!busy} onPress={download} />}
        {ready && (installAllowed
          ? <Button title={installerOpened ? 'Abrir instalador novamente' : 'Instalar atualização'}
            busy={busy === 'installing'} disabled={!online || !!busy} onPress={install} />
          : <Button title="Autorizar instalação pelo EM" disabled={!!busy} onPress={() => {
            void run('settings', () => updater.openInstallSourceSettings());
          }} />)}
        {ready && !installAllowed && <Text style={s.muted}>Autorize o EM nas configurações do Android e volte para instalar.</Text>}
        {ready && installerOpened && <Notice>Confirme a atualização na tela do Android.</Notice>}
      </>}
      <Button secondary title="Consultar atualizações" busy={busy === 'checking'} disabled={!online || !!busy} onPress={check} />
    </Card>}
  </Screen>;
}
