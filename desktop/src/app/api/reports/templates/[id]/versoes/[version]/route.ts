import { z } from 'zod';
import { reportAuthoringSchema } from '@/server/reports/authoring';
import { catalogErrorResponse, reportCatalogAccess, reportCatalogOperation, ReportCatalogError } from '@/server/reports/catalog';
import { renderReportPdf } from '@/server/reports/pdf';

export const runtime = 'nodejs';

export async function GET(_request: Request, context: { params: Promise<{ id: string; version: string }> }) {
  try {
    const access = await reportCatalogAccess();
    const parsed = z.object({ id: z.string().uuid(), version: z.string().regex(/^[1-9][0-9]{0,8}$/).transform(Number) }).safeParse(await context.params);
    if (!parsed.success) throw new ReportCatalogError(400, 'Versão inválida.');
    const snapshot = reportAuthoringSchema.parse(await reportCatalogOperation(access, 'version', parsed.data));
    const pdf = await renderReportPdf(snapshot.definition);
    return new Response(new Uint8Array(pdf), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="modelo.pdf"', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return catalogErrorResponse(error); }
}
