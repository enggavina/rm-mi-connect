import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { hostedAccess, hostedChallenge } from '@/server/reports/hosted-mcp-auth';
import { hostedReportServer } from '@/server/reports/hosted-mcp-tools';
import { mcpBody, mcpHeaders } from '@/server/reports/mcp-auth';
import { projectReportErrorResponse } from '@/server/reports/project-report-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function authenticated(request: Request, call: (session: Awaited<ReturnType<typeof hostedAccess>>) => Promise<Response>) {
  try { return await call(await hostedAccess(request)); }
  catch (error) {
    const response = projectReportErrorResponse(error);
    if (response.status === 401) response.headers.set('WWW-Authenticate', hostedChallenge());
    return response;
  }
}

export function POST(request: Request) {
  return authenticated(request, async session => {
    const body = await mcpBody(request, 16 * 1024 * 1024 + 8192);
    const server = hostedReportServer(session, request.signal);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody: body });
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } finally { await server.close(); }
  });
}

export function GET(request: Request) {
  return authenticated(request, async () => new Response(null, { status: 405, headers: { ...mcpHeaders, Allow: 'POST' } }));
}

export const DELETE = GET;
