import { processOperationReceiving } from '@/server/operation/http';

export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ phase: string }> }) {
  return processOperationReceiving(request, (await params).phase);
}
