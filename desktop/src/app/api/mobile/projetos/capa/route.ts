import { saveNativeProjectCover } from '@/server/operation/project-cache';
import { setNativeProjectCover } from '@/server/operation/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return saveNativeProjectCover(request, setNativeProjectCover);
}
