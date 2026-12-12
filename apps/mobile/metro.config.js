// Expo SDK 58 detects the pnpm monorepo; hoisted linking (.npmrc) covers TR-7.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
