// Road-following route geometry via the Mapbox Directions API.

export type LngLat = [number, number];

export interface RoadPath {
  geojson: { type: 'LineString'; coordinates: LngLat[] };
  distanceM: number;
  durationS: number;
}

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const MAX_WAYPOINTS = 25; // Directions API limit per request

/**
 * Driving path through `points` in order. Routes with more than 25 stops are
 * requested in overlapping chunks and stitched. Returns null if the API is
 * unavailable or cannot route between the points (callers fall back to
 * straight lines).
 */
export async function fetchRoadPath(points: LngLat[]): Promise<RoadPath | null> {
  if (!MAPBOX_TOKEN || points.length < 2) return null;

  const coordinates: LngLat[] = [];
  let distanceM = 0;
  let durationS = 0;

  for (let start = 0; start < points.length - 1; start += MAX_WAYPOINTS - 1) {
    const chunk = points.slice(start, start + MAX_WAYPOINTS);
    const path = chunk.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(';');
    const url =
      `https://api.mapbox.com/directions/v5/mapbox/driving/${path}` +
      `?geometries=geojson&overview=full&access_token=${MAPBOX_TOKEN}`;

    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const body = await res.json();
      const route = body?.routes?.[0];
      if (body?.code !== 'Ok' || !route) return null;

      const coords: LngLat[] = route.geometry.coordinates;
      // Chunks share their boundary point; drop the duplicate.
      coordinates.push(...(coordinates.length ? coords.slice(1) : coords));
      distanceM += route.distance;
      durationS += route.duration;
    } catch {
      return null;
    }
  }

  return { geojson: { type: 'LineString', coordinates }, distanceM, durationS };
}

/** Bounding box [[minLng, minLat], [maxLng, maxLat]] of the points. */
export function boundsOf(points: LngLat[]): [LngLat, LngLat] | null {
  if (!points.length) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of points) {
    minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
  }
  return [[minLng, minLat], [maxLng, maxLat]];
}

export function formatDistance(m: number | null | undefined): string | null {
  if (m == null) return null;
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export function formatDuration(s: number | null | undefined): string | null {
  if (s == null) return null;
  const min = Math.round(s / 60);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}
