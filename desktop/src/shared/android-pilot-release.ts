export const androidPilotRelease = {
  version: '1.2.43',
  build: 46,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.43-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38880360,
  sha256: '6d57c31a200ccf9ae31115cede1918ca73f8b034456687e1cc5af1d3a96f49be',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
