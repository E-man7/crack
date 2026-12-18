// Small pill at the top of the screen while there is no connection or the
// connection is too weak and saved data is being shown (with how old it is),
// or while attendance saved offline is waiting to upload. Hidden otherwise.
import React, { useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { getPendingCount, subscribePending } from '../../utils/attendanceOutbox';
import { getSavedDataState, subscribeSavedData } from '../../app/utils/offlineFetch';

const subscribe = (cb) => onlineManager.subscribe(cb);
const getOnline = () => onlineManager.isOnline();

// "from 10:42", "from yesterday 16:05" or "from 12 Dec".
function ageLabel(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  if (days <= 0) return ` from ${time}`;
  if (days === 1) return ` from yesterday ${time}`;
  return ` from ${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })}`;
}

export default function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, getOnline, getOnline);
  const queued = useSyncExternalStore(subscribePending, getPendingCount, getPendingCount);
  const saved = useSyncExternalStore(subscribeSavedData, getSavedDataState, getSavedDataState);
  const insets = useSafeAreaInsets();
  const weak = online && saved.showing;
  if (online && !queued && !weak) return null;

  const waiting = queued ? ` · ${queued} register(s) waiting` : '';
  const label = !online
    ? `Offline · showing saved data${ageLabel(saved.at)}${waiting}`
    : weak
      ? `Weak connection · showing saved data${ageLabel(saved.at)}${waiting}`
      : `Uploading ${queued} register(s) saved offline…`;

  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 6 }]}>
      <View style={styles.pill}>
        <Ionicons name={online && !weak ? 'cloud-upload-outline' : 'cloud-offline-outline'} size={14} color="#fff" />
        <Text style={styles.text}>{label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 1000 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(30,30,30,0.88)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  text: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
