// Live bus map for the web (Transport dashboard, Trip Monitor).
// Phones draw these maps with @rnmapbox/maps inside the screens; the browser
// uses Mapbox GL through react-map-gl (the Mapbox library is downloaded only
// when a map is first shown).
//
// - Fits all buses and points when the set of buses changes (a bus joins or
//   leaves), not on every GPS update, so it never yanks the view while
//   someone is panning. "Fit all" re-fits on demand.
// - Clicking a bus selects it (label under the marker); clicking the map clears.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Map, Marker, NavigationControl } from 'react-map-gl';
import type { MapRef } from 'react-map-gl';

const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const NAIROBI = { lat: -1.2921, lng: 36.8219 };

export interface LiveBus {
  id: string;
  lat: number;
  lng: number;
  title?: string;     // e.g. route name
  subtitle?: string;  // e.g. plate number
  stale?: boolean;    // GPS not updated recently: drawn grey
}

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  label?: string;
  icon?: string;      // MaterialCommunityIcons name
  color?: string;
}

export interface LiveBusMapProps {
  buses: LiveBus[];
  points?: MapPoint[];
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  fallbackCenter?: { lat: number; lng: number } | null;
  emptyText?: string;
  busColor?: string;
  height?: number;
}

const valid = (lat?: number | null, lng?: number | null) =>
  typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) &&
  Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);

export default function LiveBusMap({
  buses,
  points = [],
  selectedId = null,
  onSelect,
  fallbackCenter,
  emptyText = 'No buses on the road',
  busColor = '#2563eb',
  height,
}: LiveBusMapProps) {
  const mapRef = useRef<MapRef | null>(null);
  const [loaded, setLoaded] = useState(false);

  const shownBuses = useMemo(() => buses.filter(b => valid(b.lat, b.lng)), [buses]);
  const shownPoints = useMemo(() => points.filter(p => valid(p.lat, p.lng)), [points]);
  const coords = useMemo(
    () => [...shownBuses, ...shownPoints].map(p => [p.lng, p.lat] as [number, number]),
    [shownBuses, shownPoints]
  );
  // Re-fit only when buses / points appear or disappear.
  const fitKey = useMemo(
    () => [...shownBuses.map(b => b.id), ...shownPoints.map(p => p.id)].sort().join('|'),
    [shownBuses, shownPoints]
  );

  const fit = useCallback((animate = true) => {
    const map = mapRef.current;
    if (!map || coords.length === 0) return;
    if (coords.length === 1) {
      map.easeTo({ center: coords[0], zoom: 14, duration: animate ? 600 : 0 });
      return;
    }
    const lngs = coords.map(c => c[0]);
    const lats = coords.map(c => c[1]);
    map.fitBounds(
      [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
      { padding: 56, maxZoom: 15, duration: animate ? 600 : 0 }
    );
  }, [coords]);

  useEffect(() => {
    if (loaded) fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, fitKey]);

  // Follow a bus when the selection changes (from the map or the cards below
  // it). Not on first load: that would cancel the initial fit's zoom.
  const lastSelected = useRef(selectedId);
  useEffect(() => {
    if (!loaded || selectedId === lastSelected.current) return;
    lastSelected.current = selectedId;
    const bus = selectedId ? shownBuses.find(b => b.id === selectedId) : null;
    if (bus) mapRef.current?.easeTo({ center: [bus.lng, bus.lat], duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, selectedId]);

  if (!TOKEN) {
    return (
      <View style={[styles.empty, height ? { height } : styles.fill]}>
        <MaterialCommunityIcons name="map-search" size={36} color="#d1d5db" />
        <Text style={styles.emptyText}>Map unavailable (no Mapbox token)</Text>
      </View>
    );
  }

  const center = fallbackCenter && valid(fallbackCenter.lat, fallbackCenter.lng) ? fallbackCenter : NAIROBI;

  return (
    <View style={[height ? { height } : styles.fill, styles.frame]}>
      <Map
        ref={mapRef}
        mapboxAccessToken={TOKEN}
        initialViewState={{ longitude: center.lng, latitude: center.lat, zoom: 11 }}
        style={{ width: '100%', height: '100%' }}
        mapStyle="mapbox://styles/mapbox/streets-v12"
        attributionControl={false}
        dragRotate={false}
        pitchWithRotate={false}
        cooperativeGestures={false}
        onLoad={() => setLoaded(true)}
        onClick={() => onSelect?.(null)}
      >
        <NavigationControl position="top-left" showCompass={false} />

        {shownPoints.map(p => (
          <Marker key={`pt-${p.id}`} longitude={p.lng} latitude={p.lat} anchor="center">
            <View style={styles.markerWrap} accessibilityLabel={p.label}>
              <View style={[styles.marker, { backgroundColor: p.color || '#059669' }]}>
                <MaterialCommunityIcons name={(p.icon || 'map-marker') as any} size={14} color="#fff" />
              </View>
              {p.label ? <Text style={styles.pointLabel} numberOfLines={1}>{p.label}</Text> : null}
            </View>
          </Marker>
        ))}

        {shownBuses.map(b => {
          const selected = b.id === selectedId;
          return (
            <Marker
              key={`bus-${b.id}`}
              longitude={b.lng}
              latitude={b.lat}
              anchor="center"
              onClick={(e) => {
                e.originalEvent.stopPropagation();
                onSelect?.(selected ? null : b.id);
              }}
              style={{ cursor: onSelect ? 'pointer' : 'default', zIndex: selected ? 2 : 1 }}
            >
              <View style={styles.markerWrap} accessibilityRole="button" accessibilityLabel={`Bus ${b.subtitle || b.title || ''}`}>
                <View style={[
                  styles.marker,
                  styles.busMarker,
                  { backgroundColor: b.stale ? '#9ca3af' : selected ? '#7c3aed' : busColor },
                  selected && styles.busSelected,
                ]}>
                  <MaterialCommunityIcons name="bus" size={15} color="#fff" />
                </View>
                {selected && (b.title || b.subtitle) ? (
                  <View style={styles.popup}>
                    {b.title ? <Text style={styles.popupTitle} numberOfLines={1}>{b.title}</Text> : null}
                    {b.subtitle ? <Text style={styles.popupSub} numberOfLines={1}>{b.subtitle}{b.stale ? ' · GPS lost' : ''}</Text> : null}
                  </View>
                ) : null}
              </View>
            </Marker>
          );
        })}
      </Map>

      {coords.length > 0 ? (
        <Pressable
          onPress={() => fit(true)}
          accessibilityRole="button"
          accessibilityLabel="Show all on the map"
          style={({ hovered }) => [styles.fitButton, hovered && { backgroundColor: '#f3f4f6' }]}
        >
          <MaterialCommunityIcons name="fit-to-screen-outline" size={18} color="#374151" />
          <Text style={styles.fitText}>Fit all</Text>
        </Pressable>
      ) : (
        <View style={styles.overlay} pointerEvents="none">
          <Text style={styles.overlayText}>{emptyText}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { position: 'relative', overflow: 'hidden' },
  empty: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6' },
  emptyText: { color: '#9ca3af', fontSize: 13, fontWeight: '600', marginTop: 6 },
  markerWrap: { alignItems: 'center' },
  marker: {
    width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#fff',
    shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 4, shadowOffset: { width: 0, height: 2 },
  },
  busMarker: { width: 32, height: 32, borderRadius: 16 },
  busSelected: { transform: [{ scale: 1.15 }] },
  pointLabel: {
    marginTop: 3, fontSize: 11, fontWeight: '700', color: '#065f46', backgroundColor: 'rgba(255,255,255,0.9)',
    paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, maxWidth: 160,
  },
  popup: {
    marginTop: 4, backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, maxWidth: 200,
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  popupTitle: { fontSize: 12, fontWeight: '700', color: '#111827' },
  popupSub: { fontSize: 11, color: '#6b7280' },
  fitButton: {
    position: 'absolute', top: 10, right: 10, flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
    shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 1 },
  },
  fitText: { fontSize: 12, fontWeight: '600', color: '#374151' },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center' },
  overlayText: {
    fontSize: 12, fontWeight: '600', color: '#374151', backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: 'hidden',
  },
});
