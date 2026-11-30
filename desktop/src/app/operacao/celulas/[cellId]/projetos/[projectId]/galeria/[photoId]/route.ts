import { z } from 'zod';
import { projectActivityPath } from '@/server/operation/project-activity';
import { loadBrowserGalleryPhoto } from '@/server/operation/session';
import { operationAssetResponse } from '@/server/operation/http';

const selection = projectActivityPath.extend({ photoId: z.uuid() });

export async function GET(request: Request, { params }: { params: Promise<{ cellId: string; projectId: string; photoId: string }> }) {
  const path = selection.safeParse(await params);
  if (!path.success) return operationAssetResponse({ status: 'missing' });
  const { photoId, ...project } = path.data;
  const thumbnail = new URL(request.url).searchParams.get('original') !== '1';
  return operationAssetResponse(await loadBrowserGalleryPhoto(project, photoId.toLowerCase(), thumbnail));
}
