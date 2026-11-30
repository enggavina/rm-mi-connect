import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

type AndroidUpdaterModule = {
  getInstallSourceAllowed(): boolean;
  openInstallSourceSettings(): Promise<void>;
  downloadUpdate(url: string, sha256: string, bytes: number, build: number, storageOrigin: string): Promise<void>;
  installDownloadedUpdate(sha256: string, build: number): Promise<void>;
  discardDownloadedUpdate(): Promise<void>;
};

export const AndroidUpdater = Platform.OS === 'android' && Number(Platform.Version) >= 26
  ? requireOptionalNativeModule<AndroidUpdaterModule>('EmAndroidUpdater')
  : null;
