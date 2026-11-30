import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserFrontPhoto } from '@/server/operation/session';

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const status = { session: 401, forbidden: 403, unavailable: 503, missing: 404 };

export async function GET(request: Request, { params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  const path = projectActivityPath.safeParse(await params);
  if (!path.success) return new Response(null, { status: 404, headers });
  const result = await loadBrowserFrontPhoto(path.data, new URL(request.url).searchParams.get('original') !== '1');
  return result.status === 'ok'
    ? new Response(null, { status: 303, headers: { ...headers, Location: result.data } })
    : new Response(null, { status: status[result.status], headers });
}
