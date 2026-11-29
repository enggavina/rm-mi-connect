import { getWebUser } from '@/server/web/auth';
import { handleProjectLiveVersion } from '@/server/web/project-live-data';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleProjectLiveVersion(request, id, { getWebUser });
}
