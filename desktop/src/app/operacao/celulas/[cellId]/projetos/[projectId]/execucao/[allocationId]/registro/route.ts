import { readOperationExecution, submitOperationExecution } from '@/server/operation/http';
import type { ExecutionPath } from '@/server/operation/project-execution';

export async function GET(_request: Request, { params }: { params: Promise<ExecutionPath> }) {
  return readOperationExecution(await params);
}

export async function POST(request: Request, { params }: { params: Promise<ExecutionPath> }) {
  return submitOperationExecution(request, await params);
}
