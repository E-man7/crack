// Driver phone → live bus position.
//
// While a driver's trip is running AND L-Track is open on screen, the phone
// sends its location to the gps-ingest function every ~10 s / 25 m. The screen
// is kept awake during a trip. If the driver leaves the app, sending pauses and
// picks up again when they come back. gps-ingest moves the trip through its
// stops and sends the parents' "bus is 1 km away / arrived / dropped off" alerts.
//
// There is no background location: the app does not ask for "Allow all the
// time" and has no location foreground service (keeps Play's background
// location review out of the release).
//
// A failed ping is dropped, not queued: gps-ingest stamps each ping with the
// time it arrives, so a late ping would put the bus in the wrong place.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import AsyncStorage from '@react-native-async-storage/async-storage';
import supabase from '../app/supabase';

export const DRIVER_LOCATION_TASK = 'ltrack-driver-location';
const ACTIVE_TRIP_KEY = 'driverTracking.activeTrip';
const STATUS_KEY = 'driverTracking.status';

const KEEP_AWAKE_TAG = 'driver-trip';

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

// Builds up to 1.6.7 ran a background location task. If a driver updates
// mid-trip, Android may still try to run it: switch it off.
if (Platform.OS !== 'web') {
  TaskManager.defineTask(DRIVER_LOCATION_TASK, async () => {
    try { await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK); } catch { /* ignore */ }
  });
}

let subscription = null; // expo-location watcher while sharing
let sending = false;     // one ping at a time

async function stopOldBackgroundTask() {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);
    }
  } catch { /* ignore */ }
}

async function pingNow(tripId, coords) {
  if (sending) return;
  sending = true;
  try {
    const result = await sendPing(tripId, coords);
    await saveStatus({ at: Date.now(), ok: true, result });
    if (STOP_RESULTS.has(result) || result === 'forbidden') await stopDriverTracking();
  } catch (err) {
    await saveStatus({ at: Date.now(), ok: false, error: err.message });
  } finally {
    sending = false;
  }
}

/**
 * Ask for location permission while the app is in use.
 * Returns 'granted' | 'denied' | 'services_off'.
 */
export async function requestTrackingPermission() {
  if (Platform.OS === 'web') return 'denied';
  if (!(await Location.hasServicesEnabledAsync())) return 'services_off';
  const fg = await Location.requestForegroundPermissionsAsync();
  return fg.status === 'granted' ? 'granted' : 'denied';
}

export async function isTrackingRunning() {
  return subscription != null;
}

async function startWatching(tripId) {
  if (subscription) { subscription.remove(); subscription = null; }
  subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 10000, distanceInterval: 25 },
    (pos) => { pingNow(tripId, pos.coords); },
  );
  try { await activateKeepAwakeAsync(KEEP_AWAKE_TAG); } catch { /* ignore */ }
}

/** Start sending this phone's location for a trip. Throws with a readable message. */
export async function startDriverTracking(tripId) {
  if (Platform.OS === 'web') throw new Error('Location sharing works in the phone app only.');
  const permission = await requestTrackingPermission();
  if (permission === 'services_off') throw new Error('Turn on Location in your phone settings, then try again.');
  if (permission === 'denied') throw new Error('Location permission is needed to share the bus position.');

  await stopOldBackgroundTask();
  await AsyncStorage.setItem(ACTIVE_TRIP_KEY, tripId);
  await startWatching(tripId);

  // First ping straight away so the bus shows on the map without waiting.
  try {
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    await pingNow(tripId, pos.coords);
  } catch (err) {
    await saveStatus({ at: Date.now(), ok: false, error: err.message });
  }
}

/**
 * Pick sharing back up after the app was closed during a trip, without asking
 * again. Does nothing if no trip was being shared or permission was taken away.
 */
export async function resumeDriverTracking() {
  if (Platform.OS === 'web' || subscription) return;
  const tripId = await getActiveTripId();
  if (!tripId) return;
  const { status } = await Location.getForegroundPermissionsAsync();
  if (status !== 'granted') return;
  await stopOldBackgroundTask();
  await startWatching(tripId);
}

export async function stopDriverTracking() {
  try { await AsyncStorage.removeItem(ACTIVE_TRIP_KEY); } catch { /* ignore */ }
  if (subscription) { subscription.remove(); subscription = null; }
  try { await deactivateKeepAwake(KEEP_AWAKE_TAG); } catch { /* ignore */ }
  await stopOldBackgroundTask();
}
