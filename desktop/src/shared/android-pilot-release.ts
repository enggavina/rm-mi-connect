export const androidPilotRelease = {
  version: '1.2.41',
  build: 44,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.41-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38872288,
  sha256: '505d9246cc7ee3a917e6a1edec0f4c0594f1eb5a10c3f52153b69fb1768760d0',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
