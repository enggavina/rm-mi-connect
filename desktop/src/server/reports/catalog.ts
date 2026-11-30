import { getWebUser } from '@/server/web/auth';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { CorporateAuthError } from '@/server/web/sso-policy';
import { WorkshopContextError } from '@/server/web/workshop-context';
import type { SsoContext } from '@/server/web/auth-policy';
import { reportDefinitionSchema } from './definition';
import { starterReport } from './starter-templates';
import { reportDatabase } from './database';
import type { ReportAuthoring, ReportBinding, ReportCatalogCommand } from './authoring';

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

export async function reportCatalogOperation(session: SsoContext, operation: ReportCatalogCommand['operation'] | 'list' | 'detail' | 'version' | 'sources' | 'questions', data: Record<string, unknown> = {}) {
  const context = await readSsoWorkshopContext(session);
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

export function runReportCatalogCommand(session: SsoContext, command: ReportCatalogCommand) {
  const { operation, ...data } = command;
  return reportCatalogOperation(session, operation, command.operation === 'create'
    ? { ...data, draft: initialDraft(command) } : data);
}

export function catalogErrorResponse(error: unknown) {
  if (error instanceof ReportCatalogError || error instanceof WorkshopContextError || error instanceof CorporateAuthError) {
    return Response.json({ error: error.message }, { status: error.status, headers: { 'Cache-Control': 'no-store' } });
  }
  return Response.json({ error: 'O catálogo de relatórios está indisponível.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}
