import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { projectReportErrorResponse, requireProjectReports } from '@/server/reports/project-report-data';
import { getProjectReportReceipt, reportJobsEnabled } from '@/server/reports/project-report-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const params = z.object({ id: uuid, job: uuid });

export async function GET(_request: Request, context: { params: Promise<{ id: string; job: string }> }) {
  try {
    if (!reportJobsEnabled()) throw new ReportCatalogError(404, 'Comprovante de fontes indisponível.');
    const access = await requireProjectReports();
    const parsed = params.safeParse(await context.params);
    if (!parsed.success) throw new ReportCatalogError(404, 'Comprovante de fontes indisponível.');
    const { id: project, job } = parsed.data;
    const receipt = await getProjectReportReceipt(access, project, job);
    return new Response(JSON.stringify(receipt, null, 2) + '\n', { headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="fontes-em-${job}.json"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (error) { return projectReportErrorResponse(error); }
}
