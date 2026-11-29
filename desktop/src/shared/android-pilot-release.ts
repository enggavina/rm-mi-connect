export const androidPilotRelease = {
  version: '1.2.33',
  build: 36,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.33-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38779036,
  sha256: 'c6c8c0c9b606cceffa927b49a16f4fa16676b243a69458072bdfb891ecbb5bae',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
