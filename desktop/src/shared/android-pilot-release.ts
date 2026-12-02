export const androidPilotRelease = {
  version: '1.2.44',
  build: 47,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.44-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38882388,
  sha256: '5d3afba6dcbe48dbf11f15c06492d466ddaf9984ef84b2d0a29559b3a1ce627e',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
