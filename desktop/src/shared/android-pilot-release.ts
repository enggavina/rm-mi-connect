export const androidPilotRelease = {
  version: '1.2.42',
  build: 45,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.42-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38876076,
  sha256: '1834a70d7f648947d07353f9b2790c6e68fc2b3ea7ec40abcab7482e8297497d',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
