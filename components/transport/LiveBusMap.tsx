// Phones draw the live map with @rnmapbox/maps inside the screens themselves;
// the web uses LiveBusMap.web.tsx. This stub keeps the import valid on native.
export type { LiveBus, MapPoint, LiveBusMapProps } from './LiveBusMap.web';

export default function LiveBusMap(_props: unknown) {
  return null;
}
