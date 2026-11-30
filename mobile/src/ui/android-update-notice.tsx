import { useEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { router } from 'expo-router';
import { AndroidUpdater } from '../../modules/android-updater';
import { service } from '../core';
import type { AndroidUpdate } from '../core/android-update';
import { Button, Card, s } from './components';
import { useApp, useRouteFocused } from './state';

export const androidUpdatesEnabled = Boolean(AndroidUpdater && service.installedAndroidUpdateBuild);

export function AndroidUpdateNotice() {
  const { online, sessionUserId, operator } = useApp();
  const focused = useRouteFocused();
  const identity = sessionUserId && operator ? `${sessionUserId}:${operator.operador_id}` : null;
  return androidUpdatesEnabled && identity ? <AvailableUpdate key={identity} visible={online && focused} /> : null;
}

function AvailableUpdate({ visible }: { visible: boolean }) {
  const [offer, setOffer] = useState<AndroidUpdate | null>(null);
  const [dismissedBuild, setDismissedBuild] = useState<number>();
  const checkedAt = useRef(0);
  useEffect(() => {
    if (!visible) return;
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const checkInForeground = () => {
      clearTimeout(timer);
      if (AppState.currentState !== 'active') { controller?.abort(); return; }
      if (Date.now() - checkedAt.current < 15 * 60_000) return;
      timer = setTimeout(() => {
        const request = new AbortController();
        controller = request;
        void service.androidUpdate(request.signal).then(({ offer }) => {
          if (request.signal.aborted) return;
          checkedAt.current = Date.now();
          setOffer(offer);
        }).catch(() => undefined);
      }, 1800);
    };
    checkInForeground();
    const subscription = AppState.addEventListener('change', checkInForeground);
    return () => { clearTimeout(timer); controller?.abort(); subscription.remove(); };
  }, [visible]);
  if (!visible || !offer || offer.build === dismissedBuild) return null;
  return <Card>
    <Text accessibilityLiveRegion="polite" style={s.h2}>Atualização disponível</Text>
    <Text style={s.muted}>Versão {offer.version} do EM.</Text>
    <View style={s.row}>
      <Button title="Ver atualização" onPress={() => router.push('/atualizacoes')} />
      <Button secondary title="Agora não" onPress={() => setDismissedBuild(offer.build)} />
    </View>
  </Card>;
}
