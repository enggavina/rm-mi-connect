export const androidPilotRelease = {
  version: '1.2.48',
  build: 51,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.48-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38952728,
  sha256: '0dc98917e4be7df9a970e204f3847eb1a25d849abc1de9d11a898f7ac676c90f',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
