import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { fixedOriginPost, SSO_HEADERS } from '@/app/auth/sso/handlers';
import { getWebUser } from '@/server/web/auth';
import { hasWebCapability } from '@/server/web/auth-policy';
import { readSsoWebAccessByHash, readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { opaqueToken, openSso, sealSso, tokenHash } from '@/server/web/sso-crypto';
import { corporateSettings } from '@/server/web/sso-policy';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';
import { reportJobsEnabled } from './project-report-jobs';
import type { ReportAccess } from './project-report-data';

export const mcpHeaders = { ...SSO_HEADERS, 'X-Content-Type-Options': 'nosniff' };
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const pairParameters = z.object({
  challenge: secret, state: secret, port: z.coerce.number().int().min(1024).max(65535),
}).strict();
export const reportMcpScope = z.object({ hash: digest, subject: z.uuid(), workshop: z.uuid() });
const scope = reportMcpScope;
const permission = scope.extend({ purpose: z.literal('access'), expires: z.number().int() });
const pairGrant = scope.extend({ purpose: z.literal('pair'), challenge: secret, expires: z.number().int() });

export function requireMcpEnabled() {
  if (!reportJobsEnabled() || process.env.EM_SSO_ENABLED !== 'true' || process.env.EM_REPORTS_MCP_ENABLED === 'false') {
    throw new ReportCatalogError(404, 'MCP de Relatórios indisponível.');
  }
}

const reject = () => new ReportCatalogError(401, 'Conecte o MCP à sua sessão Microsoft do EM.');

export function reportAccess(access: Awaited<ReturnType<typeof readSsoWebAccessByHash>>): ReportAccess {
  if (access.state !== 'authenticated' || !access.sso) throw reject();
  if (!hasWebCapability(access, 'em.portal.read') || !hasWebCapability(access, 'em.projects.read')
    || !hasWebCapability(access, 'em.documents.read')) {
    throw new ReportCatalogError(403, 'Acesso a relatórios indisponível para esta conta.');
  }
  return { ...access, sso: access.sso };
}

function html(content: string, port?: number) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="referrer" content="same-origin"><title>Conectar aos Relatórios do EM</title><main><h1>Conectar aos Relatórios do EM</h1>${content}</main></html>`, {
    headers: { ...mcpHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        + (port ? ` http://127.0.0.1:${port}` : '') },
  });
}

export async function pairPage(request: Request) {
  const config = corporateSettings();
  if (!config) throw reject();
  if (request.method === 'POST' && !fixedOriginPost(request, config.publicOrigin)) {
    throw new ReportCatalogError(403, 'Origem não autorizada.');
  }
  const parameters = new URL(request.url).searchParams;
  if (parameters.size !== 3) throw new ReportCatalogError(400, 'Pedido de conexão inválido.');
  const parsed = pairParameters.safeParse(Object.fromEntries(parameters));
  if (!parsed.success) throw new ReportCatalogError(400, 'Pedido de conexão inválido.');
  const { challenge, state, port } = parsed.data;
  const access = await getWebUser();
  if (!access?.sso) {
    return html('<p><a href="/login" target="_blank" rel="noopener">Entre no EM com sua conta Microsoft</a>. Volte aqui e atualize esta página.</p>');
  }
  const user = reportAccess({ state: 'authenticated', ...access });
  if (request.method === 'GET') {
    return html('<p>Confirme somente se você acabou de solicitar a conexão neste computador.</p>'
      + `<form method="post" action="/api/reports/mcp?challenge=${challenge}&amp;state=${state}&amp;port=${port}">`
      + '<button type="submit">Autorizar relatórios</button></form>', port);
  }
  const context = await readSsoWorkshopContext(user.sso);
  const code = opaqueToken();
  const expires = Date.now() + 90_000;
  const contents = { purpose: 'pair', hash: user.sso.sessionHash, subject: user.sso.subject,
    workshop: context.workshop.id, challenge, expires };
  const result = await reportDatabase().rpc('rm_sso_flow_put_v1', { p_hash: tokenHash(code),
    p_ciphertext: sealSso(contents, 'reports-mcp'), p_expires_at: new Date(expires).toISOString() });
  if (result.error) throw new ReportCatalogError(503, 'Não foi possível confirmar a conexão.');
  const callback = new URL(`http://127.0.0.1:${port}/em-report-mcp`);
  callback.search = new URLSearchParams({ code, state }).toString();
  return new Response(null, { status: 303, headers: { ...mcpHeaders, Location: callback.href } });
}

export async function exchangeMcpGrant(raw: unknown) {
  const body = z.object({ code: secret, verifier: secret }).strict().safeParse(raw);
  if (!body.success) throw reject();
  const key = tokenHash(body.data.code);
  const db = reportDatabase();
  const saved = await db.rpc('rm_sso_flow_get_v1', { p_hash: key });
  if (saved.error || typeof saved.data !== 'string') throw reject();
  const grant = openGrant(saved.data, pairGrant);
  const challenge = createHash('sha256').update(body.data.verifier).digest('base64url');
  if (grant.expires <= Date.now() || !timingSafeEqual(Buffer.from(challenge), Buffer.from(grant.challenge))) throw reject();
  const taken = await db.rpc('rm_sso_flow_take_v1', { p_hash: key });
  if (taken.error || taken.data !== saved.data) throw reject();
  await checkScope(grant);
  const expires = Date.now() + 60 * 60_000;
  return { token: sealSso({ ...scope.parse(grant), purpose: 'access', expires }, 'reports-mcp') };
}

function openGrant<T>(value: string, schema: z.ZodType<T>): T {
  try { return schema.parse(openSso(value, 'reports-mcp')); }
  catch { throw reject(); }
}

export async function checkScope(grant: z.infer<typeof scope>) {
  const access = reportAccess(await readSsoWebAccessByHash(grant.hash));
  if (access.sso.subject !== grant.subject) throw reject();
  const context = await readSsoWorkshopContext(access.sso);
  if (context.workshop.id !== grant.workshop) throw reject();
  return { access, context };
}

export async function readMcpAccess(request: Request) {
  const bearer = /^Bearer ([A-Za-z0-9_.-]{60,1500})$/.exec(request.headers.get('authorization') ?? '');
  if (!bearer || request.headers.has('origin')) throw reject();
  const grant = openGrant(bearer[1], permission);
  if (grant.expires <= Date.now()) throw reject();
  return checkScope(grant);
}

export async function mcpBody(request: Request, limit: number): Promise<unknown> {
  if (!request.body || request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
    throw new ReportCatalogError(415, 'Envie os dados em JSON.');
  }
  if (Number(request.headers.get('content-length')) > limit) throw new ReportCatalogError(413, 'Arquivo excede o limite.');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new ReportCatalogError(413, 'Arquivo excede o limite.');
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch (error) {
    if (error instanceof ReportCatalogError) throw error;
    throw new ReportCatalogError(400, 'Dados inválidos.');
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
