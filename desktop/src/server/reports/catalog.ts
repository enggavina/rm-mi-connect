import { z } from 'zod';
import { getWebUser } from '@/server/web/auth';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { WorkshopContextError } from '@/server/web/workshop-context';
import type { SsoContext } from '@/server/web/auth-policy';
import { reportDefinitionSchema } from './definition';
import { starterReport } from './starter-templates';
import { reportDatabase } from './database';
import { reportSourcesSchema, reportTemplateDetailSchema, reportTemplateSummarySchema,
  type ReportAuthoring, type ReportBinding, type ReportCatalogCommand } from './authoring';

export function reportCatalogEnabled() {
  return process.env.EM_REPORTS_ENABLED === 'true';
}

export class ReportCatalogError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function reportCatalogAccess() {
  if (!reportCatalogEnabled()) throw new ReportCatalogError(404, 'Página indisponível.');
  const session = await getWebUser(['em.portal.read', 'em.form_templates.manage']);
  if (!session) throw new ReportCatalogError(401, 'Entre novamente para abrir os modelos.');
  if (!session.sso || session.profile.perfil !== 'administrador') throw new ReportCatalogError(403, 'Acesso aos modelos não autorizado.');
  return session.sso;
}

type CatalogOperation = Exclude<ReportCatalogCommand['operation'], 'import'> | 'list' | 'detail' | 'version' | 'sources' | 'questions';
type CatalogContext = Awaited<ReturnType<typeof readSsoWorkshopContext>>;

async function queryReportCatalog(session: SsoContext, context: CatalogContext, operation: CatalogOperation, data: Record<string, unknown> = {}) {
  const result = await reportDatabase().rpc('rm_sso_report_templates_v1', {
    p_session_hash: session.sessionHash, p_context: context, p_operation: operation, p_data: data,
  });
  if (result.error) {
    switch (result.error.code) {
      case 'PT404': throw new ReportCatalogError(404, 'Modelo ou versão indisponível nesta oficina.');
      case '42501': throw new ReportCatalogError(403, 'A oficina atual não tem acesso a essa origem.');
      case 'PT409': case '23505': throw new ReportCatalogError(409, 'O modelo mudou. Reabra antes de continuar.');
      case '22023': case '23503': throw new ReportCatalogError(400, 'Confira os dados e vínculos do modelo.');
      default: throw new ReportCatalogError(503, 'O catálogo de relatórios está indisponível.');
    }
  }
  return result.data as unknown;
}

export async function reportCatalogOperation(session: SsoContext, operation: CatalogOperation, data: Record<string, unknown> = {}, expectedWorkshop?: string) {
  const context = await readSsoWorkshopContext(session);
  if (expectedWorkshop && context.workshop.code !== expectedWorkshop) {
    throw new ReportCatalogError(403, 'O rascunho pertence a outra oficina. Confira a oficina da sessão e o arquivo selecionado.');
  }
  return queryReportCatalog(session, context, operation, data);
}

export async function readReportCatalogPage(session: SsoContext, offset: number) {
  const context = await readSsoWorkshopContext(session);
  const result = await queryReportCatalog(session, context, 'list', { offset });
  return { models: z.array(reportTemplateSummarySchema).parse(result), workshopCode: context.workshop.code };
}

export async function readReportTemplateEditor(session: SsoContext, id: string) {
  const context = await readSsoWorkshopContext(session);
  const [model, sources] = await Promise.all([
    queryReportCatalog(session, context, 'detail', { id }).then(reportTemplateDetailSchema.parse),
    queryReportCatalog(session, context, 'sources').then(reportSourcesSchema.parse),
  ]);
  return { model, sources, workshopCode: context.workshop.code };
}

function initialDraft({ title, category, useStarter }: Extract<ReportCatalogCommand, { operation: 'create' }>): ReportAuthoring {
  if (useStarter && (category === 'peritagem' || category === 'fotos' || category === 'comparativo')) {
    const definition = starterReport(category);
    const titleBlock = definition.layout.schemas[0].find(block => block.name === 'titulo');
    if (titleBlock) titleBlock.content = title;
    const bindings: ReportBinding[] = (['ordem_servico', 'cliente', 'equipamento'] as const).map(key => ({
      field: key, key, kind: 'project', required: true,
    }));
    if (category === 'peritagem') {
      for (const key of ['fabricante_modelo', 'numero_serie', 'tensao_v', 'potencia_kw', 'escopo'] as const) {
        bindings.push({ field: key, key, kind: 'project', required: false });
      }
    } else if (category === 'fotos') {
      bindings.push({ field: 'fotos', kind: 'gallery', required: true, selectedOnly: true });
    } else {
      bindings.push({ field: 'comparativo', kind: 'comparison', beforeStage: 'Recebimento', afterStage: 'Expedição', required: true });
    }
    return { definition, bindings };
  }
  return { bindings: [], definition: reportDefinitionSchema.parse({ version: 1, conditions: [], layout: {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] }, schemas: [[]],
  } }) };
}

export function runReportCatalogCommand(session: SsoContext, command: ReportCatalogCommand, expectedWorkshop?: string) {
  if (command.operation === 'import') {
    const { id, title, category, draft, workshop } = command;
    if (expectedWorkshop && workshop !== expectedWorkshop) throw new ReportCatalogError(403, 'A oficina do rascunho foi alterada.');
    return reportCatalogOperation(session, 'create', { id, title, category, draft }, workshop);
  }
  const { operation, ...data } = command;
  return reportCatalogOperation(session, operation, command.operation === 'create'
    ? { ...data, draft: initialDraft(command) } : data, expectedWorkshop);
}

export function catalogErrorResponse(error: unknown) {
  if (error instanceof ReportCatalogError || error instanceof WorkshopContextError || error instanceof CorporateAuthError) {
    return Response.json({ error: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
  }
  return Response.json({ error: 'O catálogo de relatórios está indisponível.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
