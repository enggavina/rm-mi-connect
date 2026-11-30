import { submitOperationComment } from '@/server/operation/http';

export async function POST(request: Request, { params }: { params: Promise<{ cellId: string; projectId: string }> }) {
  return submitOperationComment(request, await params);
}
