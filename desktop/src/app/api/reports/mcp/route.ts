import { ReportCatalogError } from '@/server/reports/catalog';
import { reportMcpCommand, reportMcpBodyLimit } from '@/server/reports/mcp';
import { exchangeMcpGrant, mcpBody, mcpHeaders, pairPage, readMcpAccess, requireMcpEnabled } from '@/server/reports/mcp-auth';
import { projectReportErrorResponse } from '@/server/reports/project-report-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    requireMcpEnabled();
    if (!new URL(request.url).search) throw new ReportCatalogError(401, 'Conecte o MCP à sua sessão Microsoft do EM.');
    return await pairPage(request);
  } catch (error) { return projectReportErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    requireMcpEnabled();
    const parameters = new URL(request.url).searchParams;
    if (parameters.size === 1 && parameters.get('exchange') === '') {
      if (request.headers.has('origin')) throw new ReportCatalogError(403, 'Origem não autorizada.');
      return Response.json(await exchangeMcpGrant(await mcpBody(request, 2048)), { headers: mcpHeaders });
    }
    if (parameters.size) return await pairPage(request);
    const session = await readMcpAccess(request);
    const result = await reportMcpCommand(session, await mcpBody(request, reportMcpBodyLimit), request.signal);
    return result instanceof Response ? result : Response.json(result, { headers: mcpHeaders });
  } catch (error) { return projectReportErrorResponse(error); }
}
