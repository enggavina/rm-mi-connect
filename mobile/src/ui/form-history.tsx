import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { service } from '../core';
import { PROJECT_PAGE_SIZE, ProjectCacheReadError, type FormHistoryDetail, type FormHistoryPage, type FormHistoryQuery } from '../core/project-cache';
import { answerDisplayKey, formSections, label, recordedQuestions, storedAnswer } from '../domain/forms';
import { Badge, Button, Card, Field, Notice, Screen, s } from './components';
import { projectScopeKey } from './project-cache';
import { RecordedAnswer } from './recorded-answer';
import { useApp, useRouteFocused } from './state';

const statuses = ['', 'aprovado', 'em_an_lise', 'direcionado', 'reprovado'];
const dateFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const formatDate = (value: string) => value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—';

function useFormHistory(cellId: string, projectId: string, query: FormHistoryQuery, enabled = true) {
  const app = useApp();
  const focused = useRouteFocused();
  const revision = service.getProjectServerRevision();
  const scope = JSON.stringify([projectScopeKey(app), cellId, projectId, query]);
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<{ scope: string; data?: FormHistoryPage | FormHistoryDetail; error?: string }>();
  useEffect(() => {
    if (!enabled || !app.online || !focused || !app.operator || !projectId || !cellId) return;
    let live = true;
    const timer = setTimeout(() => {
      void service.projectFormHistory(cellId, projectId, query).then(data => {
        if (live) setOutcome({ scope, data });
      }).catch(error => {
        if (live) setOutcome(previous => ({ scope, error: error instanceof Error ? error.message : 'Consulta indisponível.',
          data: previous?.scope === scope && !(error instanceof ProjectCacheReadError && [401, 403, 404].includes(error.status)) ? previous.data : undefined }));
      });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [enabled, app.online, focused, scope, revision, attempt]);
  const current = app.operator && outcome?.scope === scope ? outcome : undefined;
  return { data: current?.data, error: current?.error, pending: enabled && app.online && !current, online: app.online,
    retry: () => setAttempt(value => value + 1) };
}

export function FormHistoryList({ cellId, projectId, localEntries, cellName }: {
  cellId: string; projectId: string; localEntries: FormHistoryPage['items']; cellName: string;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [responsible, setResponsible] = useState('');
  const [cellFilter, setCellFilter] = useState('');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<'latest' | 'title'>('latest');
  const [filters, setFilters] = useState(false);
  const [cells, setCells] = useState<FormHistoryPage['cells']>([]);
  const validDates = [from, until].every(day => !day || (/^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day)) && (!from || !until || from <= until);
  const result = useFormHistory(cellId, projectId, { page, sort, search: search.trim() || undefined,
    responsible: responsible.trim() || undefined, cellFilter: cellFilter || undefined, from: from || undefined,
    until: until || undefined, status: status || undefined }, validDates);
  const onlineHistory = result.data && 'items' in result.data ? result.data : undefined;
  useEffect(() => { if (onlineHistory) setCells(onlineHistory.cells); }, [onlineHistory]);
  const matches = (value: string, term: string) => value.toLocaleLowerCase('pt-BR').includes(term.trim().toLocaleLowerCase('pt-BR'));
  const offlineItems = !result.online && !onlineHistory ? localEntries.filter(entry => {
    const day = entry.completed_at.slice(0, 10);
    return matches(entry.title, search) && matches(entry.responsible || '', responsible) &&
      (!cellFilter || entry.celula_id === cellFilter) && (!status || entry.status === status) &&
      (!from || day >= from) && (!until || day <= until);
  }).sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title, 'pt-BR') : 0) || b.completed_at.localeCompare(a.completed_at)) : [];
  const history = onlineHistory ?? (!result.online && validDates ? { page, total: offlineItems.length,
    items: offlineItems.slice((page - 1) * PROJECT_PAGE_SIZE, page * PROJECT_PAGE_SIZE) } : undefined);
  const filterCells = result.online || onlineHistory ? cells : [{ id: cellId, nome: cellName }];
  const update = (setter: (value: string) => void) => (value: string) => { setter(value); setPage(1); };

  return <>
    <Field label="Buscar pelo título" value={search} onChangeText={update(setSearch)} maxLength={120} />
    <View style={s.row}>
      <Button secondary title={filters ? 'Recolher filtros' : 'Filtrar'} onPress={() => setFilters(value => !value)} />
      <Button secondary title={sort === 'latest' ? 'Ordem: mais recentes' : 'Ordem: título'} onPress={() => {
        setSort(value => value === 'latest' ? 'title' : 'latest'); setPage(1);
      }} />
    </View>
    {filters && <Card>
      <Field label="Responsável" value={responsible} onChangeText={update(setResponsible)} maxLength={120} />
      <Text style={s.h2}>Célula</Text>
      <View style={s.row}><Button secondary={!!cellFilter} title="Todas" onPress={() => update(setCellFilter)('')} />
        {filterCells.map(cell => <Button key={cell.id} secondary={cell.id !== cellFilter} title={cell.nome} onPress={() => update(setCellFilter)(cell.id)} />)}
      </View>
      <Text style={s.h2}>Status</Text>
      <View style={s.row}>{statuses.map(value => <Button key={value} secondary={value !== status} title={value ? label(value) : 'Todos'}
        onPress={() => update(setStatus)(value)} />)}</View>
      <Field label="De (AAAA-MM-DD)" value={from} onChangeText={update(setFrom)} maxLength={10} />
      <Field label="Até (AAAA-MM-DD)" value={until} onChangeText={update(setUntil)} maxLength={10} />
    </Card>}
    {!validDates && <Notice error>Informe datas válidas e um período em ordem crescente.</Notice>}
    {!result.online && <Notice>Histórico salvo neste dispositivo. Conecte-se à internet para consultar todo o projeto.</Notice>}
    {result.pending && <Notice>Carregando formulários respondidos…</Notice>}
    {result.error && <><Notice error>{result.error}</Notice><Button secondary title="Tentar novamente" onPress={result.retry} /></>}
    {history?.total === 0 && <Notice>{search || cellFilter || responsible || from || until || status ?
      'Nenhum formulário corresponde aos filtros.' : 'Nenhum formulário respondido foi encontrado para este projeto.'}</Notice>}
    {history?.items.map(entry => <Card key={entry.id}>
      <Text style={s.h2}>{entry.title}</Text>
      <View style={s.row}><Badge text={label(entry.status)} />
        {entry.usa_aprovacao === false && <Badge text="Sem aprovação obrigatória" />}
        {entry.version != null && <Badge text={`Versão ${entry.version}`} />}</View>
      <Text style={s.muted}>{entry.cell_name}{entry.responsible ? ` · ${entry.responsible}` : ''}</Text>
      {entry.started_at && <Text style={s.muted}>Início {formatDate(entry.started_at)}</Text>}
      <Text style={s.body}>Conclusão {formatDate(entry.data_conclusao || entry.completed_at)}{entry.codigo_text || entry.codigo ? ` · Registro ${entry.codigo_text || entry.codigo}` : ''}</Text>
      <Button secondary title="Ver respostas" onPress={() => {
        if (result.online) router.push({ pathname: '/formulario-respondido', params: { projeto: projectId, celula: cellId, registro: entry.id } });
        else router.push({ pathname: '/revisao-form', params: { projeto: projectId, celula: entry.celula_id, registro: entry.id, modo: 'visualizar' } });
      }} />
    </Card>)}
    {!!history && history.total > PROJECT_PAGE_SIZE && <View style={s.row}>
      <Button secondary title="Anterior" disabled={page === 1} onPress={() => setPage(value => value - 1)} />
      <Text style={s.muted}>Página {page} de {Math.ceil(history.total / PROJECT_PAGE_SIZE)}</Text>
      <Button secondary title="Próxima" disabled={page * PROJECT_PAGE_SIZE >= history.total} onPress={() => setPage(value => value + 1)} />
    </View>}
  </>;
}

export function FormHistoryRecord({ cellId, projectId, recordId }: { cellId: string; projectId: string; recordId: string }) {
  const result = useFormHistory(cellId, projectId, { recordId });
  const record = result.data && 'entry' in result.data ? result.data : undefined;
  const answers = record?.answers.map(storedAnswer) ?? [];
  const sections = formSections(recordedQuestions(record?.headings ?? [], answers));
  const byQuestion = new Map(answers.map(answer => [answerDisplayKey(answer), answer]));
  return <Screen title={record?.entry.title || 'Formulário respondido'} backHref={{ pathname: '/formularios', params: { projeto: projectId, celula: cellId, aba: 'respondidos' } }}
    backLabel="Formulários respondidos" subtitle="Consulta das respostas registradas">
    {!result.online && <Notice>Conecte-se à internet para abrir os detalhes do registro.</Notice>}
    {result.pending && <Notice>Carregando respostas…</Notice>}
    {result.error && <><Notice error>{result.error}</Notice><Button secondary title="Tentar novamente" onPress={result.retry} /></>}
    {record && <Card><View style={s.row}><Badge text={label(record.entry.status)} />
      {record.entry.version != null && <Badge text={`Versão ${record.entry.version}`} />}</View>
      <Text style={s.body}>{record.entry.cell_name}{record.entry.responsible ? ` · ${record.entry.responsible}` : ''}</Text>
      <Text style={s.muted}>Registro {record.entry.codigo_text || record.entry.codigo || record.entry.id}</Text>
      {record.entry.started_at && <Text style={s.muted}>Início {formatDate(record.entry.started_at)}</Text>}
      <Text style={s.muted}>Conclusão {formatDate(record.entry.data_conclusao || record.entry.completed_at)}</Text>
      {record.entry.data_revisao && <Text style={s.muted}>Revisão {formatDate(record.entry.data_revisao)}</Text>}
      {!!record.entry.parecer && <Text selectable style={s.body}>{record.entry.parecer}</Text>}
      {record.entry.observacao_list?.filter(Boolean).map((value: string, index: number) => <Text key={index} selectable style={s.body}>{value}</Text>)}
    </Card>}
    {record && !answers.length && <Notice>As respostas deste registro histórico não estão disponíveis.</Notice>}
    {sections.map(section => <View key={section.id} style={{ gap: 8 }}>
      {section.subtitle && <Text style={s.h2}>{section.title}</Text>}
      {!!section.description && <Text style={s.muted}>{section.description}</Text>}
      {section.questions.map(question => <RecordedAnswer key={question.id} question={question} answer={byQuestion.get(question.id)} />)}
    </View>)}
  </Screen>;
}
