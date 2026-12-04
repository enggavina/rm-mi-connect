export const androidPilotRelease = {
  version: '1.2.47',
  build: 50,
  bucket: 'rm-aplicativo-android',
  file: 'em-mi-electric-brasil-1.2.47-piloto.apk',
  mime: 'application/vnd.android.package-archive',
  platformOrigin: 'https://ellpxfbsrbhblyizvbbk.supabase.co',
  bytes: 38952116,
  sha256: 'e4218e5994caf563c55d52d85ba152b364c39ceb25a101bf93ea6b2ca7b004f9',
} as const;

export const androidPilotKey = `${androidPilotRelease.version}/${androidPilotRelease.sha256}/${androidPilotRelease.file}`;
