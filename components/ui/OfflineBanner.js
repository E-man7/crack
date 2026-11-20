// Small pill at the top of the screen while there is no connection, so users
// know they're looking at saved data, or while attendance saved offline is
// waiting to upload. Hidden otherwise.
import React, { useSyncExternalStore } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { onlineManager } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { getPendingCount, subscribePending } from '../../utils/attendanceOutbox';

const subscribe = (cb) => onlineManager.subscribe(cb);
const getOnline = () => onlineManager.isOnline();

export default function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, getOnline, getOnline);
  const queued = useSyncExternalStore(subscribePending, getPendingCount, getPendingCount);
  const insets = useSafeAreaInsets();
  if (online && !queued) return null;

  const label = !online
    ? `Offline · showing saved data${queued ? ` · ${queued} register(s) waiting` : ''}`
    : `Uploading ${queued} register(s) saved offline…`;

  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 6 }]}>
      <View style={styles.pill}>
        <Ionicons name={online ? 'cloud-upload-outline' : 'cloud-offline-outline'} size={14} color="#fff" />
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
