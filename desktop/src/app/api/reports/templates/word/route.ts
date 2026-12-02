import { z } from 'zod';
import { reportAuthoringSchema, reportTemplateDetailSchema } from '@/server/reports/authoring';
import { ReportCatalogError } from '@/server/reports/catalog';
import { reportCatalogOperation } from '@/server/reports/catalog';
import { readReportJson } from '@/server/reports/http';
import { reportMcpCommand, wordEquipmentTypes, wordRecordSelection } from '@/server/reports/mcp';
import { portalWordHeaders, portalWordParse, portalWordUuid, requirePortalWordSession } from '@/server/reports/portal-word-reports';
import { projectReportErrorResponse } from '@/server/reports/project-report-data';
import { createWordDraft, generateHostedWord, newWordUpload, publishRenderedWord, uploadWordDraft,
  wordDraft, wordGenerationReference, wordRevision, wordUpload, wordVersion } from '@/server/reports/word-report-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const selection = { model: portalWordUuid, revision: wordRevision };
const pilot = { ...selection, os: z.string().trim().min(1).max(80), types: wordEquipmentTypes };
const inputSchema = z.discriminatedUnion('operation', [
  newWordUpload.extend({ operation: z.literal('create') }),
  wordUpload.extend({ operation: z.literal('upload') }),
  z.object({ operation: z.literal('suggest'), ...selection, next_form: portalWordUuid.optional(), previous_form: portalWordUuid.optional() }).strict(),
  z.object({ operation: z.literal('map'), ...selection, links: z.record(z.string().max(100), z.unknown()) }).strict(),
  z.object({ operation: z.literal('configure_sources'), ...selection,
    source_revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), authoring: reportAuthoringSchema }).strict(),
  z.object({ operation: z.literal('preview_sources'), ...pilot }).strict(),
  z.object({ operation: z.literal('preview'), ...pilot, ...wordRecordSelection }).strict(),
  z.object({ operation: z.literal('publish'), ...selection, generation: wordGenerationReference,
    types: z.array(portalWordUuid).min(1).max(100), confirm: z.literal(true) }).strict(),
]);
const draft = z.object({ draft: wordDraft.nullable() });

export async function GET(request: Request) {
  try {
    const session = await requirePortalWordSession(true);
    const params = new URL(request.url).searchParams;
    const model = portalWordParse(portalWordUuid, params.get('modelo'), 'Selecione um modelo de relatório.');
    const result = draft.parse(await reportMcpCommand(session, { action: 'draft', model }, request.signal, true));
    const version = portalWordParse(wordVersion.optional(), params.has('fonte') ? Number(params.get('fonte')) : undefined, 'Selecione a versão das fontes.');
    const sources = version !== undefined
      ? await reportMcpCommand(session, { action: 'em_model', model, version }, request.signal, true) : null;
    return Response.json({ ...result, fontes: sources }, { headers: portalWordHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const session = await requirePortalWordSession(true);
    const body = portalWordParse(inputSchema, await readReportJson(request, 16 * 1024 * 1024 + 8192),
      'Confira os dados do modelo e o arquivo Word.');
    const { signal } = request;
    let result: unknown;
    switch (body.operation) {
      case 'create': {
        const { operation, ...upload } = body;
        result = await createWordDraft(session, upload, signal);
        break;
      }
      case 'upload': {
        const { operation, ...upload } = body;
        result = await uploadWordDraft(session, upload, signal);
        break;
      }
      case 'suggest': {
        const { operation, ...selection } = body;
        result = await reportMcpCommand(session, { action: 'word_suggestions', ...selection }, signal, true);
        break;
      }
      case 'map': {
        const { draft: current } = draft.parse(await reportMcpCommand(session, { action: 'draft', model: body.model }, signal, true));
        if (!current || current.revision !== body.revision) throw new ReportCatalogError(409, 'O rascunho mudou. Abra a revisão atual.');
        if (!Object.keys(body.links).length || Object.keys(body.links).some(key => !current.spec.fields.includes(key))) {
          throw new ReportCatalogError(400, 'Selecione as tags para salvar.');
        }
        result = draft.parse(await reportMcpCommand(session, { action: 'save', model: body.model,
          revision: body.revision, source_version: current.source_version,
          spec: { ...current.spec, mapping: { ...current.spec.mapping, ...body.links } } }, signal, true));
        break;
      }
      case 'configure_sources': {
        const { draft: current } = draft.parse(await reportMcpCommand(session, { action: 'draft', model: body.model }, signal, true));
        if (!current || current.revision !== body.revision) throw new ReportCatalogError(409, 'O rascunho Word mudou. Abra a revisão atual.');
        const detail = reportTemplateDetailSchema.parse(await reportCatalogOperation(session.access.sso, 'detail',
          { id: body.model }, session.context.workshop.code));
        const saved = z.object({ revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).parse(
          await reportMcpCommand(session, { action: 'em_catalog_write', command: { operation: 'save', id: body.model,
            title: detail.title, revision: body.source_revision, draft: body.authoring } }, signal, true));
        const { version } = z.object({ version: wordVersion }).parse(await reportMcpCommand(session, { action: 'em_catalog_write',
          command: { operation: 'publish', id: body.model, revision: saved.revision } }, signal, true));
        const fields = new Set(body.authoring.bindings.map(binding => binding.field));
        const links = Object.fromEntries(Object.entries(current.spec.mapping)
          .filter(([, link]) => link === null || (typeof link === 'object' && link && 'field' in link
            && typeof link.field === 'string' && fields.has(link.field))));
        result = draft.parse(await reportMcpCommand(session, { action: 'save', model: body.model,
          revision: body.revision, source_version: version, spec: { ...current.spec, mapping: links } }, signal, true));
        break;
      }
      case 'preview_sources':
      case 'preview': {
        const { project } = z.object({ project: portalWordUuid }).parse(
          await reportMcpCommand(session, { action: 'project', os: body.os }, signal, true));
        result = body.operation === 'preview_sources'
          ? await reportMcpCommand(session, { action: 'draft_sources', project, model: body.model, revision: body.revision, types: body.types }, signal, true)
          : await generateHostedWord(session, { project, model: body.model, record: body.record, records: body.records, types: body.types },
            body.revision, true, signal, `/api/reports/projects/${project}/word`);
        break;
      }
      case 'publish':
        result = await publishRenderedWord(session, body, signal);
        break;
    }
    return Response.json(result, { headers: portalWordHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}
