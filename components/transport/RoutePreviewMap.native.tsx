import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Mapbox, { Camera, LineLayer, MapView, PointAnnotation, ShapeSource } from '@rnmapbox/maps';
import { boundsOf } from '../../utils/routePath';
import { RoutePreviewMapProps, linePoints, stopColor } from './RoutePreviewMap.types';

Mapbox.setAccessToken(process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '');

export default function RoutePreviewMap(props: RoutePreviewMapProps) {
  const { stops, color, height = 180 } = props;
  const line = linePoints(props);
  const bounds = boundsOf([...line, ...stops.map(s => [s.longitude, s.latitude] as [number, number])]);
  const routeKey = stops.map(s => s.id).join('-');

  return (
    <MapView
      style={{ height }}
      styleURL={Mapbox.StyleURL.Street}
      pitchEnabled={false}
      rotateEnabled={false}
      scrollEnabled={false}
      zoomEnabled={false}
      attributionEnabled={false}
      logoEnabled={false}
    >
      {bounds && (
        <Camera
          bounds={{ sw: bounds[0], ne: bounds[1], paddingTop: 30, paddingBottom: 30, paddingLeft: 30, paddingRight: 30 }}
          animationDuration={0}
        />
      )}
      {line.length >= 2 && (
        <ShapeSource
          id={`route-line-${routeKey}`}
          shape={{ type: 'Feature', geometry: { type: 'LineString', coordinates: line }, properties: {} }}
        >
          <LineLayer
            id={`route-line-layer-${routeKey}`}
            style={{ lineColor: color, lineWidth: 3, lineOpacity: 0.85, lineCap: 'round', lineJoin: 'round' }}
          />
        </ShapeSource>
      )}
      {stops.map(s => (
        <PointAnnotation key={s.id} id={`stop-${s.id}`} coordinate={[s.longitude, s.latitude]}>
          <View style={[styles.marker, { backgroundColor: stopColor(s, stops) }]}>
            <Text style={styles.markerText}>{s.order_number}</Text>
          </View>
        </PointAnnotation>
      ))}
    </MapView>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#fff',
  },
  markerText: { color: '#fff', fontSize: 10, fontWeight: '700' },
});
