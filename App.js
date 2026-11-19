// App root (registered in index.js).
// Navigation and web addresses: app/AppNavigator.js + app/navigation/linking.js.
//
// Must run before any screen calls Alert.alert (no-op on web otherwise).
import './utils/alertPolyfill';
// Web: mouse wheel scrolls the sideways strips (chips, tabs, dates).
import './utils/webWheelScroll';
import 'mapbox-gl/dist/mapbox-gl.css';
import React from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import WebAlertHost from './components/ui/WebAlertHost';
import Landing from './app/index';

export default function App() {
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <Landing />
        {/* Single app-wide toast host; screens call Toast.show() without rendering their own. */}
        <Toast />
        {/* Web: draws Alert.alert dialogs (nothing on phones). */}
        <WebAlertHost />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
