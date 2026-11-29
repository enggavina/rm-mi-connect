export const androidPilotRelease = {
  version: '1.2.32',
  build: 35,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.32-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38755352,
  sha256: '3cfc4358ecd38bd93638566d4035574e05251e6d8c74db9476adf8fa50b04293',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
