import { z } from 'zod';
import { hasWebCapability } from '@/server/web/auth-policy';
import { ReportCatalogError } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { reportMcpCommand, wordRecordSelection } from '@/server/reports/mcp';
import { portalWordHeaders, portalWordParse, portalWordUuid, requirePortalWordSession } from '@/server/reports/portal-word-reports';
import { projectReportErrorResponse } from '@/server/reports/project-report-data';
import { generateHostedWord, issueRenderedWord, signRenderedWord, wordGenerationReference, wordVersion } from '@/server/reports/word-report-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };
const selected = { model: portalWordUuid, version: wordVersion, ...wordRecordSelection };
const bodySchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('check'), ...selected }).strict(),
  z.object({ operation: z.literal('generate'), ...selected }).strict(),
  z.object({ operation: z.literal('issue'), generation: wordGenerationReference, confirm: z.literal(true) }).strict(),
]).refine(body => body.operation === 'issue' || !(body.record && body.records));
const list = z.object({ word: z.array(z.object({ template_id: portalWordUuid, version: wordVersion, title: z.string(),
  source_version: wordVersion, current_source: z.boolean() })) });
const occurrenceList = z.object({ occurrences: z.array(z.object({ id: portalWordUuid, cell_id: portalWordUuid, form_id: portalWordUuid,
  form_title: z.string().nullable(), cell_name: z.string().nullable(), status: z.string().nullable(),
  submitted_at: z.string().datetime({ offset: true }).nullable() })) });

async function getProject(context: Context) {
  const parsed = portalWordUuid.safeParse((await context.params).id);
  if (!parsed.success) throw new ReportCatalogError(404, 'OS indisponível.');
  return parsed.data;
}

export async function GET(request: Request, context: Context) {
  try {
    const session = await requirePortalWordSession();
    const project = await getProject(context);
    const query = new URL(request.url).searchParams;
    if (query.has('geracao')) {
      const format = portalWordParse(z.enum(['docx', 'pdf']), query.get('formato'), 'Selecione Word ou PDF.');
      const url = await signRenderedWord(session, query.get('geracao') ?? '', format, project, query.get('visualizar') === '1');
      return new Response(null, { status: 303, headers: { ...portalWordHeaders, Location: url } });
    }
    const record = portalWordParse(portalWordUuid.optional(), query.get('registro') ?? undefined, 'Confira o envio selecionado.');
    if (query.getAll('registro').length > 1) throw new ReportCatalogError(400, 'Confira o envio selecionado.');
    const catalog = list.parse(await reportMcpCommand(session, { action: 'list', project, record }, request.signal, true));
    const occurrences = hasWebCapability(session.access, 'em.forms.read')
      ? occurrenceList.parse(await reportMcpCommand(session, { action: 'submitted_occurrences', project }, request.signal, true))
      : { occurrences: [] };
    return Response.json({ ...catalog, ...occurrences }, { headers: portalWordHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const session = await requirePortalWordSession();
    const project = await getProject(context);
    const body = portalWordParse(bodySchema, await readReportJson(request), 'Confira o modelo e os envios selecionados.');
    if (body.operation === 'issue') {
      return Response.json(await issueRenderedWord(session, body.generation, request.signal, project), { headers: portalWordHeaders });
    }
    const { operation, ...selection } = body;
    const result = operation === 'check'
      ? await reportMcpCommand(session, { action: 'word_readiness', project, ...selection }, request.signal, true)
      : await generateHostedWord(session, { project, model: selection.model, record: selection.record, records: selection.records },
        selection.version, false, request.signal, `/api/reports/projects/${project}/word`);
    return Response.json(result, { headers: portalWordHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}
