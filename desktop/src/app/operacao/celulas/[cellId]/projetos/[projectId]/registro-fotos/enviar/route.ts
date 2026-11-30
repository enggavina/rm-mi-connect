import { submitOperationPhoto } from '@/server/operation/http';

export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  return submitOperationPhoto(request, await params);
}
