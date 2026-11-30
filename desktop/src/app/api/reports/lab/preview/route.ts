import { sameOriginPost } from '@/server/web/auth-policy';
import { maxReportDefinitionBytes, reportDefinitionSchema } from '@/server/reports/definition';
import { labHeaders, reportLabAccess, reportLabConfig } from '@/server/reports/lab';
import { renderReportPdf } from '@/server/reports/pdf';

export const runtime = 'nodejs';

function error(status: number, message: string) {
  return Response.json({ error: message }, { status, headers: labHeaders });
}

export async function POST(request: Request) {
  if (!reportLabConfig()) return error(404, 'Página indisponível.');
  if (!sameOriginPost(request.headers.get('origin'), request.headers.get('host'))) return error(403, 'Origem não autorizada.');
  const access = await reportLabAccess();
  if (!access.ok) return error(access.status, 'Prévia indisponível para esta sessão.');
  const size = Number(request.headers.get('content-length'));
  if (!Number.isInteger(size) || size <= 0 || size > maxReportDefinitionBytes) return error(413, 'Modelo excede o limite da prévia.');
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') return error(415, 'Envie uma definição JSON.');

  let definition;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw) > maxReportDefinitionBytes) return error(413, 'Modelo excede o limite da prévia.');
    definition = reportDefinitionSchema.safeParse(JSON.parse(raw));
  } catch {
    return error(400, 'Definição de relatório inválida.');
  }
  if (!definition.success) return error(400, 'Definição de relatório inválida.');

  try {
    const pdf = await renderReportPdf(definition.data);
    return new Response(new Uint8Array(pdf), {
      headers: { ...labHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="previa.pdf"' },
    });
  } catch {
    return error(422, 'Não foi possível gerar a prévia. Confira o layout e os dados do modelo.');
  }
}
