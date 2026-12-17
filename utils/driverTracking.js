// Driver phone → live bus position.
//
// While a driver's trip is running, the phone sends its location to the
// gps-ingest function every ~10 s / 25 m, even with the screen off or the app
// in the background (Android shows a "Sharing bus location" notification for
// as long as it runs). gps-ingest moves the trip through its stops and sends
// the parents' "bus is 1 km away / arrived / dropped off" alerts.
//
// The task is defined when this file is imported, which index.js does before
// the app starts, so Android can wake it in the background.
//
// A failed ping is dropped, not queued: gps-ingest stamps each ping with the
// time it arrives, so a late ping would put the bus in the wrong place.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import supabase from '../app/supabase';

export const DRIVER_LOCATION_TASK = 'ltrack-driver-location';
const ACTIVE_TRIP_KEY = 'driverTracking.activeTrip';
const STATUS_KEY = 'driverTracking.status';

// Trip outcomes after which tracking should stop.
const STOP_RESULTS = new Set(['completed', 'not_in_progress', 'not_found']);

const listeners = new Set();
const emit = (status) => listeners.forEach((fn) => { try { fn(status); } catch { /* ignore */ } });

/** Subscribe to ping results ({ at, ok, result, error }). Returns unsubscribe. */
export const onTrackingStatus = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const getTrackingStatus = async () => {
  try { return JSON.parse((await AsyncStorage.getItem(STATUS_KEY)) || 'null'); } catch { return null; }
};

const saveStatus = async (status) => {
  emit(status);
  try { await AsyncStorage.setItem(STATUS_KEY, JSON.stringify(status)); } catch { /* ignore */ }
};

export const getActiveTripId = async () => AsyncStorage.getItem(ACTIVE_TRIP_KEY);

/** Send one position for a trip. Returns gps-ingest's result string. */
export async function sendPing(tripId, coords) {
  const { data, error } = await supabase.functions.invoke('gps-ingest', {
    body: {
      trip_id: tripId,
      lat: coords.latitude,
      lng: coords.longitude,
      accuracy: coords.accuracy ?? undefined,
      speed: coords.speed != null && coords.speed >= 0 ? coords.speed : undefined,
      heading: coords.heading != null && coords.heading >= 0 ? coords.heading : undefined,
    },
  });
  if (error) {
    // Non-2xx: read the body for gps-ingest's result / error.
    let body = null;
    try { body = await error.context?.json?.(); } catch { /* ignore */ }
    const status = error.context?.status;
    if (body?.result) return body.result; // 404 not_found / 409 not_in_progress
    if (status === 403) return 'forbidden';
    throw new Error(body?.error || error.message || 'Could not send location');
  }
  return data?.result ?? 'ok';
}

if (Platform.OS !== 'web') {
  TaskManager.defineTask(DRIVER_LOCATION_TASK, async ({ data, error }) => {
    if (error) {
      await saveStatus({ at: Date.now(), ok: false, error: error.message });
      return;
    }
    const locations = data?.locations;
    if (!locations?.length) return;
    const tripId = await AsyncStorage.getItem(ACTIVE_TRIP_KEY);
    if (!tripId) {
      await stopDriverTracking();
      return;
    }
    // Only the newest fix matters for a live position.
    const latest = locations[locations.length - 1];
    try {
      const result = await sendPing(tripId, latest.coords);
      await saveStatus({ at: Date.now(), ok: true, result });
      if (STOP_RESULTS.has(result) || result === 'forbidden') await stopDriverTracking();
    } catch (err) {
      await saveStatus({ at: Date.now(), ok: false, error: err.message });
    }
  });
}

/**
 * Ask for location permission (foreground, then "Allow all the time").
 * Returns 'granted' | 'foreground_only' | 'denied' | 'services_off'.
 */
export async function requestTrackingPermission() {
  if (Platform.OS === 'web') return 'denied';
  if (!(await Location.hasServicesEnabledAsync())) return 'services_off';
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'denied';
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.status === 'granted' ? 'granted' : 'foreground_only';
}

export async function isTrackingRunning() {
  if (Platform.OS === 'web') return false;
  try {
    return await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK);
  } catch {
    return false;
  }
}

/** Start sending this phone's location for a trip. Throws with a readable message. */
export async function startDriverTracking(tripId) {
  if (Platform.OS === 'web') throw new Error('Location sharing works in the phone app only.');
  const permission = await requestTrackingPermission();
  if (permission === 'services_off') throw new Error('Turn on Location in your phone settings, then try again.');
  if (permission === 'denied') throw new Error('Location permission is needed to share the bus position.');
  if (permission === 'foreground_only') {
    throw new Error('Choose "Allow all the time" for location so the bus keeps showing when the screen is off.');
  }

  await AsyncStorage.setItem(ACTIVE_TRIP_KEY, tripId);
  if (await isTrackingRunning()) await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);

  await Location.startLocationUpdatesAsync(DRIVER_LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 10000,
    distanceInterval: 25,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Sharing bus location',
      notificationBody: 'Parents can see the bus while this trip is running.',
      notificationColor: '#037f8c',
      killServiceOnDestroy: false,
    },
  });

  // First ping straight away so the bus shows on the map without waiting.
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const result = await sendPing(tripId, pos.coords);
    await saveStatus({ at: Date.now(), ok: true, result });
  } catch (err) {
    await saveStatus({ at: Date.now(), ok: false, error: err.message });
  }
}

export async function stopDriverTracking() {
  try { await AsyncStorage.removeItem(ACTIVE_TRIP_KEY); } catch { /* ignore */ }
  if (await isTrackingRunning()) {
    try { await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK); } catch { /* ignore */ }
  }
}
