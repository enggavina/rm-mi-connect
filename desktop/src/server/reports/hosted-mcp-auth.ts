import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { fixedOriginPost } from '@/app/auth/sso/handlers';
import { getWebUser } from '@/server/web/auth';
import { readSsoWorkshopContext } from '@/server/web/sso-bridge';
import { opaqueToken, openSso, sealSso, tokenHash } from '@/server/web/sso-crypto';
import { CorporateAuthError, corporateSettings } from '@/server/web/sso-policy';
import { ReportCatalogError } from './catalog';
import { reportDatabase } from './database';
import { checkScope, mcpHeaders, reportAccess, reportMcpScope, requireMcpEnabled } from './mcp-auth';

const resourcePath = '/mcp/relatorios';
const authorizationPath = `${resourcePath}/oauth/authorize`;
const tokenPath = `${resourcePath}/oauth/token`;
const metadataPath = `/.well-known/oauth-protected-resource${resourcePath}`;
const scope = 'em.reports';
const oauthCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const secretHash = z.string().regex(/^[a-f0-9]{64}$/);
const clientSchema = z.object({
  id: z.string().min(1).max(200), label: z.string().regex(/^[\p{L}\p{N} ()-]{1,80}$/u),
  redirectUris: z.array(z.url().refine(value => {
    const uri = new URL(value);
    return uri.protocol === 'https:' && !uri.username && !uri.password && !uri.hash && !uri.search;
  })).min(1).max(5),
  secretSha256: secretHash.optional(),
}).strict();
type Client = z.infer<typeof clientSchema>;

const authorizeInput = z.object({ client_id: z.string(), redirect_uri: z.url(), response_type: z.literal('code'),
  code_challenge: oauthCode, code_challenge_method: z.literal('S256'), state: z.string().max(512).optional(),
  resource: z.string().optional(), scope: z.string().max(100).optional(),
}).strict();
const browserRequest = authorizeInput.extend({ purpose: z.literal('hosted-consent'), expires: z.number().int() });
const codeGrant = reportMcpScope.extend({ purpose: z.literal('hosted-code'), client: z.string(), resource: z.string(),
  redirect: z.string(), challenge: oauthCode, expires: z.number().int() });
const refreshGrant = reportMcpScope.extend({ purpose: z.literal('hosted-refresh'), client: z.string(), resource: z.string(), expires: z.number().int() });
const accessGrant = refreshGrant.extend({ purpose: z.literal('hosted-access') });
const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const equalHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

class OAuthError extends Error {
  constructor(readonly error: string, readonly status = 400) { super(error); }
}

export function hostedReportSettings() {
  requireMcpEnabled();
  if (process.env.EM_REPORTS_HOSTED_ENABLED !== 'true') throw new ReportCatalogError(404, 'MCP hospedado indisponível.');
  const settings = corporateSettings();
  if (!settings) throw new ReportCatalogError(404, 'MCP hospedado indisponível.');
  const clients = z.array(clientSchema).min(1).max(10).parse(JSON.parse(process.env.EM_REPORTS_OAUTH_CLIENTS ?? '[]'));
  if (new Set(clients.map(client => client.id)).size !== clients.length) throw new Error('OAuth clients overlap');
  return { origin: settings.publicOrigin, resource: settings.publicOrigin + resourcePath, clients };
}

export function hostedOAuthMetadata(kind: 'resource' | 'issuer') {
  try {
    const { origin, resource } = hostedReportSettings();
    return Response.json(kind === 'resource' ? { resource, authorization_servers: [origin],
      scopes_supported: [scope], bearer_methods_supported: ['header'], resource_name: 'Relatórios do EM' }
      : { issuer: origin, authorization_endpoint: origin + authorizationPath, token_endpoint: origin + tokenPath,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        scopes_supported: [scope, 'offline_access'] }, { headers: mcpHeaders });
  } catch (error) { return hostedOAuthFailure(error); }
}

function open<T>(value: string, schema: z.ZodType<T>) {
  try { return schema.parse(openSso(value, 'reports-mcp')); }
  catch { throw new OAuthError('invalid_grant'); }
}

async function saveGrant(grant: { expires: number }) {
  const secret = opaqueToken();
  const result = await reportDatabase().rpc('rm_sso_flow_put_v1', { p_hash: tokenHash(secret),
    p_ciphertext: sealSso(grant, 'reports-mcp'), p_expires_at: new Date(grant.expires).toISOString() });
  if (result.error) throw new OAuthError('temporarily_unavailable', 503);
  return secret;
}

async function getGrant<T extends { expires: number }>(secret: string, schema: z.ZodType<T>) {
  const hash = tokenHash(oauthCode.parse(secret));
  const db = reportDatabase();
  const { data, error } = await db.rpc('rm_sso_flow_get_v1', { p_hash: hash });
  if (error || typeof data !== 'string') throw new OAuthError('invalid_grant');
  const grant = open(data, schema);
  if (grant.expires <= Date.now()) throw new OAuthError('invalid_grant');
  return { grant, consume: async () => {
    const consumed = await db.rpc('rm_sso_flow_take_v1', { p_hash: hash });
    if (consumed.error || consumed.data !== data) throw new OAuthError('invalid_grant');
  } };
}

async function form(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded' || !request.body
    || Number(request.headers.get('content-length')) > 8192) throw new OAuthError('invalid_request');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 8192) throw new OAuthError('invalid_request');
      chunks.push(value);
    }
  } finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
  return uniqueParameters(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
}

function uniqueParameters(parameters: URLSearchParams) {
  const pairs = Object.fromEntries(parameters);
  if (parameters.size !== Object.keys(pairs).length) throw new OAuthError('invalid_request');
  return pairs;
}

function allowClient(clients: Client[], id: string | undefined, redirect?: string) {
  const client = clients.find(item => item.id === id);
  if (!client || (redirect !== undefined && !client.redirectUris.includes(redirect))) throw new OAuthError('invalid_client', 401);
  return client;
}

function attestClient(request: Request, parameters: Record<string, string>, clients: Client[]) {
  const header = request.headers.get('authorization');
  let id = parameters.client_id;
  let secret = parameters.client_secret;
  if (header) {
    const encoded = /^Basic ([A-Za-z0-9+/=]{4,1500})$/i.exec(header)?.[1];
    if (!encoded || id || secret) throw new OAuthError('invalid_client', 401);
    const pair = Buffer.from(encoded, 'base64').toString('utf8');
    const split = pair.indexOf(':');
    if (split < 1) throw new OAuthError('invalid_client', 401);
    try {
      id = decodeURIComponent(pair.slice(0, split));
      secret = decodeURIComponent(pair.slice(split + 1));
    } catch { throw new OAuthError('invalid_client', 401); }
  }
  const client = allowClient(clients, id);
  if (client.secretSha256 ? !secret || !equalHash(client.secretSha256, createHash('sha256').update(secret).digest('hex')) : secret !== undefined) {
    throw new OAuthError('invalid_client', 401);
  }
  return client;
}

function consentHtml(contents: string) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Relatórios do EM</title><main><h1>Relatórios do EM</h1>${contents}</main></html>`, {
    headers: { ...mcpHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" },
  });
}

export async function hostedAuthorize(request: Request) {
  try {
    const settings = hostedReportSettings();
    if (request.url.length > 4000) throw new OAuthError('invalid_request');
    const posting = request.method === 'POST';
    if (posting && !fixedOriginPost(request, settings.origin)) throw new OAuthError('access_denied', 403);
    const parsed = posting ? open((await form(request)).consent, browserRequest)
      : authorizeInput.parse(uniqueParameters(new URL(request.url).searchParams));
    if ('expires' in parsed && Number(parsed.expires) <= Date.now()) throw new OAuthError('invalid_request');
    const client = allowClient(settings.clients, parsed.client_id, parsed.redirect_uri);
    if (parsed.resource && parsed.resource !== settings.resource) throw new OAuthError('invalid_target');
    if (parsed.scope && parsed.scope.split(/\s+/).some(value => value !== scope && value !== 'offline_access')) throw new OAuthError('invalid_scope');
    const user = await getWebUser();
    if (!user?.sso) return consentHtml('<p><a href="/login" target="_blank" rel="noopener">Entre no EM com Microsoft</a>. Volte a esta página e atualize.</p>');
    const access = reportAccess({ state: 'authenticated', ...user });
    if (!posting) {
      const consent = sealSso({ ...parsed, purpose: 'hosted-consent', expires: Date.now() + 8 * 60_000 }, 'reports-mcp');
      return consentHtml(`<p>Autorize ${client.label} a usar as ferramentas de relatório com as permissões da sua conta.</p>`
        + `<form action="${authorizationPath}" method="post"><input type="hidden" name="consent" value="${consent}">`
        + '<button type="submit">Autorizar relatórios</button></form>');
    }
    const workshop = await readSsoWorkshopContext(access.sso);
    const code = await saveGrant(codeGrant.parse({ purpose: 'hosted-code', hash: access.sso.sessionHash,
      subject: access.sso.subject, workshop: workshop.workshop.id, client: client.id, resource: settings.resource,
      redirect: parsed.redirect_uri, challenge: parsed.code_challenge, expires: Date.now() + 90_000 }));
    const callback = new URL(parsed.redirect_uri);
    callback.searchParams.set('code', code);
    if (parsed.state) callback.searchParams.set('state', parsed.state);
    return new Response(null, { status: 303, headers: { ...mcpHeaders, Location: callback.href } });
  } catch (error) { return hostedOAuthFailure(error); }
}

export async function hostedToken(request: Request) {
  try {
    const settings = hostedReportSettings();
    if (request.headers.has('origin')) throw new OAuthError('access_denied', 403);
    const params = await form(request);
    const client = attestClient(request, params, settings.clients);
    if (params.resource && params.resource !== settings.resource) throw new OAuthError('invalid_target');
    if (params.scope && params.scope.split(/\s+/).some(value => value !== scope && value !== 'offline_access')) throw new OAuthError('invalid_scope');
    const item = params.grant_type === 'authorization_code' ? await getGrant(params.code, codeGrant)
      : params.grant_type === 'refresh_token' ? await getGrant(params.refresh_token, refreshGrant) : null;
    if (!item) throw new OAuthError('unsupported_grant_type');
    const { grant } = item;
    if (grant.client !== client.id || grant.resource !== settings.resource) throw new OAuthError('invalid_grant');
    if (grant.purpose === 'hosted-code' && (params.redirect_uri !== grant.redirect || !equalHash(grant.challenge,
      createHash('sha256').update(verifier.parse(params.code_verifier)).digest('base64url')))) throw new OAuthError('invalid_grant');
    try { await checkScope(grant); }
    catch (error) {
      if ((error instanceof CorporateAuthError || error instanceof ReportCatalogError) && error.status < 500) throw new OAuthError('invalid_grant');
      throw error;
    }
    await item.consume();
    const common = { ...reportMcpScope.parse(grant), client: client.id, resource: settings.resource };
    const expires = 5 * 60;
    const access = sealSso(accessGrant.parse({ ...common, purpose: 'hosted-access', expires: Date.now() + expires * 1000 }), 'reports-mcp');
    const refresh = await saveGrant(refreshGrant.parse({ ...common, purpose: 'hosted-refresh', expires: Date.now() + 9 * 60_000 }));
    return Response.json({ token_type: 'Bearer', access_token: access, refresh_token: refresh, scope, expires_in: expires }, { headers: mcpHeaders });
  } catch (error) { return hostedOAuthFailure(error); }
}

export async function hostedAccess(request: Request) {
  const settings = hostedReportSettings();
  if (request.headers.has('origin') && request.headers.get('origin') !== settings.origin) throw new ReportCatalogError(403, 'Origem não autorizada.');
  const bearer = /^Bearer ([A-Za-z0-9_.-]{60,1500})$/.exec(request.headers.get('authorization') ?? '');
  if (!bearer) throw new ReportCatalogError(401, 'Autorize a conexão ao EM.');
  let grant: z.infer<typeof accessGrant>;
  try { grant = open(bearer[1], accessGrant); } catch { throw new ReportCatalogError(401, 'Autorização inválida.'); }
  if (grant.expires <= Date.now() || grant.resource !== settings.resource || !settings.clients.some(client => client.id === grant.client)) {
    throw new ReportCatalogError(401, 'Autorize a conexão ao EM.');
  }
  return checkScope(grant);
}

export function hostedChallenge() {
  return `Bearer resource_metadata="${hostedReportSettings().origin}${metadataPath}", scope="${scope}"`;
}

function hostedOAuthFailure(error: unknown) {
  const status = error instanceof OAuthError || error instanceof ReportCatalogError ? error.status : error instanceof z.ZodError ? 400 : 503;
  return Response.json({ error: error instanceof OAuthError ? error.error : status === 400 ? 'invalid_request'
    : status === 401 || status === 403 ? 'access_denied' : status === 404 ? 'not_found' : 'temporarily_unavailable' }, { status, headers: mcpHeaders });
}
