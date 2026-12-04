import { z } from 'zod';
import { operatorToken, readOperationText } from '@/server/operation/policy';
import { sendNativeInspectionDraft } from '@/server/operation/session';
import { inspectionConflictReason } from '@/server/operation/inspection-conflict';
import { WorkshopContextError } from '@/server/web/workshop-context';

const date = z.iso.datetime({ offset: true });
const nullableText = z.string().max(64_000).nullable().optional();
const answer = z.object({ questao_id: z.uuid(), indice: z.number(), enunciado: z.string().max(16_000), tipo: z.string().max(40),
  dimensoes: nullableText, tag: nullableText, resposta: nullableText, itens: z.array(z.string().max(4_000)).max(1_000).optional(),
  itens_questoes_ids: z.array(z.uuid()).max(1_000).optional(), fotos_urls: z.array(z.string().max(1_024)).max(30).optional(), assinatura_url: nullableText,
  date_inicio: nullableText, data_fim: nullableText, hora: nullableText, is_na: z.boolean().optional() }).strict();
const changes = z.discriminatedUnion('action', [z.object({ action: z.literal('read') }).strict(), z.object({
  action: z.literal('save'), draftId: z.uuid(), submissionId: z.uuid(), saveId: z.uuid(), expectedRevision: z.number().int().min(0).max(2147483646),
  startedAt: date, equipmentId: z.uuid().nullable(), answers: z.array(answer).max(1_000),
  modelStamp: z.object({ form: date, questions: z.record(z.uuid(), date), items: z.record(z.uuid(), date) }).strict(),
}).strict()]);
const schema = z.object({ operatorToken, workshopOrigin: z.uuid(),
  context: z.object({ projectId: z.uuid(), cellId: z.uuid(), formId: z.uuid() }).strict(), command: changes }).strict();
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const errors: Record<string, readonly [number, string]> = {
  '28000': [401, 'Identifique novamente o dispositivo e o operador.'],
  '42501': [403, 'O rascunho está indisponível para este operador e oficina.'],
  '22023': [422, 'Confira os dados do rascunho. A cópia local foi preservada.'],
  PT409: [409, 'O rascunho ou o catálogo mudou no servidor. A cópia local foi preservada.'],
};

function failure(code: string, reason?: string) {
  const [status, message] = Object.hasOwn(errors, code) ? errors[code] : [503, 'Não foi possível confirmar o rascunho no servidor.'];
  return Response.json({ code: status === 503 ? 'PT503' : code, message, ...(reason && { reason }) }, { status, headers });
}

export async function POST(request: Request) {
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{50,2800})$/i)?.[1];
  if (!bearer) return failure('28000');
  const raw = await readOperationText(request, /^application\/json(?:\s*;|$)/i, 1_160_000);
  let input: z.infer<typeof schema>;
  try { input = schema.parse(JSON.parse(raw ?? 'null')); }
  catch { return failure('22023'); }
  try {
    const result = await sendNativeInspectionDraft(bearer, input.operatorToken, input.workshopOrigin, input.context, input.command);
    return result.error ? failure(result.error.code, inspectionConflictReason(result.error)) : Response.json(result.data, { headers });
  } catch (error) {
    return failure(error instanceof WorkshopContextError && error.status === 401 ? '28000'
      : error instanceof WorkshopContextError && error.status === 403 ? '42501' : 'PT503');
  }
}
