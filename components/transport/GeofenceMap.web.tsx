import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Layer, Map, Marker, NavigationControl, Source } from 'react-map-gl';
import type { MapRef } from 'react-map-gl';
import { circleRing } from '../../utils/geo';
import { GeofenceMapProps, fenceColor } from './GeofenceMap.types';

// Web version of the geofence map: same behaviour as GeofenceMap.native.tsx,
// drawn with Mapbox GL (react-map-gl). Fences are circles; clicking a stop
// selects it; while a stop is being moved (onMapPress set), clicking the map
// reports the new position.
const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';

export default function GeofenceMap(props: GeofenceMapProps) {
  const { stops, bounds, height = 320, onSelectStop, onMapPress } = props;
  const mapRef = useRef<MapRef | null>(null);
  const [loaded, setLoaded] = useState(false);

  const circles = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: stops.map(s => ({
      type: 'Feature' as const,
      id: s.id,
      properties: { color: fenceColor(s, props), selected: s.id === props.selectedId },
      geometry: { type: 'Polygon' as const, coordinates: [circleRing(s.latitude, s.longitude, s.radius)] },
    })),
  }), [stops, props.selectedId, props.conflictIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-fit whenever the screen hands us new bounds (as the native Camera does).
  const boundsKey = bounds ? bounds.flat().map(n => n.toFixed(6)).join(',') : '';
  useEffect(() => {
    if (!loaded || !bounds) return;
    mapRef.current?.fitBounds(bounds, { padding: 40, maxZoom: 17, duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, boundsKey]);

  if (!TOKEN) {
    return (
      <View style={{ height, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6' }}>
        <Text style={{ color: '#9ca3af', fontSize: 12 }}>Map unavailable</Text>
      </View>
    );
  }

  const first = stops[0];
  return (
    <View style={{ height, position: 'relative' }}>
      <Map
        ref={mapRef}
        mapboxAccessToken={TOKEN}
        initialViewState={
          bounds
            ? { bounds, fitBoundsOptions: { padding: 40, maxZoom: 17 } }
            : { longitude: first?.longitude ?? 36.8219, latitude: first?.latitude ?? -1.2921, zoom: 13 }
        }
        style={{ width: '100%', height: '100%' }}
        mapStyle="mapbox://styles/mapbox/streets-v12"
        attributionControl={false}
        dragRotate={false}
        pitchWithRotate={false}
        cursor={onMapPress ? 'crosshair' : undefined}
        onLoad={() => setLoaded(true)}
        onClick={(e) => { if (onMapPress) onMapPress(e.lngLat.lat, e.lngLat.lng); }}
      >
        <NavigationControl position="bottom-right" showCompass={false} />

        <Source id="geofences" type="geojson" data={circles}>
          <Layer id="geofence-fill" type="fill" paint={{ 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 }} />
          <Layer
            id="geofence-line"
            type="line"
            paint={{ 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5] }}
          />
        </Source>

        {stops.map(s => {
          const selected = s.id === props.selectedId;
          return (
            <Marker
              key={s.id}
              longitude={s.longitude}
              latitude={s.latitude}
              anchor="center"
              onClick={(e) => {
                // While moving, a click on a marker still means "put it here".
                if (onMapPress) return;
                e.originalEvent.stopPropagation();
                onSelectStop?.(s.id);
              }}
              style={{ cursor: onMapPress ? 'crosshair' : 'pointer', zIndex: selected ? 2 : 1 }}
            >
              <View
                style={[styles.marker, { backgroundColor: fenceColor(s, props) }, selected && styles.markerSelected]}
                accessibilityRole="button"
                accessibilityLabel={s.is_school ? 'School' : `Stop ${s.order_number}`}
              >
                <Text style={styles.markerText}>{s.is_school ? 'S' : s.order_number}</Text>
              </View>
            </Marker>
          );
        })}
      </Map>

      {onMapPress && (
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>Click the map where the stop should be</Text>
        </View>
      )}
      {stops.length === 0 && (
        <View style={[styles.hint, styles.notice]} pointerEvents="none">
          <Text style={[styles.hintText, { color: '#374151' }]}>No stops on this route</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: 24, height: 24, borderRadius: 12,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: '#fff',
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
  },
  markerSelected: { width: 30, height: 30, borderRadius: 15 },
  markerText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  hint: {
    position: 'absolute', top: 10, left: 10, right: 10,
    backgroundColor: 'rgba(124,58,237,0.92)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12,
  },
  hintText: { color: '#fff', fontSize: 12, fontWeight: '600', textAlign: 'center' },
  notice: { backgroundColor: 'rgba(255,255,255,0.92)' },
});
