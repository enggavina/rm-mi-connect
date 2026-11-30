import type { FormRecordPath } from '@/server/operation/form-records';
import { submitOperationFormRevision } from '@/server/operation/http';

export async function POST(request: Request, { params }: { params: Promise<FormRecordPath> }) {
  return submitOperationFormRevision(request, await params);
}
