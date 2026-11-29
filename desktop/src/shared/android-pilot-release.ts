export const androidPilotRelease = {
  version: '1.2.34',
  build: 37,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.34-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38838940,
  sha256: '52abcc55bd4b3d986d74e86d71e94c0327363ab909f97a7848936c70e5236d6c',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
