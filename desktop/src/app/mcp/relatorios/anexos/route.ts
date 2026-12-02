import { hostedAccess, hostedChallenge } from '@/server/reports/hosted-mcp-auth';
import { hostedWordUpload, saveHostedWordDraft } from '@/server/reports/hosted-mcp-tools';
import { mcpBody, mcpHeaders } from '@/server/reports/mcp-auth';
import { projectReportErrorResponse } from '@/server/reports/project-report-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const session = await hostedAccess(request);
    const body = hostedWordUpload.parse(await mcpBody(request, 16 * 1024 * 1024 + 8192));
    return Response.json(await saveHostedWordDraft(session, body, request.signal), { headers: mcpHeaders });
  } catch (error) {
    const response = projectReportErrorResponse(error);
    if (response.status === 401) response.headers.set('WWW-Authenticate', hostedChallenge());
    return response;
  }
}
