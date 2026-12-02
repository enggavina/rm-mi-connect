import { z } from 'zod';
import { hasWebCapability } from '@/server/web/auth-policy';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { ReportCatalogError } from './catalog';
import { mcpHeaders } from './mcp-auth';
import { requireProjectReports } from './project-report-data';
import { reportJobsEnabled } from './project-report-jobs';
import type { ReportWordSession } from './mcp';

export const portalWordHeaders = { ...mcpHeaders, 'Cache-Control': 'private, no-store' };
export const portalWordUuid = z.uuid().transform(value => value.toLowerCase());

export function portalWordParse<T>(schema: z.ZodType<T>, payload: unknown, message: string): T {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ReportCatalogError(400, message);
  return parsed.data;
}

export async function requirePortalWordSession(manage = false): Promise<ReportWordSession> {
  if (!reportJobsEnabled()) throw new ReportCatalogError(404, 'Relatórios Word indisponíveis.');
  const access = await requireProjectReports();
  if (manage && (access.profile.perfil !== 'administrador' || !hasWebCapability(access, 'em.form_templates.manage'))) {
    throw new ReportCatalogError(403, 'Seu perfil não pode gerenciar modelos.');
  }
  return { access, context: await readSsoWorkshopContext(access.sso) };
}
