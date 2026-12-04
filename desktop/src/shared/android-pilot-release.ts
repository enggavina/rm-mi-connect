export const androidPilotRelease = {
  version: '1.2.49',
  build: 52,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.49-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38964560,
  sha256: '7ab88a14cb48ffc0c0667769f2632437dccd8ad6f9b7fbff8f6ac3855ad59551',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
