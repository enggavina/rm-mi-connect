export const androidPilotRelease = {
  version: '1.2.35',
  build: 38,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.35-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38839016,
  sha256: '61fc448c402db35f48125f8445a44530c29629fa0f7ecbcb0b90c8a9f83ce6cf',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
