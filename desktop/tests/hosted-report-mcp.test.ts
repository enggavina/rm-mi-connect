import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { GET, POST } from '../src/app/mcp/relatorios/route';
import { hostedAuthorize, hostedOAuthMetadata, hostedToken } from '../src/server/reports/hosted-mcp-auth';
import { hostedReportServer } from '../src/server/reports/hosted-mcp-tools';

const origin = 'https://reports.example.test';
const resource = origin + '/mcp/relatorios';
const callback = 'https://assistant.example.test/oauth/callback';
const parameters = new URLSearchParams({ response_type: 'code', client_id: 'test-client', redirect_uri: callback,
  state: 'test-state', resource, code_challenge_method: 'S256', code_challenge: 'A'.repeat(43) });

async function isolated(run: () => Promise<void>) {
  const env = { EM_REPORTS_ENABLED: 'true', EM_PROJECT_REPORTS_ENABLED: 'true', EM_PROJECT_REPORT_JOBS_ENABLED: 'true', EM_REPORTS_MCP_ENABLED: 'true',
    EM_SSO_ENABLED: 'true', EM_REPORTS_HOSTED_ENABLED: 'true', EM_PUBLIC_ORIGIN: origin,
    EM_CORPORATE_SUPABASE_URL: 'https://kxoriwvzmxhatzqcgnht.supabase.co', EM_CORPORATE_APP_SLUG: 'em',
    EM_CORPORATE_PUBLISHABLE_KEY: 'sb_publishable_test_key', EM_REPORTS_OAUTH_CLIENTS: JSON.stringify([
      { id: 'test-client', label: 'Test Assistant', redirectUris: [callback] },
    ]) };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  try { await run(); }
  finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('hosted reports publish discovery and require an OAuth grant and the registered origin', () => isolated(async () => {
  assert.equal((await hostedOAuthMetadata('resource').json()).resource, resource);
  assert.deepEqual((await hostedOAuthMetadata('issuer').json()).code_challenge_methods_supported, ['S256']);
  const response = await GET(new Request(resource));
  assert.equal(response.status, 401);
  assert.match(response.headers.get('www-authenticate')!, /oauth-protected-resource\/mcp\/relatorios/);
  assert.equal((await POST(new Request(resource, { method: 'POST', headers: { Origin: 'https://another.example.test' } }))).status, 403);
  assert.equal((await GET(new Request(resource, { headers: { Authorization: 'Bearer ' + 'A'.repeat(80) } }))).status, 401);
}));

test('hosted OAuth rejects an altered redirect, absent PKCE and browser token exchanges', () => isolated(async () => {
  const query = new URLSearchParams(parameters);
  query.set('redirect_uri', callback + '/other');
  const redirected = await hostedAuthorize(new Request(resource + '/oauth/authorize?' + query));
  assert.equal(redirected.status, 401);
  assert.equal(redirected.headers.get('location'), null);
  query.set('redirect_uri', callback);
  query.delete('code_challenge');
  assert.equal((await hostedAuthorize(new Request(resource + '/oauth/authorize?' + query))).status, 400);
  assert.equal((await hostedToken(new Request(resource + '/oauth/token', { method: 'POST',
    headers: { Origin: origin }, body: new URLSearchParams({ client_id: 'test-client' }) }))).status, 403);
}));

test('Streamable HTTP exposes the Word tools and explicit write confirmations', () => isolated(async () => {
  // Initialization and tools/list do not touch the user's workshop data.
  const signal = new AbortController().signal;
  async function rpc(body: object) {
    const server = hostedReportServer({} as Parameters<typeof hostedReportServer>[0], signal);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(new Request(resource, { method: 'POST',
        headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('mcp-session-id'), null);
      return await response.json();
    } finally { await server.close(); }
  }
  const initialize = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25',
    capabilities: {}, clientInfo: { name: 'integration', version: '1.0.0' } } });
  assert.equal(initialize.result.serverInfo.name, 'em-relatorios');
  const listed = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = new Map<string, { inputSchema: { required?: string[] }; annotations?: { readOnlyHint?: boolean } }>(
    listed.result.tools.map((tool: { name: string }) => [tool.name, tool]));
  for (const name of ['listar_modelos', 'cadastrar_modelo', 'mapear_campos', 'gerar_previa', 'gerar_relatorio', 'historico_relatorios',
    'baixar_exemplo_formulario', 'validar_modelo_formulario', 'importar_modelo_formulario']) {
    assert.ok(tools.has(name), name);
  }
  assert.equal(tools.get('conferir_emissao_os')?.annotations?.readOnlyHint, true);
  assert.equal(tools.get('sugerir_vinculos_word')?.annotations?.readOnlyHint, true);
  assert.equal(tools.get('consultar_projeto')?.annotations?.readOnlyHint, true);
  assert.equal(tools.get('consultar_fila_celula')?.annotations?.readOnlyHint, true);
  assert.ok(tools.get('publicar_modelo')?.inputSchema.required?.includes('confirmar_publicacao'));
  assert.ok(tools.get('enviar_pdf')?.inputSchema.required?.includes('confirmar_envio'));
}));
