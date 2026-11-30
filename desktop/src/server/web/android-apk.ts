import { z } from 'zod';
import { androidPilotRelease } from '@/shared/android-pilot-release';

export const androidBuildCode = z.number().int().min(1).max(2_100_000_000);
export const androidApkRelease = z.object({
  version: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,3}$/),
  build: androidBuildCode,
  bytes: z.number().int().min(1).max(50 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
export type AndroidApkRelease = z.infer<typeof androidApkRelease>;

export function androidApkObject({ version, sha256 }: AndroidApkRelease) {
  const { bucket, platformOrigin } = androidPilotRelease;
  const file = `em-mi-electric-brasil-${version}-piloto.apk`;
  return { bucket, platformOrigin, file, key: `${version}/${sha256}/${file}` };
}

export function approvedAndroidApkDownload(location: string | null, release: AndroidApkRelease) {
  if (!location) return null;
  const { bucket, platformOrigin, file, key } = androidApkObject(release);
  const url = new URL(location);
  if (url.origin !== platformOrigin || url.username || url.password || url.hash
    || url.pathname !== `/storage/v1/object/sign/${bucket}/${key}`
    || url.searchParams.size !== 2 || !url.searchParams.get('token')
    || url.searchParams.get('download') !== file) return null;
  return url.href;
}
