import { openReceivingPhoto } from '@/server/mail/receiving-photo-link';
import { resolveReceivingEmailPhoto } from '@/server/operation/session';
import { signNativeWorkshopDocument } from '@/server/web/project-dossier-storage';

export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return openReceivingPhoto(token, {
    storageOrigin: process.env.SUPABASE_URL?.trim() ?? '',
    lookup: value => resolveReceivingEmailPhoto(value, 'invoice'),
    sign: signNativeWorkshopDocument,
  });
}
