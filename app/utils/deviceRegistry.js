import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Device from 'expo-device';
import supabase from '../supabase';

const INSTALL_ID_KEY = 'ltrack.install_id';

// crypto.randomUUID isn't guaranteed under Hermes.
const makeId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });

// One random id per app install, kept across launches. Device.osBuildId is the
// OS build, shared by every phone on that build, so it can't identify a device.
const getInstallId = async () => {
  try {
    const existing = await AsyncStorage.getItem(INSTALL_ID_KEY);
    if (existing) return existing;
    const id = makeId();
    await AsyncStorage.setItem(INSTALL_ID_KEY, id);
    return id;
  } catch {
    return makeId();
  }
};

/**
 * Records this device against the signed-in user. Never stores tokens. The
 * database keeps the newest 4 devices per user. Failures are logged only:
 * device bookkeeping must never block signing in.
 */
export const registerDevice = async (userId) => {
  try {
    const deviceId = await getInstallId();
    const { error } = await supabase.from('user_devices').upsert(
      {
        user_id: userId,
        device_id: deviceId,
        device_name: Device.modelName || [Device.brand, Device.modelName].filter(Boolean).join(' ') || Platform.OS,
        device_type: Device.osName || Platform.OS,
        last_login: new Date().toISOString(),
      },
      { onConflict: 'user_id,device_id' }
    );
    if (error) console.warn('Device registration failed:', error.message);
  } catch (err) {
    console.warn('Device registration failed:', err);
  }
};
