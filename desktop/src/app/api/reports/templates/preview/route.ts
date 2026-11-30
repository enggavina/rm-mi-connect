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
    const tableLabels = new Map<string, string[][]>();
    for (const binding of parsed.data.bindings) {
      if (binding.kind !== 'measurements') continue;
      if (binding.checklistRows) tableLabels.set(binding.field, binding.checklistRows.map(row => [row.label, '', '']));
      if (binding.formRows) tableLabels.set(binding.field, binding.formRows.map(row => row.map(cell => typeof cell === 'string' ? cell : '')));
    }
    let pdf: Uint8Array;
    try { pdf = await renderReportPdf(parsed.data.definition, Object.fromEntries(tableLabels)); }
    catch { throw new ReportCatalogError(422, 'Não foi possível gerar a prévia. Confira o layout.'); }
    return new Response(new Uint8Array(pdf), { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="previa.pdf"', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return catalogErrorResponse(error); }
}
