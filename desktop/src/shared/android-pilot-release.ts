export const androidPilotRelease = {
  version: '1.2.31',
  build: 34,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.31-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38747548,
  sha256: '528bbd98dac282294b01a17ff0f9000b34253c5149b97d7d4eaf5207686257b6',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
