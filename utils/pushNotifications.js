// Expo push registration for students and parents.
//
// The device's Expo push token is stored server-side (register_push_token,
// migration …0008) against the signed-in admission number, so transport alerts
// sent by the gps-ingest function reach both the student and the parent.
// Push needs a development or store build: Expo Go and simulators are skipped.
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import supabase from '../app/supabase';

export const TRANSPORT_CHANNEL = 'transport';

let registeredToken = null;

// Show transport alerts as banners even while the app is open.
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/** Ask for permission, get the Expo push token and save it. Returns the token or null. */
export async function registerForPushNotifications() {
  if (Platform.OS === 'web' || !Device.isDevice) return null;

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(TRANSPORT_CHANNEL, {
      name: 'Bus alerts',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
    });
  }

  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') {
    ({ status } = await Notifications.requestPermissionsAsync());
  }
  if (status !== 'granted') return null;

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('EAS projectId missing from app config');

  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: Platform.OS });
  if (error) throw error;
  registeredToken = token;
  return token;
}

/** Stop alerts to this device. Call before supabase.auth.signOut(). Never throws. */
export async function unregisterPushNotifications() {
  if (Platform.OS === 'web') return;
  try {
    let token = registeredToken;
    if (!token && Device.isDevice) {
      const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
      if (projectId) token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    }
    if (token) await supabase.rpc('unregister_push_token', { p_token: token });
  } catch (error) {
    console.warn('Push unregister failed:', error?.message || error);
  } finally {
    registeredToken = null;
  }
}
