const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;


const config = getDefaultConfig(projectRoot);

// The iOS app is standalone; do not watch removed desktop source paths.
config.watchFolders = [];

// Resolve node_modules from mobile/ only
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];

// Block platform-specific packages that should never resolve in RN
config.resolver.blockList = [
  /src\/common\/storage\.ts$/, // Uses @office-ai/platform storage
  /src\/common\/slash\//, // Slash command internals
  /@office-ai\/platform/,
];



module.exports = config;
