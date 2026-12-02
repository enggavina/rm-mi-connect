export const androidPilotRelease = {
  version: '1.2.40',
  build: 43,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.40-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38871476,
  sha256: '1e4e570c0786e88c1cb636c208b51534ecef1c2e1f2e8fc643f6987f0a168f7c',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
