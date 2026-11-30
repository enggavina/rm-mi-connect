import { processOperationForm } from '@/server/operation/http';

export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ phase: string }> }) {
  return processOperationForm(request, (await params).phase);
}
