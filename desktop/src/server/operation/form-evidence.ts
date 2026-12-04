import { createHash } from 'node:crypto';
import { z } from 'zod';
import { FORM_PLAN_ENVELOPE, openSso, sealSso } from '../web/sso-crypto';
import { projectAllocationBinding } from './project-activity';
import { formQuestionKind, scalarFormAnswer, scalarFormField, type FormModel, type FormRecord } from './form-records';
import type { OperationProjectDetail } from './project-cache';
import { nativeMediaStoragePath, nativeMediaUpload } from './media-upload-policy';
import { MAX_OPERATION_PHOTO_BYTES } from '../../shared/operation-photo';

const uuid = z.uuid();
const storedSlot = z.object({ slot: z.number().int().min(0).max(99999) }).strict();
const file = z.object({ id: z.uuidv4(), mime: z.enum(['image/jpeg', 'image/png']),
  size: z.number().int().positive().max(MAX_OPERATION_PHOTO_BYTES), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const field = scalarFormField.extend({ evidence: z.array(z.union([storedSlot, file])).max(1000).optional() });
export const proposedForm = z.object({
  cellId: uuid, projectId: uuid, formId: uuid, recordId: uuid.nullable(),
  proof: z.string().min(1).max(2048), protocol: z.uuidv4(),
  fields: z.array(field).min(1).max(1000).refine(rows => new Set(rows.map(row => row.question)).size === rows.length),
  duration: z.number().int().min(0).max(2_147_483_647),
}).strict();
export type ProposedForm = z.infer<typeof proposedForm>;
export type ProposedField = z.infer<typeof field>;
export type ProposedFile = z.infer<typeof file>;
export const MAX_FORM_PAYLOAD_BYTES = 2_097_152;
type Scope = Pick<z.infer<typeof projectAllocationBinding>, 'device' | 'operator' | 'workshop'>;
export const formPlanTicket = z.string().min(1).max(FORM_PLAN_ENVELOPE);
export const formConfirmation = z.object({ plan: formPlanTicket, assets: z.array(z.string().min(1).max(512)).max(1000) }).strict();
const asset = file.extend({ kind: z.enum(['photo', 'signature']) });
const planSchema = z.object({
  target: projectAllocationBinding.extend({ form: uuid, record: uuid.nullable() }),
  protocol: z.uuidv4(), assets: z.array(asset).max(1000),
  payload: z.record(z.string(), z.unknown()), count: z.number().int().positive(),
});
export type PreparedForm = z.infer<typeof planSchema>;
type Asset = PreparedForm['assets'][number];
const reference = (value: ProposedFile) => `file:///browser-operation/${value.id}.${value.mime === 'image/png' ? 'png' : 'jpg'}`;
export const operationForForm = (plan: PreparedForm) => plan.target.record ? 'rm_submit_form_revision_v1' : 'rm_submit_form_inspection_v1';

export function prepareFormEvidence(detail: OperationProjectDetail, data: FormModel & Partial<Pick<FormRecord, 'record' | 'answers'>>,
  input: ProposedForm, scope: Scope) {
  const originals = new Map(data.answers?.map(answer => [answer.questao_id, answer]));
  const questions = new Map(data.questions.map(question => [question.id, question]));
  const fields = new Map(input.fields.map(answer => [answer.question, answer]));
  const assets: Asset[] = [];
  const answers: Record<string, unknown>[] = [];
  if (!data.record && data.questions.some(question => question.tipo !== 'subt_tulo' && question.obrigatorio === true && !fields.has(question.id))) return null;
  for (const patch of input.fields) {
    const question = questions.get(patch.question);
    const original = originals.get(patch.question);
    if (!question || (data.record && (!original || original.revisar !== true || original.tipo && original.tipo !== question.tipo))) return null;
    const kind = formQuestionKind(String(question.tipo));
    if (kind !== 'photo' && kind !== 'pair' && kind !== 'signature') {
      if (patch.evidence?.length) return null;
      const answer = scalarFormAnswer(detail, question, patch);
      if (!answer) return null;
      answers.push(answer);
      continue;
    }
    const evidence = patch.evidence ?? [];
    if ((patch.na && evidence.length) || (kind === 'signature' && evidence.length > 1)
      || (kind === 'pair' && evidence.length !== 0 && evidence.length !== 2)
      || (!patch.na && question.obrigatorio === true && !evidence.length)) return null;
    const urls: string[] = [];
    for (const [index, item] of evidence.entries()) {
      if ('slot' in item) {
        const url = kind === 'signature' ? (item.slot === 0 ? original?.assinatura_url : null)
          : (Array.isArray(original?.fotos_urls) ? original.fotos_urls[item.slot] : null);
        if (typeof url !== 'string' || !url.startsWith('https://') || url.length > 2048
          || kind === 'pair' && item.slot !== index) return null;
        urls.push(url);
      } else {
        if (kind === 'signature' && (item.mime !== 'image/png' || item.size > 5 * 1024 ** 2)) return null;
        assets.push({ ...item, kind: kind === 'signature' ? 'signature' : 'photo' });
        urls.push(reference(item));
      }
    }
    answers.push({ questao_id: question.id, resposta: patch.na ? 'N/A' : null, is_na: patch.na,
      ...(kind === 'signature' ? { assinatura_url: urls[0] ?? null } : { fotos_urls: urls }) });
  }
  if (assets.length > 1000 || new Set(assets.map(item => item.id)).size !== assets.length) return null;
  const payload = data.record
    ? { p_operador_id: scope.operator, p_registro_formulario_id: data.record.id, p_respostas_corrigidas: answers }
    : { p_operador_id: scope.operator, p_projeto_id: data.projectId, p_celula_id: data.cellId,
      p_form_id: data.model.id, p_tempo_de_vida: input.duration, p_respostas: answers };
  const plan = planSchema.parse({ target: { ...scope, allocation: data.allocation, cell: data.cellId, project: data.projectId,
    form: data.model.id, record: data.record?.id ?? null }, protocol: input.protocol, assets, count: answers.length, payload });
  // The SQL gateway enforces a two-MiB payload. Include the longer storage URLs in the limit.
  const bytes = Buffer.byteLength(JSON.stringify(preparedFormPayload(plan, 'https://ellpxfbsrbhblyizvbbk.supabase.co')));
  return bytes <= MAX_FORM_PAYLOAD_BYTES ? sealSso(plan, 'operation-form-plan') : null;
}

export function openFormPlan(ticket: string, scope: Scope) {
  try {
    const plan = planSchema.parse(openSso(ticket, 'operation-form-plan'));
    return plan.target.device === scope.device && plan.target.operator === scope.operator && plan.target.workshop === scope.workshop ? plan : null;
  } catch { return null; }
}

export function formMediaUpload(plan: PreparedForm, id: string) {
  const item = plan.assets.find(asset => asset.id === id);
  if (!item) return null;
  const { id: asset, ...metadata } = item;
  return nativeMediaUpload.parse({ ...metadata, asset, workshopOrigin: plan.target.workshop, submission: plan.protocol,
    operation: operationForForm(plan), payload: plan.payload, reference: reference(item) });
}

const answerList = (plan: PreparedForm) => plan.target.record ? 'p_respostas_corrigidas' : 'p_respostas';

export function preparedFormPayload(plan: PreparedForm, storageOrigin: string) {
  const urls = new Map(plan.assets.map(item => [reference(item),
    `${storageOrigin}/storage/v1/object/authenticated/rm-documentos/${nativeMediaStoragePath({
      workshopOrigin: plan.target.workshop, submission: plan.protocol, asset: item.id, mime: item.mime,
    })}`]));
  const apply = (value: unknown) => typeof value === 'string' ? urls.get(value) ?? value : value;
  const key = answerList(plan);
  return { ...plan.payload, [key]: (plan.payload[key] as Record<string, unknown>[]).map(answer => ({ ...answer,
    ...(Array.isArray(answer.fotos_urls) ? { fotos_urls: answer.fotos_urls.map(apply) } : {}),
    ...('assinatura_url' in answer ? { assinatura_url: apply(answer.assinatura_url) } : {}),
  })) };
}

const ticketDigest = (ticket: string) => createHash('sha256').update(ticket).digest('hex');
export function issueFormAssetReceipt(ticket: string, id: string) {
  return sealSso({ ticket: ticketDigest(ticket), id }, 'operation-form-asset');
}

export function checksFormAssets(plan: PreparedForm, ticket: string, receipts: string[]) {
  if (plan.assets.length !== receipts.length) return false;
  const digest = ticketDigest(ticket);
  const expected = new Set(plan.assets.map(asset => asset.id));
  return receipts.every(value => {
    try {
      const receipt = z.object({ ticket: z.string(), id: uuid }).parse(openSso(value, 'operation-form-asset'));
      return receipt.ticket === digest && expected.delete(receipt.id);
    } catch { return false; }
  });
}

const confirmed = z.object({
  registro_formulario_id: uuid, confirmacao: z.object({ projeto_id: uuid }),
  codigo: z.union([z.number(), z.string()]).optional(), codigo_text: z.string().nullish(),
  respostas_corrigidas: z.number().int().positive().optional(), pendentes_revisao: z.number().int().nonnegative().optional(),
  novo_status: z.enum(['em_an_lise', 'direcionado', 'concluido']).optional(),
});
export function confirmedEvidenceForm(plan: PreparedForm, value: unknown) {
  const result = confirmed.safeParse(value);
  if (!result.success || result.data.confirmacao.projeto_id !== plan.target.project) return null;
  const { registro_formulario_id: id, codigo, codigo_text, respostas_corrigidas, pendentes_revisao, novo_status } = result.data;
  const code = codigo_text || (codigo != null ? String(codigo).padStart(4, '0') : null);
  if (plan.target.record
    ? id !== plan.target.record || respostas_corrigidas !== plan.count || pendentes_revisao === undefined
      || (pendentes_revisao ? novo_status !== 'direcionado' : !['em_an_lise', 'concluido'].includes(novo_status ?? ''))
    : !code || novo_status === 'direcionado') return null;
  return { id, protocol: plan.protocol, code, pending: pendentes_revisao ?? 0, status: novo_status ?? 'em_an_lise' };
}
