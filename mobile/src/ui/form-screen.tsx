import { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { service, type Answer, type Draft } from '../core';
import { FORM_DRAFT_CONFLICT_LABEL, type FormDraftDefinition } from '../core/form-draft-store';
import { inspectionIssues } from '../core/inspection-pending';
import type { RemoteFormDraft } from '../core/form-draft-network';
import { answerHasValue, canCorrectAnswer, displayedRecordAnswers, emptyAnswer, firstInvalidSection, formSections, hasQuestionId, naAnswer, recordedQuestions, sectionForQuestion, storedAnswer, submittedFormRecord, validateAnswer, type FormSection } from '../domain/forms';
import { canOpenForm, canReviseRecord } from '../domain/journey';
import { useApp, useRows } from './state';
import { Badge, Button, Card, Notice, Screen, s } from './components';
import { Question } from './question';
import { CollapseSection, FormSections } from './form-sections';
import { RecordedAnswer } from './recorded-answer';
import { CellWorkNotice, JourneyUnavailable, journeyLabel, useJourney } from './journey';
import { ProjectRefreshNotice, projectRows } from './project-cache';

export function FormScreen({ projectId, cellId, formId, recordId, mode = 'revision', focusQuestionId }: {
  projectId?: string; cellId?: string; formId?: string; recordId?: string; mode?: 'view' | 'revision'; focusQuestionId?: string;
}) {
  const app = useApp();
  const lookup = useRows('rm_registros_formulario', undefined, !!recordId && (!projectId || !cellId));
  const originalLink = lookup.rows.find(row => row.id === recordId);
  const pId = projectId || originalLink?.projeto_id; const cId = cellId || originalLink?.celula_id;
  const { context, error: journeyError, retry, snapshot, legacy } = useJourney(cId, pId, 'forms');
  const forms = useRows('rm_forms', undefined, legacy); const items = useRows('rm_itens_questoes', undefined, legacy);
  const users = useRows('rm_users'); const clients = useRows('rm_clientes');
  const records = useRows('rm_registros_formulario', { field: 'projeto_id', value: pId }, legacy);
  const remoteAnswers = useRows('rm_respostas', { field: 'registro_formulario_id', value: recordId }, legacy);
  const recordRows = projectRows(snapshot, 'rm_registros_formulario', records.rows);
  const record = recordRows.find(row => row.id === recordId);
  const submitted = recordId ? undefined : submittedFormRecord(recordRows, pId, cId, formId);
  const fId = formId || record?.form_id;
  const questions = useRows('rm_questoes', { field: 'form_id', value: fId }, legacy);
  const form = projectRows(snapshot, 'rm_forms', forms.rows).find(row => row.id === fId);
  const templates = projectRows(snapshot, 'rm_questoes', questions.rows).filter(question => question.form_id === fId).sort((a, b) => a.indice - b.indice);
  const originals = projectRows(snapshot, 'rm_respostas', remoteAnswers.rows).filter(answer => answer.registro_formulario_id === recordId).map(storedAnswer);
  const itemRows = projectRows(snapshot, 'rm_itens_questoes', items.rows);
  const userRows = [...new Map([...users.rows, ...(snapshot?.tables.rm_users ?? [])].map(row => [row.id, row])).values()];
  const clientRows = [...new Map([...clients.rows, ...(snapshot?.tables.rm_clientes ?? [])].map(row => [row.id, row])).values()];
  const mayOpen = canOpenForm(context, fId) && !!form && (recordId
    ? !!record && record.projeto_id === pId && record.celula_id === cId && record.form_id === fId
    : form.ativo === true && !submitted);
  const mayCorrectRecord = context.ok && context.canEdit && canReviseRecord(context, record);
  const correctionMode = !!recordId && mode !== 'view' && mayCorrectRecord;
  const mayEdit = mayOpen && context.ok && context.canEdit && (!recordId || correctionMode);
  const loadDraft = mayOpen && (!recordId || correctionMode);
  const sourceAvailable = !recordId || originals.length > 0;
  const draftSourceAvailable = !recordId || originals.some(hasQuestionId);
  const contextKey = `${app.operator?.operador_id}:${pId}:${cId}:${fId}:${recordId || 'new'}`;
  const [loadedContext, setLoadedContext] = useState(''); const [draftId, setDraftId] = useState(''); const [submissionId, setSubmissionId] = useState('');
  const [draftChecked, setDraftChecked] = useState(false); const [entered, setEntered] = useState(false);
  const [definition, setDefinition] = useState<FormDraftDefinition>(); const [savedAt, setSavedAt] = useState('');
  const [saveNotice, setSaveNotice] = useState('');
  const [syncLabel, setSyncLabel] = useState('');
  const [alternate, setAlternate] = useState<{ answers: Answer[]; remote?: RemoteFormDraft }>();
  const [hasPreserved, setHasPreserved] = useState(false);
  const [answers, setAnswers] = useState<Record<string, Answer>>({}); const [status, setStatus] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [saving, setSaving] = useState(0); const [mediaBusy, setMediaBusy] = useState(0);
  const [validation, setValidation] = useState<Record<string, string>>({}); const [expandedId, setExpandedId] = useState<string | null>(null);
  const pending = useRef(Promise.resolve()); const saveErrors = useRef<Record<string, string>>({}); const answersRef = useRef<Record<string, Answer>>({}); const submitting = useRef(false);
  const scrollRef = useRef<ScrollView>(null); const listTop = useRef(0); const sectionPositions = useRef<Record<string, number>>({});
  const draftLoaded = !!draftId && loadedContext === contextKey;
  const shownAnswers = recordId ? displayedRecordAnswers(originals, correctionMode && draftLoaded ? answers : undefined) : answers;
  const qs = recordId ? recordedQuestions(templates, Object.values(shownAnswers)) : definition?.questions ?? templates;
  const sections = formSections(qs); const expanded = sections.find(section => section.id === expandedId && section.subtitle);
  const locked = status !== 'in_progress' || !draftLoaded || busy || !mayEdit || (!recordId && !entered);
  const editableQuestions = qs.filter(question => question.tipo !== 'subt_tulo');
  const filled = editableQuestions.filter(question => answerHasValue(question, shownAnswers[question.id])).length;

  function showDraft(draft: Draft | null) {
    const saved = Object.fromEntries((draft?.answers ?? []).map(answer => [answer.questao_id, answer]));
    answersRef.current = saved; setAnswers(saved); saveErrors.current = {}; setValidation({});
    setDraftId(draft?.draft_id ?? ''); setSubmissionId(draft?.client_submission_id ?? ''); setStatus(draft?.status ?? '');
    setDefinition(draft?.state?.definition); setSavedAt(draft?.state?.updated_at ?? draft?.started_at ?? '');
    setSyncLabel('');
    setLoadedContext(contextKey); setDraftChecked(true);
  }

  useEffect(() => {
    let live = true; setDraftId(''); setLoadedContext(''); setSubmissionId(''); setStatus(''); setError('');
    setDraftChecked(false); setEntered(false); setDefinition(undefined); setSavedAt(''); setSaveNotice(''); setSyncLabel(''); setAlternate(undefined); setHasPreserved(false);
    if (pId && cId && fId && loadDraft && draftSourceAvailable) {
      const params = { projeto_id: pId, celula_id: cId, form_id: fId, registro_formulario_id: recordId };
      (recordId ? service.getDraft(params) : service.findDraft(params)).then(draft => {
        if (live) showDraft(draft);
      }).catch(e => { if (live) setError(e.message); });
      if (!recordId) void service.preservedInspection(params).then(copy => { if (live) setHasPreserved(!!copy); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [pId, cId, fId, recordId, contextKey, loadDraft, draftSourceAvailable]);
  useEffect(() => { setExpandedId(null); sectionPositions.current = {}; }, [contextKey, mode]);
  useEffect(() => {
    let live = true;
    if (submissionId && status === 'ready_to_sync') service.operation(submissionId).then(operation => { if (live && operation?.status === 'completed') setStatus('synced'); }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [submissionId, status, app.revision]);
  useEffect(() => {
    let live = true;
    if (!recordId && draftLoaded && status === 'in_progress') service.inspectionSyncLabel(draftId)
      .then(label => { if (live) setSyncLabel(label); }).catch(() => undefined);
    return () => { live = false; };
  }, [draftId, draftLoaded, recordId, status, app.revision, savedAt]);
  const focusedSection = sectionForQuestion(sections, focusQuestionId)?.id;
  useEffect(() => { if (focusedSection && mode !== 'view') { setExpandedId(focusedSection); scrollToSection(focusedSection); } }, [focusedSection, mode, contextKey]);

  function scrollToSection(id: string) {
    // Allow the native layout to update after switching/collapsing an expanded section.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const y = sectionPositions.current[id]; if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, listTop.current + y - 12), animated: true });
    }));
  }
  function toggleSection(section: FormSection) { if (mediaBusy) return; setExpandedId(expandedId === section.id ? null : section.id); scrollToSection(section.id); }
  function openCorrection(questionId?: string) {
    if (!mayCorrectRecord || !recordId || !pId || !cId) return;
    router.replace({ pathname: '/revisao-form', params: { registro: recordId, projeto: pId, celula: cId, modo: 'corrigir', ...(questionId ? { questao: questionId } : {}) } });
  }
  function change(answer: Answer) {
    if (locked) return;
    const original = answersRef.current[answer.questao_id];
    if (recordId && !canCorrectAnswer(record, original)) return;
    const next = { ...answer, resposta_id: original?.resposta_id, revisar: original?.revisar };
    setSaveNotice('');
    answersRef.current = { ...answersRef.current, [answer.questao_id]: next }; setAnswers(answersRef.current);
    saveChange(next);
  }
  function saveChange(next: Answer) {
    setSaving(n => n + 1);
    // Call immediately so the core captures this operator before a possible operator switch.
    const errors = saveErrors.current;
    const write = service.saveAnswer(draftId, next).then(at => {
      if (errors === saveErrors.current) { delete errors[next.questao_id]; setSavedAt(at); }
    })
      .catch(e => { errors[next.questao_id] = e.message; })
      .finally(() => setSaving(n => Math.max(0, n - 1)));
    pending.current = Promise.all([pending.current, write]).then(() => undefined);
  }
  async function saveManually() {
    if (locked || mediaBusy || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      await pending.current;
      for (const id of Object.keys(saveErrors.current)) {
        setSavedAt(await service.saveAnswer(draftId, answersRef.current[id]));
        delete saveErrors.current[id];
      }
      const saved = await service.confirmLocalFormDraft(draftId);
      setSavedAt(saved.at); setSyncLabel(saved.sync);
      setSaveNotice('Rascunho salvo neste dispositivo. Você pode sair e continuar depois.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar o rascunho.'); }
    finally { submitting.current = false; setBusy(false); }
  }
  async function submit() {
    if (locked || mediaBusy || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      await pending.current;
      if (Object.keys(saveErrors.current).length) throw new Error('Há respostas que não foram salvas. Edite os campos com falha e tente novamente.');
      const errors: Record<string, string> = {};
      for (const question of qs) {
        if (recordId && !canCorrectAnswer(record, answersRef.current[question.id])) continue;
        const message = validateAnswer(question, answersRef.current[question.id]); if (message) errors[question.id] = message;
      }
      setValidation(errors);
      if (Object.keys(errors).length) {
        const section = firstInvalidSection(sections, errors); if (section) { setExpandedId(section.id); scrollToSection(section.id); }
        throw new Error('Revise as questões destacadas antes de enviar. A primeira seção com pendências foi aberta.');
      }
      if (!qs.length) throw new Error('Sincronize as questões deste formulário antes de enviar.');
      if (!recordId) {
        const confirmed = await new Promise<boolean>(resolve => Alert.alert('Finalizar formulário?',
          app.online ? 'O formulário será concluído após a confirmação do envio.' : 'O formulário ficará aguardando sincronização até o banco confirmar o envio.', [
            { text: 'Continuar editando', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Finalizar e enviar', onPress: () => resolve(true) },
          ], { cancelable: true, onDismiss: () => resolve(false) }));
        if (!confirmed) return;
      }
      const id = await service.submitDraft(draftId, recordId); setSubmissionId(id); setStatus('ready_to_sync');
      router.replace({ pathname: '/confirmacao', params: { id, tipo: recordId ? 'Revisão' : 'Formulário', projeto: pId, celula: cId } });
    } catch (e) { setError(e instanceof Error ? e.message : 'Falha ao enviar.'); } finally { submitting.current = false; setBusy(false); }
  }
  async function openInspection() {
    if (!pId || !cId || !fId || !mayEdit) return;
    setBusy(true); setError('');
    try {
      const params = { projeto_id: pId, celula_id: cId, form_id: fId };
      const draft = await service.getDraft(params);
      showDraft(draft); setEntered(true); setExpandedId(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Falha ao iniciar outro preenchimento.'); } finally { setBusy(false); }
  }
  async function inspectVersions(useServer = false, preserved = false) {
    if (!pId || !cId || !fId || busy || mediaBusy) return;
    const params = { projeto_id: pId, celula_id: cId, form_id: fId };
    setBusy(true); setError('');
    try {
      await pending.current;
      if (preserved) {
        const copy = await service.preservedInspection(params);
        if (copy) setAlternate({ answers: copy.answers });
      } else {
        const remote = await service.readInspectionFromServer(params);
        if (!remote) throw new Error('A versão está salva neste tablet. Toque em Finalizar e enviar com conexão para conferir o catálogo e retomar o envio.');
        if (!useServer) setAlternate({ answers: remote.answers, remote });
        else {
          if (alternate?.remote?.id !== remote.id || alternate.remote.revision !== remote.revision) {
            setAlternate({ answers: remote.answers, remote });
            throw new Error('O rascunho do servidor mudou. Confira a versão atualizada antes de usar.');
          }
          const restored = await service.useServerInspection(params, remote, draftId);
          setAlternate(undefined); setHasPreserved(true); showDraft(restored); setEntered(true);
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível consultar as versões.'); }
    finally { setBusy(false); }
  }
  if (!context.ok) return <JourneyUnavailable context={context} error={journeyError} retry={retry} title="Formulário indisponível" />;
  const backHref = { pathname: '/formularios' as const, params: { projeto: context.project.id, celula: context.cell.id } };
  if (submitted) return <Screen title={form?.titulo ?? 'Formulário respondido'} eyebrow={journeyLabel(context)} backHref={backHref} backLabel="Formulários do projeto">
    <Notice>Este formulário já foi respondido neste projeto e célula.</Notice>
    <Button title="Visualizar respostas" onPress={() => router.replace({ pathname: '/revisao-form',
      params: { ...backHref.params, registro: submitted.id, modo: 'visualizar' } })} />
  </Screen>;
  if (!mayOpen) return <Screen title="Formulário indisponível" eyebrow={journeyLabel(context)} backHref={backHref} backLabel="Formulários do projeto"><Notice error>{!canOpenForm(context, fId) ? 'Este formulário não está vinculado a este projeto e célula.' : 'O registro ou modelo ainda não está disponível no catálogo local. Sincronize novamente.'}</Notice></Screen>;
  const flagged = originals.filter(answer => canCorrectAnswer(record, answer)).length;
  const catalogError = forms.error || questions.error || remoteAnswers.error;
  const allErrors = { ...validation, ...saveErrors.current };
  const unsaved = Object.keys(saveErrors.current);
  const saveLabel = saving ? 'Salvando…' : unsaved.length ? 'Salvamento pendente'
    : draftLoaded && Object.keys(answers).length ? 'Salvo no dispositivo' : 'Rascunho local';
  return <Screen title={correctionMode ? 'Corrigir formulário' : form?.titulo ?? 'Formulário'} eyebrow={journeyLabel(context)} backHref={backHref} backLabel="Formulários do projeto" subtitle={recordId ? `Registro ${record?.codigo_text || record?.descricao || ''} · ${correctionMode ? 'Corrija somente as questões sinalizadas.' : 'Consulte as respostas enviadas.'}` : 'Abra um subtítulo para preencher suas questões. Cada alteração é salva neste dispositivo.'}
    scrollRef={scrollRef} floatingFooter={expanded && <CollapseSection section={expanded} disabled={!!mediaBusy} onCollapse={() => toggleSection(expanded)} />}>
    {retry && <ProjectRefreshNotice error={journeyError} cached={!!snapshot} retry={retry} />}
    <CellWorkNotice context={context} />
    {record?.status === 'direcionado' && <Notice error>{record.parecer || (record.observacao_list ?? []).join('\n') || 'A engenharia solicitou revisão das questões sinalizadas.'}</Notice>}
    <Card><View style={s.row}><Badge text={recordId && !correctionMode ? 'Consulta do registro' : saving ? 'Salvando…' : status === 'ready_to_sync' ? 'Aguardando sincronização' : status === 'synced' ? 'Envio confirmado' : draftLoaded ? 'Em preenchimento' : !draftChecked ? 'Consultando rascunho' : 'Preenchimento não iniciado'} /><Text style={s.muted}>{editableQuestions.length} questões</Text></View>
      {!recordId && <View style={s.row}><Badge text={app.connectionKnown ? app.online ? 'Online' : 'Sem conexão' : 'Verificando conexão'} />
        {draftLoaded && <Text style={s.muted}>{filled} de {editableQuestions.length} questões · {editableQuestions.length ? Math.round(100 * filled / editableQuestions.length) : 0}%</Text>}</View>}
      {draftLoaded && savedAt && <Text style={s.muted}>Último salvamento {new Date(savedAt).toLocaleString('pt-BR')}</Text>}
      {!recordId && status === 'in_progress' && !!syncLabel && <Badge text={syncLabel} />}
      {!recordId && (syncLabel === FORM_DRAFT_CONFLICT_LABEL || Object.values(inspectionIssues).some(issue => syncLabel.startsWith(issue))) && <Button secondary title="Conferir versão do servidor" disabled={!app.online || busy} onPress={() => void inspectVersions()} />}
      {!recordId && hasPreserved && <Button secondary title="Consultar respostas preservadas no tablet" disabled={busy} onPress={() => void inspectVersions(false, true)} />}
      {!!saveNotice && <Notice>{saveNotice}</Notice>}
      {!!unsaved.length && <><Notice error>Algumas alterações ainda precisam ser salvas neste dispositivo.</Notice>
        <Button secondary title="Tentar salvar de novo" disabled={locked || !!saving} onPress={() => {
          for (const id of Object.keys(saveErrors.current)) saveChange(answersRef.current[id]);
        }} /></>}
      {sections.some(section => section.subtitle) && <Text style={s.muted}>Os subtítulos começam recolhidos. Toque em um deles para visualizar suas questões.</Text>}
      {!locked && <Button secondary title="Preencher N/A nas questões vazias" onPress={() => { for (const question of qs) {
        const answer = answersRef.current[question.id] ?? emptyAnswer(question);
        if ((!recordId || canCorrectAnswer(record, answer)) && question.tipo !== 'subt_tulo' && !answer.resposta && !answer.itens?.length && !answer.fotos_urls?.some(Boolean) && !answer.assinatura_url && !answer.date_inicio && !answer.hora) change(naAnswer(question));
      } }} />}
      {recordId && !correctionMode && !mayCorrectRecord && <Text style={s.muted}>Após o envio, somente questões devolvidas pela engenharia ficam disponíveis para correção.</Text>}
      {recordId && !correctionMode && mayCorrectRecord && !!flagged && <Button title={`Corrigir ${flagged} ${flagged === 1 ? 'questão sinalizada' : 'questões sinalizadas'}`} onPress={() => openCorrection()} />}
      {draftLoaded && status !== 'in_progress' && <><Notice>{status === 'synced' ? 'O envio foi confirmado. As respostas permanecem disponíveis para consulta.' : 'Este envio está salvo e protegido contra alterações até a confirmação.'}</Notice><Button secondary title="Consultar envio" onPress={() => router.push({ pathname: '/confirmacao', params: { id: submissionId, tipo: recordId ? 'Revisão' : 'Formulário', projeto: pId, celula: cId } })} /></>}
    </Card>
    {alternate && <View style={{ gap: 8 }}>
      <Card><Text style={s.h2}>{alternate.remote ? 'Rascunho no servidor' : 'Respostas preservadas no tablet'}</Text>
        {alternate.remote && <Text style={s.muted}>Salvo em {new Date(alternate.remote.updated_at).toLocaleString('pt-BR')}</Text>}
        {!alternate.answers.length && <Text style={s.muted}>Nenhuma resposta preenchida.</Text>}
        <Button secondary title="Fechar consulta" onPress={() => setAlternate(undefined)} />
        {alternate.remote && <Button secondary title="Usar versão do servidor" disabled={!app.online || busy}
          onPress={() => Alert.alert('Usar versão do servidor?', 'Suas respostas atuais ficarão disponíveis para consulta neste tablet.', [
            { text: 'Cancelar', style: 'cancel' }, { text: 'Usar versão', onPress: () => void inspectVersions(true) },
          ])} />}
      </Card>
      {alternate.answers.map(answer => <RecordedAnswer key={answer.questao_id} question={{ ...answer, id: answer.questao_id }} answer={answer} />)}
    </View>}
    {!recordId && mayEdit && draftChecked && !entered && (!draftLoaded || status === 'in_progress') && <Button
      title={draftLoaded ? 'Continuar preenchimento' : 'Iniciar preenchimento'} busy={busy} disabled={!editableQuestions.length}
      onPress={() => { void openInspection(); }} />}
    {!!catalogError && <Notice error>{catalogError}</Notice>}
    {!sourceAvailable && <Notice>As respostas deste registro ainda não estão disponíveis neste dispositivo. Sincronize para consultá-las.</Notice>}
    {sourceAvailable && !qs.length && <Notice>Não há questões disponíveis neste dispositivo. Sincronize o catálogo.</Notice>}
    {correctionMode && sourceAvailable && !flagged && <Notice>Não há questões sinalizadas disponíveis para correção. Sincronize o registro novamente.</Notice>}
    {(!!recordId || entered) && <FormSections sections={sections} expandedId={expandedId} answers={shownAnswers} errors={allErrors} disabled={!!mediaBusy}
      onToggle={toggleSection} onListLayout={y => { listTop.current = y; }} onSectionLayout={(id, y) => { sectionPositions.current[id] = y; }}
      renderQuestion={question => {
        const answer = shownAnswers[question.id];
        const editable = !locked && (!recordId || canCorrectAnswer(record, answer));
        return <View key={question.id} style={{ gap: 8 }}>{editable ? <>{recordId && <Badge text="Resposta em revisão" alert />}<Question q={question} answer={hasQuestionId(answer) ? answer : undefined} items={definition?.items ?? itemRows} users={userRows} clients={clientRows} onChange={change} onMediaBusy={value => setMediaBusy(n => Math.max(0, n + (value ? 1 : -1)))} error={allErrors[question.id]} />
          {!recordId && answerHasValue(question, answer) && <Button secondary title="Limpar resposta" disabled={!!mediaBusy} onPress={() => change(emptyAnswer(question))} />}</>
          : <RecordedAnswer question={question} answer={answer} onCorrect={recordId && !correctionMode && mayCorrectRecord && canCorrectAnswer(record, answer) ? () => openCorrection(question.id) : undefined} />}</View>;
      }} />}
    {!!mediaBusy && <Notice>Salvando as fotos no dispositivo… Aguarde para recolher ou trocar de seção.</Notice>}{!!error && <Notice error>{error}</Notice>}
    {!recordId && entered && status === 'in_progress' && <Button secondary title="Salvar rascunho" busy={busy} disabled={locked || !!mediaBusy} onPress={() => { void saveManually(); }} />}
    {(entered || correctionMode) && <Button title={recordId ? 'Enviar correção' : 'Finalizar e enviar formulário'} busy={busy} disabled={locked || !!saving || !!mediaBusy || !qs.length || (!!recordId && !flagged)} onPress={() => { void submit(); }} />}
  </Screen>;
}
