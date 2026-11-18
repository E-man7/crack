import type { LngLat } from '../../utils/routePath';

export interface PreviewStop {
  id: string;
  latitude: number;
  longitude: number;
  order_number: number;
  is_school: boolean;
}

export interface RoutePreviewMapProps {
  stops: PreviewStop[];
  /** Road-following path; falls back to straight lines between stops when null. */
  path: LngLat[] | null;
  color: string;
  height?: number;
}

export const STOP_COLORS = { school: '#2563eb', middle: '#059669', terminal: '#dc2626' };

export function stopColor(stop: PreviewStop, stops: PreviewStop[]): string {
  if (stop.is_school) return STOP_COLORS.school;
  const nonSchool = stops.filter(s => !s.is_school);
  const terminal = stops[0]?.is_school ? nonSchool[nonSchool.length - 1] : nonSchool[0];
  return stop.id === terminal?.id ? STOP_COLORS.terminal : STOP_COLORS.middle;
}

export function linePoints(props: RoutePreviewMapProps): LngLat[] {
  return props.path && props.path.length >= 2
    ? props.path
    : props.stops.map(s => [s.longitude, s.latitude] as LngLat);
}
