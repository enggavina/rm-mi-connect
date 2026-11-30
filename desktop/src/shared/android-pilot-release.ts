export const androidPilotRelease = {
  version: '1.2.36',
  build: 39,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.36-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38862512,
  sha256: '5ad6c22b765a5f919efd0911c85fcdb05fe3fce0dee2e64aec629b7bf6e8df1f',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
