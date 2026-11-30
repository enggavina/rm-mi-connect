import { readOperationStageApprovals, submitOperationStageApproval } from '@/server/operation/http';

type Selection = { cellId: string; projectId: string };

export async function GET(_request: Request, { params }: { params: Promise<Selection> }) {
  return readOperationStageApprovals(await params);
}

export async function POST(request: Request, { params }: { params: Promise<Selection> }) {
  return submitOperationStageApproval(request, await params);
}
