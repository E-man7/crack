import type { LngLat } from '../../utils/geo';

export interface GeofenceMapStop {
  id: string;
  order_number: number;
  latitude: number;
  longitude: number;
  radius: number;
  is_school: boolean;
}

export interface GeofenceMapProps {
  stops: GeofenceMapStop[];
  selectedId: string | null;
  /** stops involved in at least one overlap */
  conflictIds: Set<string>;
  /** [[minLng, minLat], [maxLng, maxLat]] to fit; change it to re-fit */
  bounds: [LngLat, LngLat] | null;
  height?: number;
  onSelectStop?: (id: string) => void;
  /** set while the user is moving a stop: tapping the map reports the point */
  onMapPress?: (lat: number, lng: number) => void;
}

export const FENCE_COLORS = {
  normal: '#2563eb',
  school: '#059669',
  selected: '#7c3aed',
  conflict: '#dc2626',
};

export function fenceColor(stop: GeofenceMapStop, p: Pick<GeofenceMapProps, 'selectedId' | 'conflictIds'>) {
  if (p.conflictIds.has(stop.id)) return FENCE_COLORS.conflict;
  if (stop.id === p.selectedId) return FENCE_COLORS.selected;
  return stop.is_school ? FENCE_COLORS.school : FENCE_COLORS.normal;
}
