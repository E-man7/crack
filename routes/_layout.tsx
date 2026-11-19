// Expo Router root (routes/ is set as the router folder in app.json).
// Only real web addresses live in routes/; the app itself (screens, context,
// helpers) is in app/ and is reached through React Navigation from index.
//
// Must run before any screen calls Alert.alert (no-op on web otherwise).
import '../utils/alertPolyfill';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Stack } from 'expo-router';
import Toast from 'react-native-toast-message';

const RootLayout = () => {
  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" options={{ title: 'L-Track' }} />
        <Stack.Screen name="reset-password" options={{ title: 'Reset password · L-Track' }} />
      </Stack>
      {/* Single app-wide toast host; screens call Toast.show() without rendering their own. */}
      <Toast />
    </>
  );
};

export default RootLayout;
