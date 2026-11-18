// Type entry point only. Metro resolves GeofenceMap.native.tsx on iOS/Android
// and GeofenceMap.web.tsx on web before this file.
export { default } from './GeofenceMap.native';
export type { GeofenceMapProps, GeofenceMapStop } from './GeofenceMap.types';
