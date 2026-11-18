import React from 'react';
import { Image, Text, View } from 'react-native';
import type { LngLat } from '../../utils/routePath';
import { RoutePreviewMapProps, linePoints, stopColor } from './RoutePreviewMap.types';

// Web has no @rnmapbox/maps; render the same preview with the Mapbox Static
// Images API (auto-fits to the overlays).
const TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const MAX_PATH_POINTS = 250; // keeps the URL well under the 8192-char limit

function encodePolyline(points: LngLat[]): string {
  let out = '';
  let prevLat = 0;
  let prevLng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [lng, lat] of points) {
    const la = Math.round(lat * 1e5);
    const ln = Math.round(lng * 1e5);
    enc(la - prevLat);
    enc(ln - prevLng);
    prevLat = la;
    prevLng = ln;
  }
  return out;
}

function downsample(points: LngLat[], max: number): LngLat[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

export default function RoutePreviewMap(props: RoutePreviewMapProps) {
  const { stops, color, height = 180 } = props;
  if (!TOKEN) {
    return (
      <View style={{ height, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6' }}>
        <Text style={{ color: '#9ca3af', fontSize: 12 }}>Map preview unavailable</Text>
      </View>
    );
  }

  const overlays: string[] = [];
  const line = downsample(linePoints(props), MAX_PATH_POINTS);
  if (line.length >= 2) {
    overlays.push(`path-3+${color.replace('#', '')}-0.85(${encodeURIComponent(encodePolyline(line))})`);
  }
  for (const s of stops) {
    const label = s.order_number <= 99 ? `-${s.order_number}` : '';
    overlays.push(`pin-s${label}+${stopColor(s, stops).replace('#', '')}(${s.longitude.toFixed(5)},${s.latitude.toFixed(5)})`);
  }

  const uri =
    `https://api.mapbox.com/styles/v1/mapbox/streets-v12/static/${overlays.join(',')}` +
    `/auto/640x${height}@2x?padding=30&access_token=${TOKEN}`;

  return <Image source={{ uri }} style={{ width: '100%', height }} resizeMode="cover" />;
}
