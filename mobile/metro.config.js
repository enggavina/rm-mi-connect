const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const config = getDefaultConfig(__dirname);
// Bound native CI/Gradle bundling as well as CLI export; Expo otherwise uses half
// the host CPU count and can exhaust memory alongside the Kotlin/C++ workers.
config.maxWorkers = 2;
config.watchFolders = [
  path.resolve(__dirname, '..', 'rm-mobile-supabase'),
  path.resolve(__dirname, '..', 'desktop', 'src', 'shared'),
];
// Expo inlines public flags. Keep transforms from different release scopes apart.
const workshopFlags = Object.keys(process.env)
  .filter(name => name.startsWith('EXPO_PUBLIC_EM_') && process.env[name] === 'true')
  .sort();
config.cacheVersion = `${config.cacheVersion ?? ''}|${workshopFlags.join(',')}`;
module.exports = config;
