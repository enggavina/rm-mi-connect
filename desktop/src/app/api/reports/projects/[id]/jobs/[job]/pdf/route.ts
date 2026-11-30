import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { projectReportErrorResponse, requireProjectReports } from '@/server/reports/project-report-data';
import { projectReportJobOperation, reportJobSchema, reportJobsEnabled } from '@/server/reports/project-report-jobs';
import { signProjectReport } from '@/server/web/project-dossier-storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const params = z.object({ id: uuid, job: uuid });

export async function GET(_request: Request, context: { params: Promise<{ id: string; job: string }> }) {
  try {
    if (!reportJobsEnabled()) throw new ReportCatalogError(404, 'PDF indisponível.');
    const access = await requireProjectReports();
    const parsed = params.safeParse(await context.params);
    if (!parsed.success) throw new ReportCatalogError(404, 'PDF indisponível.');
    const { id: project, job: jobId } = parsed.data;
    const data = reportJobSchema.extend({ object_path: z.string() }).parse(await projectReportJobOperation(access, project, 'download', { jobId }));
    if (data.document_id !== jobId || data.object_path !== `web-reports/${project}/${jobId}.pdf`) {
      throw new ReportCatalogError(404, 'PDF indisponível nesta OS.');
    }
    const signed = await signProjectReport(project, jobId);
    if (!signed) throw new ReportCatalogError(503, 'Não foi possível abrir o PDF agora.');
    return new Response(null, { status: 303, headers: { Location: signed, 'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return projectReportErrorResponse(error); }
}
