import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { projectReportErrorResponse, requireProjectReports } from '@/server/reports/project-report-data';
import { acceptProjectReport, reportJobsEnabled } from '@/server/reports/project-report-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const params = z.object({ id: uuid, job: uuid });
const payload = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string; job: string }> }) {
  try {
    if (!reportJobsEnabled()) throw new ReportCatalogError(404, 'Aceite técnico indisponível.');
    const access = await requireProjectReports();
    const parsed = params.safeParse(await context.params);
    if (!parsed.success) throw new ReportCatalogError(404, 'Emissão indisponível nesta OS.');
    const body = payload.safeParse(await readReportJson(request));
    if (!body.success) throw new ReportCatalogError(400, 'Confira a identificação da revisão.');
    const job = await acceptProjectReport(access, parsed.data.id, parsed.data.job, body.data.sha256);
    return Response.json({ job }, { headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return projectReportErrorResponse(error); }
}
