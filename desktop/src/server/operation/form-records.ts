import { measurementDisplay } from '../../shared/measurement-units';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { onlineQuestionKind } from '../../shared/online-form';
import { openSso, sealSso } from '../web/sso-crypto';
import { projectActivityPath, projectAllocationBinding } from './project-activity';
import { cellWorkReason, projectText, readProjectContext } from './project-information';
import type { OperationProjectDetail, OperationProjectRow as Row } from './project-cache';

export const formRecordPath = projectActivityPath.extend({ recordId: z.uuid() });
export const formModelPath = projectActivityPath.extend({ formId: z.uuid() });
export type FormRecordPath = z.infer<typeof formRecordPath>;
export type FormModelPath = z.infer<typeof formModelPath>;
const uuid = z.uuid();
const id = (value: unknown) => uuid.safeParse(value).data;
const text = (value: unknown) => projectText(value) ?? null;
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const indexed = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const isPeritagemModel = (model: Row, cell: string) =>
  model.tipo === 'peritagem' || /(?:^|[^\p{L}\p{N}])peritagem(?:$|[^\p{L}\p{N}])/iu.test(cell);

function recordHeader(row: Row) {
  return { id: row.id, formId: id(row.form_id), title: text(row.descricao), code: text(row.codigo_text),
    number: text(row.numero_projeto_rm), status: text(row.status), at: text(row.created_at) ?? row.updated_at,
    reviewNote: text(row.parecer) ?? (strings(row.observacao_list).join('\n') || null) };
}

export function formCatalog(detail: OperationProjectDetail) {
  const { allocation, title, cell, cellId, projectId } = readProjectContext(detail);
  const assigned = new Set(strings(allocation.forms_ids));
  const models = new Map(detail.tables.rm_forms?.filter(row => assigned.has(row.id)).map(row => [row.id, row]));
  const modelIds = [...assigned].filter(model => models.has(model));
  const records = (detail.tables.rm_registros_formulario ?? []).filter(row => row.projeto_id === projectId
    && row.celula_id === cellId && typeof row.form_id === 'string' && models.has(row.form_id));
  const blockedReason = cellWorkReason(allocation);
  const blocked = !!blockedReason;
  return { title, cell, cellId, projectId, allocation: allocation.id, blocked, blockedReason,
    models: modelIds.map(key => models.get(key)!), records };
}

function submittedRecords(records: Row[]) {
  return records.filter(row => row.preenchido === true)
    .sort((a, b) => String(b.data_conclusao ?? b.created_at ?? '').localeCompare(String(a.data_conclusao ?? a.created_at ?? ''))
      || b.id.localeCompare(a.id));
}

export function operationFormCatalog(detail: OperationProjectDetail, peritagemOnly = false) {
  const { models, records, allocation: _allocation, ...context } = formCatalog(detail);
  const submitted = submittedRecords(records);
  const visibleModels = models.map(row => ({ id: row.id, title: text(row.titulo) ?? 'Formulário sem título',
    description: text(row.descricao), type: text(row.tipo), active: row.ativo === true, peritagem: isPeritagemModel(row, context.cell),
    submittedRecordId: submitted.find(record => record.form_id === row.id)?.id ?? null }))
    .filter(model => !peritagemOnly || model.peritagem);
  const visibleIds = new Set(visibleModels.map(model => model.id));
  return { ...context,
    models: visibleModels,
    records: records.filter(row => visibleIds.has(String(row.form_id))).map(recordHeader)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id)),
  };
}
export type OperationFormCatalog = ReturnType<typeof operationFormCatalog>;

export function formRecord(detail: OperationProjectDetail, recordId: string) {
  const { records, models, ...context } = formCatalog(detail);
  const record = records.find(row => row.id === recordId);
  const model = record && models.find(row => row.id === record.form_id);
  if (!record || !model) return null;
  const questions = (detail.tables.rm_questoes ?? []).filter(row => row.form_id === model.id);
  const answers = (detail.tables.rm_respostas ?? []).filter(row => row.registro_formulario_id === record.id);
  return { ...context, record, model, questions, answers };
}
export type FormRecord = NonNullable<ReturnType<typeof formRecord>>;

export function formModel(detail: OperationProjectDetail, formId: string) {
  const { models, records, ...context } = formCatalog(detail);
  const model = models.find(row => row.id === formId);
  if (!model) return null;
  const questions = (detail.tables.rm_questoes ?? []).filter(row => row.form_id === model.id);
  return { ...context, model, questions,
    submittedRecordId: submittedRecords(records).find(record => record.form_id === model.id)?.id ?? null };
}
export type FormModel = Omit<NonNullable<ReturnType<typeof formModel>>, 'submittedRecordId'>;

const binding = projectAllocationBinding.extend({ record: uuid, form: uuid });
type Target = Omit<z.infer<typeof binding>, 'allocation' | 'form'>;

const scalarType = (type: string) => onlineQuestionKind(type) ??
  (type === 'hora' ? 'time' : type === 'cliente' || type === 'colaborador' ? 'person' : null);
export const formQuestionKind = (type: string) => scalarType(type) ??
  (type === 'foto' ? 'photo' : type === 'foto_antes_depois' ? 'pair' : type === 'assinatura' ? 'signature' : null);

function scalarOptions(question: Row, detail: OperationProjectDetail) {
  let options: { id: string; title: string }[];
  if (question.tipo === 'cliente' || question.tipo === 'colaborador') {
    const rows = question.tipo === 'cliente' ? detail.tables.rm_clientes : detail.tables.rm_users;
    options = (rows ?? []).filter(row => question.tipo === 'cliente' || (row.status === 'ativo' &&
      (!question.colaborador_filtro_perfil || row.perfil === question.colaborador_filtro_perfil)))
      .flatMap(row => text(row.nome) ? [{ id: row.id, title: text(row.nome)! }] : []);
    return options.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  }
  return (detail.tables.rm_itens_questoes ?? []).filter(row => row.questao_id === question.id)
    .sort((a, b) => (indexed(a.indice) ?? 0) - (indexed(b.indice) ?? 0) || a.id.localeCompare(b.id))
    .flatMap(row => text(row.descricao) ? [{ id: row.id, title: text(row.descricao)! }] : []);
}

function formSections(detail: OperationProjectDetail, data: FormModel & { record?: Row; answers?: Row[] }) {
  const questions = new Map(data.questions.map(row => [row.id, row]));
  const answers = data.answers ?? data.questions.map(row => ({ ...row, questao_id: row.id } as Row));
  const answerIds = new Set(answers.map(row => row.questao_id));
  const answerIndexes = new Set(answers.filter(row => row.tipo === 'subt_tulo' && indexed(row.indice) !== null).map(row => row.indice));
  const rows = answers.map(answer => {
    const questionId = id(answer.questao_id);
    const template = questionId && questions.get(questionId);
    const type = text(answer.tipo) ?? (template ? text(template.tipo) : null) ?? '';
    const kind = formQuestionKind(type);
    const options = template && (kind === 'single' || kind === 'multiple' || kind === 'person') ? scalarOptions(template, detail) : [];
    const items = strings(answer.itens);
    const stored = text(answer.resposta);
    const selected = strings(answer.itens_questoes_ids);
    const index = indexed(answer.indice) ?? (template ? indexed(template.indice) : null);
    const flagged = answer.revisar === true && data.record?.status === 'direcionado';
    const editable = !data.blocked && (data.record ? flagged : data.model.ativo === true) && !!template && !!kind && template.tipo === type;
    return { id: answer.id, questionId, index, type, kind, flagged, editable,
      title: text(answer.enunciado) ?? (template ? text(template.enunciado) : null) ?? 'Questão sem enunciado',
      description: text(answer.subtitulo) ?? (template ? text(template.subtitulo) : null),
      unit: measurementDisplay(text(answer.dimensoes) ?? (template ? text(template.dimensoes) : null)) || null,
      required: template ? template.obrigatorio === true : false,
      interval: template ? ['intervalo_de_datas', 'intervalo_de_hor_rios'].includes(String(template.subtipo)) : !!answer.data_fim,
      items, answer: stored, na: answer.is_na === true || stored === 'N/A',
      selected: selected.length ? selected : options.filter(option => option.title === stored || items.includes(option.title)).map(option => option.id),
      options: editable ? options : [],
      start: text(answer.date_inicio), end: text(answer.data_fim), time: text(answer.hora),
      media: (Array.isArray(answer.fotos_urls) ? answer.fotos_urls : []).flatMap((value, slot) =>
        text(value) ? [{ slot: String(slot), label: type === 'foto_antes_depois' ? (slot === 0 ? 'Antes' : 'Depois') : `Foto ${slot + 1}` }] : []),
      signature: !!text(answer.assinatura_url),
    };
  });
  const dividers = answers.length ? data.questions.filter(row => row.tipo === 'subt_tulo'
    && !answerIds.has(row.id) && !answerIndexes.has(row.indice)) : [];
  return [...rows.map(row => ({ index: row.index, title: row.title, description: row.description, row, id: row.id, type: row.type })),
    ...dividers.map(row => ({ index: indexed(row.indice), title: text(row.enunciado) ?? 'Seção', description: text(row.subtitulo),
      row: null, id: row.id, type: 'subt_tulo' }))]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0) || Number(b.type === 'subt_tulo') - Number(a.type === 'subt_tulo'))
    .reduce<{ id: string; title: string; description: string | null; rows: typeof rows }[]>((groups, item) => {
      if (item.type === 'subt_tulo') groups.push({ id: item.id, title: item.title, description: item.description, rows: [] });
      else if (item.row) {
        if (!groups.length) groups.push({ id: 'geral', title: 'Questões gerais', description: null, rows: [] });
        groups.at(-1)!.rows.push(item.row);
      }
      return groups;
    }, []);
}

export function operationFormRecord(detail: OperationProjectDetail, data: FormRecord, target: Target) {
  const sections = formSections(detail, data);
  const proof = sections.some(section => section.rows.some(row => row.editable))
    ? sealSso(binding.parse({ ...target, allocation: data.allocation, form: data.model.id }), 'operation-revision') : null;
  return { title: data.title, cell: data.cell, model: text(data.model.titulo) ?? 'Formulário', blocked: data.blocked, blockedReason: data.blockedReason,
    peritagem: isPeritagemModel(data.model, data.cell), record: recordHeader(data.record), sections, proof };
}
export type OperationFormRecord = ReturnType<typeof operationFormRecord>;

const entryBinding = projectAllocationBinding.extend({ form: uuid, edition: z.string().regex(/^[a-f0-9]{64}$/) });
type EntryTarget = Omit<z.infer<typeof entryBinding>, 'allocation' | 'edition'>;

function formEdition(data: FormModel, detail: OperationProjectDetail) {
  const ids = new Set(data.questions.map(row => row.id));
  const options = detail.tables.rm_itens_questoes?.filter(row => ids.has(String(row.questao_id))) ?? [];
  return createHash('sha256').update(JSON.stringify([data.model.updated_at, data.questions.map(row => [row.id, row.updated_at]),
    options.map(row => [row.id, row.updated_at])])).digest('hex');
}

export function operationFormEntry(detail: OperationProjectDetail, data: FormModel, target: EntryTarget) {
  const sections = formSections(detail, data);
  const proof = !data.blocked && data.model.ativo === true && sections.some(section => section.rows.some(row => row.editable))
    ? sealSso(entryBinding.parse({ ...target, allocation: data.allocation, edition: formEdition(data, detail) }), 'operation-form-entry') : null;
  return { title: data.title, cell: data.cell, model: text(data.model.titulo) ?? 'Formulário', blocked: data.blocked, blockedReason: data.blockedReason,
    peritagem: isPeritagemModel(data.model, data.cell), description: text(data.model.descricao), record: null, sections, proof };
}
export type OperationFormEntry = ReturnType<typeof operationFormEntry>;

export function entryFormProof(value: string, target: EntryTarget, data: FormModel, detail: OperationProjectDetail) {
  try {
    const proof = entryBinding.parse(openSso(value, 'operation-form-entry'));
    if (!(Object.keys(target) as (keyof EntryTarget)[]).every(key => proof[key] === target[key])
      || proof.allocation !== data.allocation) return 'forbidden';
    return proof.edition === formEdition(data, detail) ? 'ok' : 'changed';
  } catch { return 'forbidden'; }
}

export function recordMedia(data: FormRecord, answerId: string, slot: string) {
  const answer = data.answers.find(row => row.id === answerId);
  if (!answer) return null;
  if (slot === 'assinatura') return { reference: text(answer.assinatura_url), source: 'answer_signature' as const };
  const photos = Array.isArray(answer.fotos_urls) ? answer.fotos_urls : [];
  return { reference: text(photos[Number(slot)]), source: 'answer_photo' as const };
}

const date = z.iso.datetime({ offset: true });
export const scalarFormField = z.object({
  question: uuid, na: z.boolean(), text: z.string().trim().max(10_000).refine(v => !v.includes('\u0000')),
  choices: z.array(uuid).max(1000), start: date.nullable(), end: date.nullable(),
}).strict();
export const formRevisionSubmission = z.object({
  proof: z.string().min(1).max(2048), protocol: z.uuidv4(),
  fields: z.array(scalarFormField).min(1).max(1000).refine(rows => new Set(rows.map(row => row.question)).size === rows.length),
}).strict();
export type FormRevisionSubmission = z.infer<typeof formRevisionSubmission>;

export function matchesRevisionProof(value: string, target: Target, data: FormRecord) {
  try {
    const proof = binding.parse(openSso(value, 'operation-revision'));
    return (Object.keys(target) as (keyof Target)[]).every(key => proof[key] === target[key])
      && proof.allocation === data.allocation && proof.form === data.model.id;
  } catch { return false; }
}

export function scalarFormAnswer(detail: OperationProjectDetail, question: Row, patch: z.infer<typeof scalarFormField>) {
    const kind = scalarType(String(question.tipo));
    if (!kind) return null;
    const base = { questao_id: patch.question, resposta: null as string | null, itens: [] as string[], itens_questoes_ids: [] as string[],
      date_inicio: null as string | null, data_fim: null as string | null, hora: null as string | null };
    if (patch.na) return { ...base, resposta: 'N/A', is_na: true };
    if (kind === 'single' || kind === 'multiple' || kind === 'person') {
      if (kind !== 'multiple' && patch.choices.length > 1 || new Set(patch.choices).size !== patch.choices.length) return null;
      const labels = new Map(scalarOptions(question, detail).map(option => [option.id, option.title]));
      if (patch.choices.some(choice => !labels.has(choice))) return null;
      const values = patch.choices.map(choice => labels.get(choice)!);
      base.resposta = kind === 'multiple' ? null : values[0] ?? null;
      if (kind !== 'person') { base.itens = values; base.itens_questoes_ids = patch.choices; }
    } else if (kind === 'date' || kind === 'time') {
      const interval = ['intervalo_de_datas', 'intervalo_de_hor_rios'].includes(String(question.subtipo));
      if (interval && ((patch.start === null) !== (patch.end === null)
        || (patch.start && patch.end && Date.parse(patch.end) < Date.parse(patch.start)))) return null;
      if (kind === 'date' || interval) base.date_inicio = patch.start;
      if (kind === 'time') base.hora = patch.start;
      if (interval) base.data_fim = patch.end;
    } else {
      if (patch.text === 'N/A' || (kind === 'number' && patch.text && !/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(patch.text))) return null;
      base.resposta = patch.text || null;
    }
    if (question.obrigatorio === true && !(base.resposta || base.itens.length || base.date_inicio || base.hora)) return null;
    return { ...base, is_na: false };
}

export function prepareFormRevision(detail: OperationProjectDetail, data: FormRecord, input: FormRevisionSubmission) {
  const questions = new Map(data.questions.map(row => [row.id, row]));
  const recorded = new Map(data.answers.map(row => [row.questao_id, row]));
  const fields = [];
  for (const patch of input.fields) {
    const question = questions.get(patch.question), original = recorded.get(patch.question);
    if (!question || !original || (original.tipo && original.tipo !== question.tipo)) return null;
    const answer = scalarFormAnswer(detail, question, patch);
    if (!answer) return null;
    fields.push(answer);
  }
  return { p_registro_formulario_id: data.record.id, p_respostas_corrigidas: fields };
}

const revisionReceipt = z.object({ registro_formulario_id: uuid, respostas_corrigidas: z.number().int().positive(),
  pendentes_revisao: z.number().int().nonnegative(), novo_status: z.enum(['direcionado', 'em_an_lise']),
  confirmacao: z.object({ projeto_id: uuid }) });
export function confirmedFormRevision(value: unknown, target: Target, input: FormRevisionSubmission) {
  const result = revisionReceipt.safeParse(value);
  if (!result.success || result.data.registro_formulario_id !== target.record || result.data.confirmacao.projeto_id !== target.project
    || result.data.respostas_corrigidas !== input.fields.length
    || (result.data.pendentes_revisao === 0) !== (result.data.novo_status === 'em_an_lise')) return null;
  return { id: target.record, protocol: input.protocol, pending: result.data.pendentes_revisao, status: result.data.novo_status };
}
