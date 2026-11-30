import { cookies } from 'next/headers';
import { switchOperationOperator } from '@/server/operation/http';
import { OPERATION_COOKIE } from '@/server/operation/policy';

export async function POST(request: Request) {
  return switchOperationOperator(request, (await cookies()).get(OPERATION_COOKIE)?.value);
}
