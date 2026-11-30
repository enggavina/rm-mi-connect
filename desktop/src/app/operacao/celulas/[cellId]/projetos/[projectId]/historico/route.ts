import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserProjectApprovals } from '@/server/operation/session';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const status = { session: 401, forbidden: 403, unavailable: 503, missing: 404 };

export async function GET(_request: Request, { params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) return Response.json({ status: 'missing' }, { status: 404, headers });
  const result = await loadBrowserProjectApprovals(path.data);
  return result.status === 'ok'
    ? Response.json(result.data, { headers })
    : Response.json({ status: result.status }, { status: status[result.status], headers });
}
