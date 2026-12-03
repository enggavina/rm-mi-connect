import { z } from 'zod';
import { operatorToken, readOperationText } from '@/server/operation/policy';
import { loadNativeFormHistory } from '@/server/operation/session';
import { WorkshopContextError } from '@/server/web/workshop-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const inputSchema = z.object({
  operatorToken, cellId: z.uuid(), projectId: z.uuid(),
  query: z.union([
    z.strictObject({ recordId: z.uuid() }),
    z.strictObject({
      page: z.number().int().min(1).max(10000), search: z.string().max(120).optional(),
      cellFilter: z.uuid().optional(), responsible: z.string().max(120).optional(),
      from: z.iso.date().optional(), until: z.iso.date().optional(),
      status: z.enum(['em_an_lise','aprovado','concluido','direcionado','reprovado','nulo']).optional(),
      sort: z.enum(['latest','title']),
    }).refine(query => !query.from || !query.until || query.from <= query.until),
  ]),
}).strict();
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-EM-Project-Cache': 'v1' };

export async function POST(request: Request) {
  const sendError = (status: number) => Response.json({ error: 'Histórico de formulários indisponível.' }, { status, headers });
  const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{50,2800})$/i)?.[1];
  if (!bearer) return sendError(401);
  if (process.env.EM_NATIVE_PROJECT_CACHE === 'false') return sendError(503);
  let input: z.infer<typeof inputSchema>;
  try {
    input = inputSchema.parse(JSON.parse(await readOperationText(request, /^application\/json(?:\s*;|$)/i, 4096) ?? 'null'));
  } catch { return sendError(400); }
  try {
    const { data, error } = await loadNativeFormHistory(bearer, input.operatorToken, input.cellId, input.projectId, input.query);
    if (error) return sendError(error.code === '28000' ? 401 : error.code === '42501' ? 403 : error.code === 'PT413' ? 413 : 503);
    return data ? Response.json(data, { headers }) : sendError(404);
  } catch (error) {
    return sendError(error instanceof WorkshopContextError && [401, 403].includes(error.status) ? error.status : 503);
  }
}
