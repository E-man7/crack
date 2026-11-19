// metro.config.js
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Web: our RefreshControl adds a refresh button where phones have pull-to-refresh.
const WEB_REFRESH_CONTROL = path.resolve(__dirname, 'components/ui/WebRefreshControl.web.js');
const isRnwRefreshControl = (file) =>
  /[\\/]react-native-web[\\/]dist[\\/](cjs[\\/])?exports[\\/]RefreshControl[\\/]index\.js$/.test(file);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Block react-native-maps on web entirely
  if (platform === 'web' && moduleName === 'react-native-maps') {
    return {
      filePath: path.resolve(__dirname, 'mocks/react-native-maps.js'),
      type: 'sourceFile',
    };
  }
  const resolved = context.resolveRequest(context, moduleName, platform);
  // Every route to react-native-web's RefreshControl (the 'react-native'
  // export and FlatList's internal one) lands on the replacement.
  if (platform === 'web' && resolved?.type === 'sourceFile' && isRnwRefreshControl(resolved.filePath)) {
    return { type: 'sourceFile', filePath: WEB_REFRESH_CONTROL };
  }
  return resolved;
};

module.exports = config;