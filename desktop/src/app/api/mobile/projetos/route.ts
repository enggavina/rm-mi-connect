import { readNativeProjectCache } from '@/server/operation/project-cache';
import { loadNativeProjectCache } from '@/server/operation/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return readNativeProjectCache(request, {
    enabled: process.env.EM_NATIVE_PROJECT_CACHE !== 'false', load: loadNativeProjectCache,
  });
}
