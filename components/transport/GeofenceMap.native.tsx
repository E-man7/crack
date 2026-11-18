import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, FillLayer, LineLayer, MapView, PointAnnotation, ShapeSource } from '@rnmapbox/maps';
import { circleRing } from '../../utils/geo';
import { GeofenceMapProps, fenceColor } from './GeofenceMap.types';

Mapbox.setAccessToken(process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '');

export default function GeofenceMap(props: GeofenceMapProps) {
  const { stops, bounds, height = 320, onSelectStop, onMapPress } = props;

  const circles = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: stops.map(s => ({
      type: 'Feature' as const,
      id: s.id,
      properties: { color: fenceColor(s, props), selected: s.id === props.selectedId },
      geometry: { type: 'Polygon' as const, coordinates: [circleRing(s.latitude, s.longitude, s.radius)] },
    })),
  }), [stops, props.selectedId, props.conflictIds]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ height }}>
      <MapView
        style={StyleSheet.absoluteFill}
        styleURL={Mapbox.StyleURL.Street}
        logoEnabled={false}
        attributionEnabled={false}
        pitchEnabled={false}
        rotateEnabled={false}
        onPress={(f: any) => {
          const c = f?.geometry?.coordinates;
          if (onMapPress && c) onMapPress(c[1], c[0]);
        }}
      >
        {bounds && (
          <Camera
            bounds={{ sw: bounds[0], ne: bounds[1], paddingTop: 40, paddingBottom: 40, paddingLeft: 40, paddingRight: 40 }}
            animationDuration={400}
          />
        )}

        <ShapeSource id="geofences" shape={circles}>
          <FillLayer id="geofence-fill" style={{ fillColor: ['get', 'color'], fillOpacity: 0.15 }} />
          <LineLayer
            id="geofence-line"
            style={{ lineColor: ['get', 'color'], lineWidth: ['case', ['get', 'selected'], 3, 1.5] }}
          />
        </ShapeSource>

        {stops.map(s => (
          <PointAnnotation
            // Re-mount when the stop moves so the annotation follows it.
            key={`${s.id}-${s.latitude}-${s.longitude}`}
            id={`fence-${s.id}`}
            coordinate={[s.longitude, s.latitude]}
            onSelected={() => onSelectStop?.(s.id)}
          >
            <View style={[styles.marker, { backgroundColor: fenceColor(s, props) },
              s.id === props.selectedId && styles.markerSelected]}>
              <Text style={styles.markerText}>{s.is_school ? 'S' : s.order_number}</Text>
            </View>
          </PointAnnotation>
        ))}
      </MapView>

      {onMapPress && (
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>Tap the map where the stop should be</Text>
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
  },
  markerSelected: { width: 30, height: 30, borderRadius: 15 },
  markerText: { color: '#fff', fontSize: 11, fontWeight: '700' },
  hint: {
    position: 'absolute', top: 10, left: 10, right: 10,
    backgroundColor: 'rgba(124,58,237,0.92)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12,
  },
  hintText: { color: '#fff', fontSize: 12, fontWeight: '600', textAlign: 'center' },
});
