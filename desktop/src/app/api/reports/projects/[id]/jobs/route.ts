import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { getProjectReportSnapshot, projectReportErrorResponse, requireProjectReports } from '@/server/reports/project-report-data';
import { canIssueProjectReports, projectReportJobOperation, reportJobSchema, reportJobsEnabled } from '@/server/reports/project-report-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const historyQuery = z.object({
  before: z.string().datetime({ offset: true }).optional(), beforeId: uuid.optional(), registro: uuid.optional(),
}).strict().refine(query => (query.before === undefined) === (query.beforeId === undefined));
const command = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('issue'), modelId: uuid, requestId: uuid, digest: z.string().regex(/^[a-f0-9]{64}$/),
    recordId: uuid.optional() }).strict(),
  z.object({ operation: z.literal('retry'), jobId: uuid, recordId: uuid.optional() }).strict(),
]);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

async function authorize(context: { params: Promise<{ id: string }> }) {
  if (!reportJobsEnabled()) throw new ReportCatalogError(404, 'Emissão de relatórios indisponível.');
  const access = await requireProjectReports();
  const project = uuid.safeParse((await context.params).id);
  if (!project.success) throw new ReportCatalogError(404, 'OS indisponível.');
  return { access, project: project.data };
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { access, project } = await authorize(context);
    const search = new URL(request.url).searchParams;
    const params = Object.fromEntries(search);
    const query = historyQuery.safeParse(params);
    if (!query.success || Object.keys(params).length !== search.size) {
      throw new ReportCatalogError(400, 'Confira a página do histórico solicitada.');
    }
    const { registro, ...cursor } = query.data;
    const rows = z.array(reportJobSchema).max(51).parse(await projectReportJobOperation(access, project, 'list',
      { ...cursor, ...(registro ? { recordId: registro } : {}) }));
    const jobs = rows.slice(0, 50);
    const last = jobs.at(-1);
    return Response.json({ jobs, next: last && rows.length > 50 ? { before: last.created_at, beforeId: last.id } : null }, { headers });
  } catch (error) { return projectReportErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { access, project } = await authorize(context);
    if (!canIssueProjectReports(access)) throw new ReportCatalogError(403, 'Seu perfil permite consultar os relatórios da OS.');
    const parsed = command.safeParse(await readReportJson(request));
    if (!parsed.success) throw new ReportCatalogError(400, 'Confira o pedido de emissão.');
    if (parsed.data.operation === 'retry') {
      const { jobId, recordId } = parsed.data;
      const job = reportJobSchema.parse(await projectReportJobOperation(access, project, 'retry', { jobId, recordId }));
      return Response.json({ job }, { status: 202, headers });
    }
    const { modelId, requestId, digest, recordId } = parsed.data;
    const identity = { modelId, requestId, digest };
    const existing = await projectReportJobOperation(access, project, 'find', identity);
    if (existing) return Response.json({ job: reportJobSchema.parse(existing) }, { status: 202, headers });
    const snapshot = await getProjectReportSnapshot(access, project, modelId, request.signal, recordId);
    if (snapshot.digest !== digest) throw new ReportCatalogError(409, 'As fontes mudaram. Confira novamente antes de emitir.');
    if (snapshot.checks.some(item => item.state === 'blocked')) throw new ReportCatalogError(422, 'Resolva as pendências obrigatórias antes de emitir.');
    const job = reportJobSchema.parse(await projectReportJobOperation(access, project, 'enqueue', {
      ...identity, version: snapshot.model.version, sources: snapshot.references, values: snapshot.values,
    }, snapshot.workshop));
    return Response.json({ job }, { status: 202, headers });
  } catch (error) { return projectReportErrorResponse(error); }
}
