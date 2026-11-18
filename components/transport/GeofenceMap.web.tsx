import React from 'react';
import { Image, Text, View } from 'react-native';
import { circleRing } from '../../utils/geo';
import { GeofenceMapProps, fenceColor } from './GeofenceMap.types';

// Web has no @rnmapbox/maps: draw the fences with the Mapbox Static Images
// API (geojson overlay, auto-fit). Selection and editing happen in the list
// below the map; stops are moved with the coordinate fields on web.
const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const MAX_URL = 8000;

export default function GeofenceMap(props: GeofenceMapProps) {
  const { stops, height = 320 } = props;

  if (!TOKEN || stops.length === 0) {
    return (
      <View style={{ height, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6' }}>
        <Text style={{ color: '#9ca3af', fontSize: 12 }}>{TOKEN ? 'No stops on this route' : 'Map unavailable'}</Text>
      </View>
    );
  }

  // Fewer circle points as the route grows, to stay under the URL limit.
  const build = (steps: number) => {
    const features = stops.map(s => {
      const color = fenceColor(s, props);
      return {
        type: 'Feature',
        properties: { stroke: color, 'stroke-width': s.id === props.selectedId ? 3 : 1.5, fill: color, 'fill-opacity': 0.15 },
        geometry: { type: 'Polygon', coordinates: [circleRing(s.latitude, s.longitude, s.radius, steps)] },
      };
    });
    const geojson = encodeURIComponent(JSON.stringify({ type: 'FeatureCollection', features }));
    const pins = stops.map(s =>
      `pin-s-${s.is_school ? 's' : Math.min(s.order_number, 99)}+${fenceColor(s, props).slice(1)}(${s.longitude.toFixed(5)},${s.latitude.toFixed(5)})`);
    return `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/geojson(${geojson}),${pins.join(',')}` +
      `/auto/640x${height}@2x?padding=40&access_token=${TOKEN}`;
  };

  let uri = build(32);
  if (uri.length > MAX_URL) uri = build(12);

  return <Image source={{ uri }} style={{ width: '100%', height }} resizeMode="cover" />;
}
