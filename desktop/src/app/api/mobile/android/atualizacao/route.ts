import { createAndroidUpdateService } from '@/server/operation/android-update-policy';
import { operationService } from '@/server/operation/session';
import { signAndroidApk } from '@/server/web/sso-bridge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const androidUpdate = createAndroidUpdateService({
  authorize: operationService.authorizeNativeOperation,
  sign: signAndroidApk,
  configuration: () => ({
    release: process.env.EM_ANDROID_UPDATE_RELEASE,
    targets: process.env.EM_ANDROID_UPDATE_TARGETS,
  }),
});

export const GET = androidUpdate.check;
export const POST = androidUpdate.download;
