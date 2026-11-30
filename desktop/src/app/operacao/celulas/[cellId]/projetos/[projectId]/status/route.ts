import { readOperationCellStatus, submitOperationCellStatus } from '@/server/operation/http';

type Context = { params: Promise<{ cellId: string; projectId: string }> };

export async function GET(request: Request, { params }: Context) {
  return readOperationCellStatus(request, await params);
}

export async function POST(request: Request, { params }: Context) {
  return submitOperationCellStatus(request, await params);
}
