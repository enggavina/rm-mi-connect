export const androidPilotRelease = {
  version: '1.2.38',
  build: 41,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.38-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38868464,
  sha256: 'a10838c529d03a02db1c48d70fe626d763204e214e1b08ba4e5ac8a963f05b5d',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
