'use client';

import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { isReportAnswerType, reportBindingSchema, reportProjectFields, type ReportBinding, type ReportChecklistRow, type ReportFormTableCell, type ReportQuestions, type ReportSources } from '@/server/reports/authoring';
import { reportConditionSchema, type ReportDefinition } from '@/server/reports/definition';
import type { ReportLayoutBlock } from './report-layout-editor';
import { ReportChecklistEditor } from './report-checklist-editor';
import { ReportFormTableEditor } from './report-form-table-editor';
import { date } from '../ui';
import s from './report-designer.module.css';

type Rule = ReportDefinition['conditions'][number];
const sourceLabels = { fixed: 'Conteúdo do modelo', project: 'Campo do projeto', answer: 'Resposta de formulário',
  reviewer: 'Revisor do envio aprovado', stageApproval: 'Aprovação de etapa',
  measurements: 'Tabela de respostas do formulário', checklist: 'Checklist com resposta e observação',
  formTable: 'Tabela de itens do formulário',
  photo: 'Foto por etapa', gallery: 'Galeria por etapa', comparison: 'Fotos antes e depois' };
const sourceTypes = { text: ['fixed','project','answer','reviewer','stageApproval'], image: ['fixed','photo'], table: ['fixed','measurements','checklist','formTable','gallery','comparison'] } as const;
const blank = (value: FormDataEntryValue | null) => typeof value === 'string' && value.trim() ? value.trim() : undefined;

export function ReportFieldEditor({ block, binding, condition, names, sources, onBind, onRule }: {
  block: ReportLayoutBlock;
  binding?: ReportBinding;
  condition?: Rule;
  names: string[];
  sources: ReportSources;
  onBind: (value: ReportBinding | null, columns?: string[], photoGrid?: boolean) => void;
  onRule: (value: Rule | null) => void;
}) {
  const initialChecklist = binding?.kind === 'measurements' ? binding.checklistRows : undefined;
  const initialFormRows = binding?.kind === 'measurements' ? binding.formRows : undefined;
  const initialKind = binding?.kind === 'answer' && binding.formField === 'reviewer' ? 'reviewer' : binding?.kind;
  const [kind, setKind] = useState<keyof typeof sourceLabels>(initialFormRows ? 'formTable' : initialChecklist ? 'checklist' : initialKind ?? 'fixed');
  const [cell, setCell] = useState(binding && 'cellId' in binding ? binding.cellId ?? '' : '');
  const [form, setForm] = useState(binding && 'formId' in binding ? binding.formId : '');
  const [question, setQuestion] = useState(binding?.kind === 'answer' ? binding.questionId ?? '' : '');
  const [selectMeasurements, setSelectMeasurements] = useState(binding?.kind === 'measurements' && Boolean(binding.questionIds));
  const [measurementQuestions, setMeasurementQuestions] = useState<string[]>(binding?.kind === 'measurements' ? binding.questionIds ?? [] : []);
  const [checklistRows, setChecklistRows] = useState<ReportChecklistRow[]>(initialChecklist ?? []);
  const [formRows, setFormRows] = useState<ReportFormTableCell[][]>(initialFormRows ?? []);
  const [formColumns, setFormColumns] = useState<string[]>(Array.isArray(block.head) && block.head.length ? block.head.map(String) : ['Item', 'Resposta']);
  const [questions, setQuestions] = useState<ReportQuestions>([]);
  const [questionError, setQuestionError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [ruleError, setRuleError] = useState('');
  const [operator, setOperator] = useState<Rule['operator']>(condition?.operator ?? 'equals');
  const [operand, setOperand] = useState(typeof condition?.value === 'number' ? 'number' : typeof condition?.value === 'boolean' ? 'boolean' : 'text');
  const isForm = kind === 'answer' || kind === 'reviewer' || kind === 'measurements' || kind === 'checklist' || kind === 'formTable';
  const isPhoto = kind === 'photo' || kind === 'gallery' || kind === 'comparison';
  const needsQuestions = kind === 'answer' || kind === 'checklist' || kind === 'formTable' || (kind === 'measurements' && selectMeasurements);

  useEffect(() => {
    setQuestions([]);
    setQuestionError('');
    if (!needsQuestions || !cell || !form) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ celula: cell, formulario: form });
    void fetch(`/api/reports/templates?${params}`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!controller.signal.aborted) setQuestions(result);
    }).catch(() => { if (!controller.signal.aborted) setQuestionError('Não foi possível listar as perguntas.'); });
    return () => controller.abort();
  }, [cell, form, needsQuestions]);

  function changeForm(value: string) {
    setForm(value);
    setQuestion('');
    setMeasurementQuestions([]);
    setChecklistRows([]);
    setFormRows([]);
  }

  function bind(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSourceError('');
    if (kind === 'fixed') { onBind(null); return; }
    const data = new FormData(event.currentTarget);
    const basic = { kind, field: block.name, required: data.get('required') === 'on' };
    const scoped = cell ? { cellId: cell } : {};
    const photo = { ...basic, ...scoped, title: blank(data.get('title')) };
    const input = kind === 'project' ? { ...basic, key: data.get('key') }
      : kind === 'stageApproval' ? { ...basic, cellId: cell, destinationCellId: data.get('destinationCell') }
      : kind === 'answer' ? { ...basic, cellId: cell, formId: form, questionId: data.get('question'),
        valueFormat: blank(data.get('answerFormat')) }
      : kind === 'reviewer' ? { ...basic, kind: 'answer', formField: 'reviewer', cellId: cell, formId: form }
      : kind === 'checklist' ? { ...basic, kind: 'measurements', cellId: cell, formId: form, checklistRows }
      : kind === 'formTable' ? { ...basic, kind: 'measurements', cellId: cell, formId: form, formRows }
      : kind === 'measurements' ? { ...basic, cellId: cell, formId: form, questionIds: selectMeasurements ? measurementQuestions : undefined }
      : kind === 'comparison' ? { ...photo, beforeStage: blank(data.get('before')), afterStage: blank(data.get('after')) }
      : kind === 'gallery' ? { ...photo, stage: blank(data.get('stage')), selectedOnly: data.get('selectedOnly') === 'on' }
      : { ...photo, stage: blank(data.get('stage')) };
    const parsed = reportBindingSchema.safeParse(input);
    if (!parsed.success) {
      setSourceError(kind === 'checklist' ? 'Inclua pelo menos um item e escolha duas perguntas diferentes por linha.'
        : kind === 'formTable' ? 'Vincule pelo menos uma pergunta e confira a origem de cada célula.'
        : kind === 'measurements' && selectMeasurements && !measurementQuestions.length
          ? 'Escolha pelo menos uma pergunta para a tabela.' : 'Preencha a origem do bloco.');
      return;
    }
    onBind(parsed.data, kind === 'formTable' ? formColumns : undefined,
      kind === 'gallery' && data.get('photoGrid') === 'on');
  }

  function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = blank(data.get('value'));
    const source = blank(data.get('source'));
    setRuleError('');
    if (!source) { onRule(null); return; }
    const tested = operator === 'present' ? undefined : operator !== 'equals' || operand === 'number' ? Number(value) : operand === 'boolean' ? value === 'true' : value;
    const parsed = reportConditionSchema.safeParse({ field: block.name, source, operator, value: tested, collapse: data.get('collapse') === 'on' });
    if (!parsed.success) { setRuleError('Confira o valor da condição.'); return; }
    onRule(parsed.data);
  }

  return <>
    <form className={s.bindingForm} onSubmit={bind} aria-label="Vínculo do bloco">
      <label>Origem<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}>
        {(sourceTypes[block.type as keyof typeof sourceTypes] ?? sourceTypes.text).map(option => <option key={option} value={option}>{sourceLabels[option]}</option>)}
      </select></label>
      {kind === 'project' && <label>Campo do projeto<select name="key" defaultValue={binding?.kind === 'project' ? binding.key : 'ordem_servico'}>
        {Object.entries(reportProjectFields).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
      {(isForm || isPhoto || kind === 'stageApproval') && <label>{kind === 'stageApproval' ? 'Célula de origem' : 'Célula'}
        <select value={cell} onChange={event => { setCell(event.target.value); changeForm(''); }} required={!isPhoto}>
        <option value="">{isPhoto ? 'Qualquer célula do projeto' : 'Selecione'}</option>
        {sources.cells.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      {kind === 'stageApproval' && <label>Célula de destino
        <select name="destinationCell" required defaultValue={binding?.kind === 'stageApproval' ? binding.destinationCellId : ''}>
          <option value="">Selecione</option>
          {sources.cells.filter(item => item.id !== cell).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}
      {isForm && <label>Versão do formulário<select value={form} onChange={event => changeForm(event.target.value)} required>
        <option value="">Selecione</option>
        {sources.forms.filter(item => item.cell_id === cell).map(item => <option key={item.form_id} value={item.form_id}>
          {item.form_title} · Versão {item.version} · {date(item.created_at)}
        </option>)}
      </select></label>}
      {kind === 'answer' && <label>Pergunta<select name="question" required value={question} onChange={event => setQuestion(event.target.value)}>
        <option value="">Selecione</option>
        {questions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      {kind === 'answer' && <label>Formato da resposta<select name="answerFormat"
        defaultValue={binding?.kind === 'answer' ? binding.valueFormat ?? '' : ''}>
        <option value="">Resposta original</option>
        <option value="ratio">Relação sem unidade (ex.: Ip/In)</option>
      </select></label>}
      {kind === 'measurements' && form && <>
        <label className={s.checkbox}><input type="checkbox" checked={selectMeasurements}
          onChange={event => setSelectMeasurements(event.target.checked)} /> Selecionar perguntas da tabela</label>
        {selectMeasurements && <fieldset className={s.measurementQuestions}>
          <legend>Marque na ordem das linhas</legend>
          {questions.filter(item => isReportAnswerType(item.type)).map(item => {
            const index = measurementQuestions.indexOf(item.id);
            return <label key={item.id} className={s.checkbox}>
              <input type="checkbox" checked={index >= 0} onChange={event => {
                const checked = event.target.checked;
                setMeasurementQuestions(current => checked ? [...current, item.id] : current.filter(id => id !== item.id));
              }} />
              {index >= 0 ? `${index + 1}. ${item.name}` : item.name}
            </label>;
          })}
        </fieldset>}
      </>}
      {kind === 'checklist' && form && <ReportChecklistEditor key={form} rows={checklistRows}
        questions={questions.filter(item => isReportAnswerType(item.type))} onChange={setChecklistRows} />}
      {kind === 'formTable' && form && <ReportFormTableEditor key={form} columns={formColumns} rows={formRows}
        questions={questions.filter(item => isReportAnswerType(item.type))} onChange={(columns, rows) => {
          setFormColumns(columns);
          setFormRows(rows);
        }} />}
      {questionError && <p role="alert" className={s.status}>{questionError}</p>}
      {isPhoto && <label>Título da foto<input name="title" maxLength={140} defaultValue={binding && 'title' in binding ? binding.title : ''} /></label>}
      {(kind === 'photo' || kind === 'gallery') && <label>Etapa<input name="stage" maxLength={140} defaultValue={binding && 'stage' in binding ? binding.stage : ''} /></label>}
      {kind === 'gallery' && <>
        <label className={s.checkbox}><input type="checkbox" name="selectedOnly"
          defaultChecked={binding?.kind === 'gallery' ? binding.selectedOnly === true : true} /> Usar somente fotos marcadas para relatório</label>
        <label className={s.checkbox}><input type="checkbox" name="photoGrid" defaultChecked={block.photoGrid === true} /> Duas fotos por linha</label>
      </>}
      {kind === 'comparison' && <>
        <label>Etapa antes<input name="before" required maxLength={140} defaultValue={binding?.kind === 'comparison' ? binding.beforeStage : ''} /></label>
        <label>Etapa depois<input name="after" required maxLength={140} defaultValue={binding?.kind === 'comparison' ? binding.afterStage : ''} /></label>
      </>}
      {kind !== 'fixed' && <label className={s.checkbox}><input type="checkbox" name="required" defaultChecked={binding?.required ?? true} /> Exigir antes da emissão</label>}
      <button type="submit" className="button small secondary">Aplicar origem</button>
      {sourceError && <p role="alert">{sourceError}</p>}
    </form>
    <form className={s.bindingForm} onSubmit={saveRule} aria-label="Visibilidade do bloco">
      <label>Mostrar conforme o campo<select name="source" defaultValue={condition?.source ?? ''}>
        <option value="">Mostrar sempre</option>
        {names.filter(name => name !== block.name).map(name => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>Condição<select value={operator} onChange={event => setOperator(event.target.value as Rule['operator'])}>
        <option value="equals">Igual a</option><option value="present">Está preenchido</option>
        <option value="greater">Maior que</option><option value="less">Menor que</option>
      </select></label>
      {operator === 'equals' && <label>Tipo de valor<select value={operand} onChange={event => setOperand(event.target.value)}>
        <option value="text">Texto</option><option value="number">Número</option><option value="boolean">Sim ou não</option>
      </select></label>}
      {operator !== 'present' && <label>Valor{operator === 'equals' && operand === 'boolean'
        ? <select name="value" defaultValue={String(condition?.value ?? true)}><option value="true">Sim</option><option value="false">Não</option></select>
        : <input name="value" maxLength={300} type={operator === 'equals' && operand === 'text' ? 'text' : 'number'}
          step="any" defaultValue={String(condition?.value ?? '')} />}</label>}
      <label className={s.checkbox}><input name="collapse" type="checkbox" defaultChecked={condition?.collapse ?? true} /> Recolher espaço do bloco oculto</label>
      <button type="submit" className="button small secondary">Aplicar condição</button>
      {ruleError && <p role="alert">{ruleError}</p>}
    </form>
  </>;
}
