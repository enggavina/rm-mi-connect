import { catalogErrorResponse, reportCatalogAccess, ReportCatalogError } from '@/server/reports/catalog';
import { reportAuthoringSchema } from '@/server/reports/authoring';
import { readReportJson } from '@/server/reports/http';
import { renderReportPdf } from '@/server/reports/pdf';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const access = await reportCatalogAccess();
    await readSsoWorkshopContext(access);
    const parsed = reportAuthoringSchema.safeParse(await readReportJson(request));
    if (!parsed.success) throw new ReportCatalogError(400, 'Confira os blocos e os vínculos da prévia.');
    const checklistLabels = Object.fromEntries(parsed.data.bindings.flatMap(binding =>
      binding.kind === 'measurements' && binding.checklistRows
        ? [[binding.field, binding.checklistRows.map(row => [row.label, '', ''])]]
        : []));
    let pdf: Uint8Array;
    try { pdf = await renderReportPdf(parsed.data.definition, checklistLabels); }
    catch { throw new ReportCatalogError(422, 'Não foi possível gerar a prévia. Confira o layout.'); }
    return new Response(new Uint8Array(pdf), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="previa.pdf"', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return catalogErrorResponse(error); }
}
