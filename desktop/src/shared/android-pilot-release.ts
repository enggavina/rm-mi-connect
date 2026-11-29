export const androidPilotRelease = {
  version: '1.2.30',
  build: 33,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.30-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38741060,
  sha256: 'ce70f8cb32c102f7750512b222073a52fe7b890cf3f8a0c124f7042ea147aaaf',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
