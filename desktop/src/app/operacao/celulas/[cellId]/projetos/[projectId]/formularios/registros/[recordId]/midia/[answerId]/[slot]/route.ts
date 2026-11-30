import type { FormRecordPath } from '@/server/operation/form-records';
import { readOperationFormAnswerMedia } from '@/server/operation/http';

export async function GET(_request: Request, { params }: { params: Promise<FormRecordPath & { answerId: string; slot: string }> }) {
  return readOperationFormAnswerMedia(await params);
}
