import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useRows } from './state';
import { Badge, Button, Card, Field, Notice, Screen, s } from './components';
import { label, submittedFormRecord } from '../domain/forms';
import { assignedForms } from '../domain/journey';
import { displayProjectNumber, projectNumberSearch } from '../domain/project-number';
import { CellWorkNotice, JourneyUnavailable, journeyLabel, projectHref, useJourney } from './journey';
import { ProjectRefreshNotice, projectRows } from './project-cache';
import { FormHistoryList } from './form-history';
import type { FormHistoryEntry } from '../core/project-cache';

export function FormList({ peritagem = false, projectId, cellId, historyInitially = false }: { peritagem?: boolean; projectId?: string; cellId?: string; historyInitially?: boolean }) {
  const { context, error, retry, snapshot, legacy } = useJourney(cellId, projectId, 'forms');
  const forms = useRows('rm_forms', undefined, legacy);
  const records = useRows('rm_registros_formulario', { field: 'projeto_id', value: projectId }, legacy);
  const [search, setSearch] = useState('');
  const [history, setHistory] = useState(historyInitially);
  if (!context.ok) return <JourneyUnavailable context={context} error={error} retry={retry} title="Selecione um projeto" />;
  const matches = (text: string) => text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const numberQuery = projectNumberSearch(search).toLocaleLowerCase();
  const formRows = projectRows(snapshot, 'rm_forms', forms.rows);
  const assigned = assignedForms(context.allocation, formRows).filter(form => !peritagem || form.tipo === 'peritagem');
  const ids = new Set(assigned.map(form => form.id));
  const available = assigned.filter(form => matches(`${form.titulo ?? ''} ${form.descricao ?? ''}`));
  const recordRows = projectRows(snapshot, 'rm_registros_formulario', records.rows);
  const pending = available.filter(form => peritagem || !submittedFormRecord(recordRows, context.project.id, context.cell.id, form.id));
  const submitted = recordRows.filter(record => record.projeto_id === projectId && record.celula_id === cellId && record.preenchido === true && ids.has(record.form_id)
    && (matches(`${record.descricao ?? ''} ${record.codigo_text ?? ''} ${formRows.find(form => form.id === record.form_id)?.titulo ?? ''}`)
      || displayProjectNumber(record.numero_projeto_rm).toLocaleLowerCase().includes(numberQuery)))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const localEntries: FormHistoryEntry[] = history ? recordRows.filter(record =>
    record.projeto_id === context.project.id && record.celula_id === context.cell.id && record.preenchido === true)
    .map(record => ({ ...record,
      title: record.descricao || formRows.find(form => form.id === record.form_id)?.titulo || 'Formulário',
      cell_name: context.cell.nome, celula_id: context.cell.id, completed_at: record.data_conclusao || record.created_at || '',
      responsible: snapshot?.tables.rm_users?.find(user => user.id === (record.identidade_user_id || record.responsavel_user_id))?.nome || null,
    })) : [];
  return <Screen title={peritagem ? 'Peritagem' : 'Formulários do projeto'} eyebrow={journeyLabel(context)} backHref={projectHref(context)} backLabel="Detalhe do projeto" subtitle="Modelos vinculados a este projeto e célula, com seus registros e revisões.">
    {!peritagem && <View style={s.row}>
      <Button title="Pendentes" secondary={history} onPress={() => setHistory(false)} />
      <Button title="Respondidos" secondary={!history} onPress={() => setHistory(true)} />
    </View>}
    {history && !peritagem ? <FormHistoryList projectId={context.project.id} cellId={context.cell.id} cellName={context.cell.nome} localEntries={localEntries} /> : <>
    {retry && <ProjectRefreshNotice error={error} cached={!!snapshot} retry={retry} />}
    <CellWorkNotice context={context} />
    <Field label="Buscar formulário ou registro" value={search} onChangeText={setSearch} />
    {(forms.error || records.error) && <Notice error>{forms.error || records.error}</Notice>}
    <Text style={s.h2}>Formulários vinculados</Text>
    {!pending.length && <Notice>{assigned.length ? 'Nenhum formulário pendente corresponde à busca.' : 'Nenhum formulário disponível neste vínculo de projeto e célula. Sincronize para receber as definições do planejamento.'}</Notice>}
    {pending.map(form => {
      const record = submittedFormRecord(recordRows, context.project.id, context.cell.id, form.id);
      return <Card key={form.id}><Text style={s.h2}>{form.titulo}</Text>{!!form.descricao && <Text style={s.muted}>{form.descricao}</Text>}
        <View style={s.row}>
          {!!form.tipo && <Badge text={form.tipo === 'peritagem' ? 'Peritagem' : 'Inspeção'} />}
          {record && <Badge text="Respondido" />}
          {!form.ativo && <Badge text="Modelo inativo" alert />}
        </View>
        {record ? <Button title="Visualizar respostas" onPress={() => router.push({ pathname: '/revisao-form',
          params: { registro: record.id, projeto: context.project.id, celula: context.cell.id, modo: 'visualizar' } })} />
          : <Button title="Abrir preenchimento" disabled={!context.canEdit || !form.ativo || (legacy && !records.loaded)}
            onPress={() => router.push({ pathname: '/registro-form', params: { projeto: context.project.id, celula: context.cell.id, form: form.id } })} />}
      </Card>;
    })}
    {(peritagem || submitted.some(record => record.status === 'direcionado')) && <Text style={s.h2}>{peritagem ? 'Registros enviados' : 'Revisões solicitadas'}</Text>}
    {peritagem && !submitted.length && <Notice>Nenhum registro encontrado para estes formulários no catálogo local.</Notice>}
    {submitted.filter(record => peritagem || record.status === 'direcionado').map(record => <Card key={record.id}>
      <Badge text={label(record.status)} alert={record.status === 'direcionado'} /><Text style={s.h2}>{record.descricao || formRows.find(form => form.id === record.form_id)?.titulo || 'Formulário'}{record.codigo_text ? ` · ${record.codigo_text}` : ''}</Text>
      {record.status === 'direcionado' && <Button title="Corrigir revisão" disabled={!context.canEdit} onPress={() => router.push({ pathname: '/revisao-form', params: { registro: record.id, projeto: context.project.id, celula: context.cell.id, modo: 'corrigir' } })} />}
      <Button secondary title="Visualizar respostas" onPress={() => router.push({ pathname: '/revisao-form', params: { registro: record.id, projeto: context.project.id, celula: context.cell.id, modo: 'visualizar' } })} />
    </Card>)}
    </>}
  </Screen>;
}
