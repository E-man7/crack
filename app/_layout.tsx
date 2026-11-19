// Must run before any screen calls Alert.alert (no-op on web otherwise).
import '../utils/alertPolyfill';
import 'mapbox-gl/dist/mapbox-gl.css';
import { Stack } from 'expo-router';
import Toast from 'react-native-toast-message';

const RootLayout = () => {
  return (
    <>
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
      </Stack>
      {/* Single app-wide toast host; screens call Toast.show() without rendering their own. */}
      <Toast />
    </>
  );
};

export default RootLayout;
