import { useEffect, useMemo, useRef, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { service } from '../src/core';
import { startPerformanceTrace } from '../src/core/performance-trace';
import { allowedCells, cellAllocationCounts, cellSelectionPending } from '../src/domain/journey';
import { useApp, useRows } from '../src/ui/state';
import { Badge, Button, Card, Notice, Screen, s } from '../src/ui/components';
import { AndroidUpdateNotice } from '../src/ui/android-update-notice';

export default function Celula() {
  const { width } = useWindowDimensions();
  const app = useApp();
  const [loadDetails, setLoadDetails] = useState(false);
  const loadLegacyDetails = loadDetails && !service.projectCacheEnabled;
  const confirmedCells = app.operator?.workshop_cells_confirmed === true;
  const cells = useRows('rm_celulas', undefined, !confirmedCells || loadDetails);
  const projects = useRows('rm_projetos', undefined, loadLegacyDetails);
  const allocations = useRows('rm_celulas_projeto', undefined, loadLegacyDetails);
  const available = useMemo(() => allowedCells(app.operator, cells.rows), [app.operator, cells.rows]);
  const pendingCells = cellSelectionPending(app.operator, available, cells.loaded);
  const counts = useMemo(() => loadLegacyDetails && projects.loaded && allocations.loaded
    ? cellAllocationCounts(available, projects.rows, allocations.rows) : null,
    [loadLegacyDetails, available, projects.loaded, projects.rows, allocations.loaded, allocations.rows]);
  const screenTrace = useRef<ReturnType<typeof startPerformanceTrace> | null>(null);
  useEffect(() => {
    const trace = startPerformanceTrace('operator_screen');
    screenTrace.current = trace;
    return () => { trace.finish('skipped'); screenTrace.current = null; };
  }, []);
  useEffect(() => {
    if (!available.length && pendingCells && !cells.error) return;
    const frame = requestAnimationFrame(() => {
      screenTrace.current?.mark(available.length ? 'cell_action_ready' : 'cell_list_resolved');
      screenTrace.current?.finish(pendingCells && !available.length ? 'error' : 'success');
      screenTrace.current = null;
      if (available.length) setLoadDetails(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [available.length, pendingCells, cells.error]);
  const [switching, setSwitching] = useState(false); const [switchError, setSwitchError] = useState('');
  const switchOperator = async () => {
    setSwitching(true); setSwitchError('');
    try { await service.switchOperator(); router.replace('/identify'); }
    catch (error) { setSwitchError(error instanceof Error ? error.message : 'Não foi possível trocar o operador.'); }
    finally { setSwitching(false); }
  };
  return <Screen title="Escolha sua célula" eyebrow="Operação" subtitle="Selecione onde você vai trabalhar para consultar os projetos alocados.">
    <AndroidUpdateNotice />
    <View style={s.row}>{(available.length > 0 || (!pendingCells && !cells.error)) && <Badge text={`${available.length} ${available.length === 1 ? 'célula disponível' : 'células disponíveis'}`} />}<Text style={s.muted}>{app.operator?.nome}</Text></View>
    <Button secondary title="Trocar operador" busy={switching} onPress={() => { void switchOperator(); }} />
    {!!switchError && <Notice error>{switchError}</Notice>}
    {(cells.error || allocations.error || projects.error) && <Notice error>{cells.error || allocations.error || projects.error}</Notice>}
    {pendingCells && !cells.error && <Notice>{app.connectionKnown && !app.online
      ? 'Conecte-se para carregar as células autorizadas que ainda faltam neste dispositivo.'
      : app.error && !app.syncing ? 'As células autorizadas ainda não foram carregadas neste dispositivo.' : 'Carregando as células autorizadas da oficina…'}</Notice>}
    {!pendingCells && !cells.error && !available.length && <Notice>Nenhuma célula está vinculada a este operador. Solicite o vínculo ao supervisor e sincronize novamente.</Notice>}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>{available.map(cell => { const count = counts?.get(cell.id); return <Card key={cell.id} style={{ flexBasis: width >= 1000 ? '31%' : width >= 680 ? '47%' : '100%', flexGrow: 1, minHeight: 186 }}>
      {!!cell.codigo && <Text style={s.muted}>{cell.codigo}</Text>}<Text style={s.h2}>{cell.nome}</Text>{count != null && <Badge text={`${count} ${count === 1 ? 'projeto alocado' : 'projetos alocados'}`} />}
      <Button title={`Entrar em ${cell.nome}`} disabled={switching} onPress={() => router.push({ pathname: '/projetos', params: { celula: cell.id } })} />
    </Card>; })}</View>
  </Screen>;
}
