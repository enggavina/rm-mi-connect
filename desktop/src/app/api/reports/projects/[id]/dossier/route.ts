import { z } from 'zod';
import { ReportCatalogError } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { dossierSelectionSchema, getDossierSources, resolveDossierSelection } from '@/server/reports/project-dossier-data';
import { composeProjectDossier, DossierPdfError } from '@/server/reports/project-dossier-pdf';
import { projectReportErrorResponse, requireProjectReports, validateProjectReportWorkshop } from '@/server/reports/project-report-data';
import { canIssueProjectReports, projectDossierJobOperation, projectDossiersEnabled, reportJobSchema } from '@/server/reports/project-report-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const command = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('check'), selection: dossierSelectionSchema }).strict(),
  z.object({ operation: z.literal('issue'), selection: dossierSelectionSchema, requestId: uuid, digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

async function authorize(context: { params: Promise<{ id: string }> }) {
  if (!projectDossiersEnabled()) throw new ReportCatalogError(404, 'Dossiês indisponíveis.');
  const access = await requireProjectReports();
  const project = uuid.safeParse((await context.params).id);
  if (!project.success) throw new ReportCatalogError(404, 'OS indisponível.');
  if (!canIssueProjectReports(access)) throw new ReportCatalogError(403, 'Seu perfil permite consultar os dossiês já publicados.');
  return { access, project: project.data };
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { access, project } = await authorize(context);
    return Response.json(await getDossierSources(access, project), { headers });
  } catch (error) { return projectReportErrorResponse(error); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { access, project } = await authorize(context);
    const parsed = command.safeParse(await readReportJson(request));
    if (!parsed.success) throw new ReportCatalogError(400, 'Confira a seleção de documentos do dossiê.');
    const input = parsed.data;
    if (input.operation === 'issue') {
      const existing = await projectDossierJobOperation(access, project, 'find', { requestId: input.requestId, digest: input.digest });
      if (existing) return Response.json({ job: reportJobSchema.parse(existing) }, { status: 202, headers });
    }
    const data = await resolveDossierSelection(access, project, input.selection, request.signal);
    if (input.operation === 'issue') {
      if (data.pending.length || data.digest !== input.digest) {
        throw new ReportCatalogError(409, 'As fontes mudaram ou ficaram indisponíveis. Confira a composição novamente.');
      }
      const job = await projectDossierJobOperation(access, project, 'enqueue', {
        requestId: input.requestId, digest: data.digest, selection: input.selection, manifest: data.manifest, projectVersion: data.cover.updated_at,
      }, data.workshop);
      return Response.json({ job: reportJobSchema.parse(job) }, { status: 202, headers });
    }
    const pending = [...data.pending];
    let index: Awaited<ReturnType<typeof composeProjectDossier>>['index'] = [];
    let totalPages: number | null = null;
    if (!pending.length) {
      try {
        const draft = await composeProjectDossier({ os: data.cover.os || project, workshop: data.cover.workshop,
          client: data.cover.client || 'Cliente não informado', equipment: data.cover.equipment || 'Equipamento não informado',
          date: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }), revision: 1 }, data.parts);
        index = draft.index;
        totalPages = draft.totalPages;
      } catch (error) {
        if (!(error instanceof DossierPdfError)) throw error;
        const item = data.parts.find(item => item.id === error.itemId);
        const origin = data.manifest.find(entry => `${entry.source}:${entry.id}` === item?.id);
        if (!origin) throw new ReportCatalogError(422, 'A composição excede os limites do dossiê. Reduza a seleção.');
        pending.push({ id: origin.id, source: origin.source, title: origin.title,
          message: error.reason === 'limit' ? 'O arquivo excede o limite da composição.' : 'O PDF ou a imagem está ilegível.' });
      }
    }
    await validateProjectReportWorkshop(access, project, data.workshop);
    return Response.json({ digest: pending.length ? null : data.digest, pending, index, totalPages }, { headers });
  } catch (error) { return projectReportErrorResponse(error); }
}
