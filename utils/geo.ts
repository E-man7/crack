// Small geodesy helpers for geofences (accurate to well under 1 m at city scale).

export type LngLat = [number, number];

const EARTH_R = 6371008.8; // mean Earth radius, metres
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance in metres. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Closed polygon ring approximating a circle of `radiusM` metres. */
export function circleRing(lat: number, lng: number, radiusM: number, steps = 48): LngLat[] {
  const d = radiusM / EARTH_R;
  const φ1 = rad(lat);
  const λ1 = rad(lng);
  const ring: LngLat[] = [];
  for (let i = 0; i <= steps; i++) {
    const θ = (2 * Math.PI * i) / steps;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(d) + Math.cos(φ1) * Math.sin(d) * Math.cos(θ));
    const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(d) * Math.cos(φ1), Math.cos(d) - Math.sin(φ1) * Math.sin(φ2));
    ring.push([Number(deg(λ2).toFixed(6)), Number(deg(φ2).toFixed(6))]);
  }
  return ring;
}

export interface Fence { id: string; name: string; latitude: number; longitude: number; radius: number; }

export interface Overlap {
  a: Fence;
  b: Fence;
  /** centre-to-centre distance, metres */
  distance: number;
  /** how far the circles overlap, metres (> 0) */
  overlapBy: number;
}

/** Every pair of fences whose circles overlap (same rule as the database check). */
export function findOverlaps(fences: Fence[]): Overlap[] {
  const out: Overlap[] = [];
  for (let i = 0; i < fences.length; i++) {
    for (let j = i + 1; j < fences.length; j++) {
      const a = fences[i];
      const b = fences[j];
      const distance = distanceM(a.latitude, a.longitude, b.latitude, b.longitude);
      const overlapBy = a.radius + b.radius - distance;
      if (overlapBy >= 0) out.push({ a, b, distance, overlapBy });
    }
  }
  return out;
}

/** Largest radius `fence` can have without overlapping any other fence (floored to 5 m). */
export function maxRadiusFor(fence: Fence, others: Fence[]): number {
  let max = Infinity;
  for (const o of others) {
    if (o.id === fence.id) continue;
    max = Math.min(max, distanceM(fence.latitude, fence.longitude, o.latitude, o.longitude) - o.radius - 1);
  }
  return Number.isFinite(max) ? Math.floor(max / 5) * 5 : Infinity;
}
