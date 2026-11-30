import { z } from 'zod';
import { operationAssetResponse } from '@/server/operation/http';
import { readBrowserReceivingMedia } from '@/server/operation/session';

export const runtime = 'nodejs';

export async function GET(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  const draft = z.uuid().safeParse((await params).draftId);
  const slot = new URL(request.url).searchParams.get('item');
  if (!draft.success || !slot || slot.length > 150) return operationAssetResponse({ status: 'missing' });
  return operationAssetResponse(await readBrowserReceivingMedia(draft.data, slot));
}
