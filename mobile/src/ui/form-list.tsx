import { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useRows } from './state';
import { Badge, Button, Card, Field, Notice, Screen, s } from './components';
import { label, submittedFormRecord } from '../domain/forms';
import { assignedForms } from '../domain/journey';
import { JourneyUnavailable, journeyLabel, projectHref, useJourney } from './journey';
import { ProjectRefreshNotice, projectRows } from './project-cache';

export function FormList({ peritagem = false, projectId, cellId }: { peritagem?: boolean; projectId?: string; cellId?: string }) {
  const { context, error, retry, snapshot, legacy } = useJourney(cellId, projectId, 'forms');
  const forms = useRows('rm_forms', undefined, legacy);
  const records = useRows('rm_registros_formulario', { field: 'projeto_id', value: projectId }, legacy);
  const [search, setSearch] = useState('');
  if (!context.ok) return <JourneyUnavailable context={context} error={error} retry={retry} title="Selecione um projeto" />;
  const matches = (text: string) => text.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const formRows = projectRows(snapshot, 'rm_forms', forms.rows);
  const assigned = assignedForms(context.allocation, formRows).filter(form => !peritagem || form.tipo === 'peritagem');
  const ids = new Set(assigned.map(form => form.id));
  const available = assigned.filter(form => matches(`${form.titulo ?? ''} ${form.descricao ?? ''}`));
  const recordRows = projectRows(snapshot, 'rm_registros_formulario', records.rows);
  const submitted = recordRows.filter(record => record.projeto_id === projectId && record.celula_id === cellId && record.preenchido === true && ids.has(record.form_id) && matches(`${record.descricao ?? ''} ${record.numero_projeto_rm ?? ''} ${record.codigo_text ?? ''} ${formRows.find(form => form.id === record.form_id)?.titulo ?? ''}`))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  return <Screen title={peritagem ? 'Peritagem' : 'Formulários do projeto'} eyebrow={journeyLabel(context)} backHref={projectHref(context)} backLabel="Detalhe do projeto" subtitle="Modelos vinculados a este projeto e célula, com seus registros e revisões.">
    {retry && <ProjectRefreshNotice error={error} cached={!!snapshot} retry={retry} />}
    {!context.canEdit && <Notice error>{context.allocation.motivo_bloqueio || 'Execução bloqueada pelo planejamento. Os registros continuam disponíveis para consulta.'}</Notice>}
    <Field label="Buscar formulário ou registro" value={search} onChangeText={setSearch} />
    {(forms.error || records.error) && <Notice error>{forms.error || records.error}</Notice>}
    <Text style={s.h2}>Formulários vinculados</Text>
    {!available.length && <Notice>{assigned.length ? 'Nenhum formulário corresponde à busca.' : 'Nenhum formulário disponível neste vínculo de projeto e célula. Sincronize para receber as definições do planejamento.'}</Notice>}
    {available.map(form => {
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
    <Text style={s.h2}>Registros enviados</Text>
    {!submitted.length && <Notice>Nenhum registro encontrado para estes formulários no catálogo local.</Notice>}
    {submitted.map(record => <Card key={record.id}>
      <Badge text={label(record.status)} alert={record.status === 'direcionado'} /><Text style={s.h2}>{record.descricao || formRows.find(form => form.id === record.form_id)?.titulo || 'Formulário'}{record.codigo_text ? ` · ${record.codigo_text}` : ''}</Text>
      {record.status === 'direcionado' && <Button title="Corrigir revisão" disabled={!context.canEdit} onPress={() => router.push({ pathname: '/revisao-form', params: { registro: record.id, projeto: context.project.id, celula: context.cell.id, modo: 'corrigir' } })} />}
      <Button secondary title="Visualizar respostas" onPress={() => router.push({ pathname: '/revisao-form', params: { registro: record.id, projeto: context.project.id, celula: context.cell.id, modo: 'visualizar' } })} />
    </Card>)}
  </Screen>;
}
