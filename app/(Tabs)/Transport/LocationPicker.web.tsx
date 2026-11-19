import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Modal, useWindowDimensions } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Map, Marker, Source, Layer } from 'react-map-gl';
import type { MapRef, MapMouseEvent } from 'react-map-gl';
import type { CircleLayer } from 'mapbox-gl';
// NOTE: @mapbox/search-js-react is intentionally NOT imported at the top
// level. It's built on web components and runs browser-only code (e.g.
// customElements.define) the moment it's imported — not just when used.
// Expo Router's static web export prerenders routes in Node (no DOM), so a
// static import here crashes the build with "document is not defined" even
// though the component itself is never rendered during that pass. Loading
// it dynamically inside a client-only useEffect (below) defers that import
// until the app is actually running in a browser.

import 'mapbox-gl/dist/mapbox-gl.css';

export interface Coord {
  lat: number;
  lng: number;
  label?: string;
}

interface LocationPickerProps {
  onLocationSelected: (coord: Coord) => void;
  initialCoord?: Coord;
  geofenceRadius?: number;  // metres
  markerColor?: string;
  height?: number;
  placeholder?: string;
  showSearch?: boolean;
}

interface ControlledPickerProps extends LocationPickerProps {
  pin: Coord | null;
  onPinChange: (coord: Coord) => void;
}

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const DEFAULT_CENTER: Coord = { lat: -1.2921, lng: 36.8219 }; // Nairobi fallback

// Bounding box covering Nairobi + Kiambu counties (not all of Kenya) —
// [minLng, minLat, maxLng, maxLat]. Nairobi County roughly spans
// 36.65–37.10 lng / -1.44–-1.16 lat; Kiambu extends north of that up to
// about -0.95 lat. Padded slightly on each side. Adjust if results feel
// clipped near the edges of either county.
const SEARCH_BBOX: [number, number, number, number] = [36.58, -1.46, 37.15, -0.95];

// Search Box API types — broad enough to find shops, landmarks, suburbs, roads.
// Malls, schools, estates etc. aren't separate `types` values in this API —
// they surface under `poi`/`neighborhood`/`locality`, which is why those
// three stay in the list rather than trying to enumerate every place kind.
const SEARCH_TYPES = 'poi,place,locality,neighborhood,address,district,region,street';

// Resolve the browser's current location. Returns null if unavailable/denied.
function getCurrentDeviceLocation(): Promise<Coord | null> {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 6000, enableHighAccuracy: true },
    );
  });
}

// Convert metres to approximate degrees for circle radius
// Mapbox GL JS circle-radius is in pixels at zoom level — we use a GeoJSON
// circle source instead so it scales correctly with the map.
function makeCircleGeoJSON(lat: number, lng: number) {
  return {
    type: 'Feature' as const,
    geometry: {
      type: 'Point' as const,
      coordinates: [lng, lat],
    },
    properties: {},
  };
}

// ── Inner picker (map + search) ──────────────────────────────────────────────

function LocationPickerInner({
  pin,
  onPinChange,
  initialCoord,
  geofenceRadius,
  markerColor = '#2563eb',
  height = 300,
  placeholder = 'Search location...',
  showSearch = true,
}: ControlledPickerProps) {
  const mapRef = useRef<MapRef>(null);
  const [searchValue, setSearchValue] = useState('');
  const [locating, setLocating] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [userLocation, setUserLocation] = useState<Coord>(pin ?? initialCoord ?? DEFAULT_CENTER);

  // Loaded dynamically post-mount, client-side only — see note on the
  // (removed) top-level import above for why.
  const [SearchBoxComp, setSearchBoxComp] = useState<React.ComponentType<any> | null>(null);

  useEffect(() => {
    let cancelled = false;
    import('@mapbox/search-js-react').then(mod => {
      if (!cancelled) setSearchBoxComp(() => mod.SearchBox);
    });
    return () => { cancelled = true; };
  }, []);

  const center = pin ?? initialCoord ?? userLocation;

  // Bias search/proximity toward where the user actually is, and recenter the
  // map there if no pin/initial location has been set yet.
  useEffect(() => {
    getCurrentDeviceLocation().then(loc => {
      if (!loc) return;
      setUserLocation(loc);
      if (!pin && !initialCoord) {
        mapRef.current?.flyTo({ center: [loc.lng, loc.lat], zoom: 13, duration: 400 });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Click map to place pin ────────────────────────────────────────────────

  const handleMapClick = useCallback(
    (e: MapMouseEvent) => {
      const { lat, lng } = e.lngLat;
      onPinChange({ lat, lng });
      // Clear the search text — it no longer describes the manually-placed pin.
      setSearchValue('');
    },
    [onPinChange],
  );

  // ── SearchBox retrieve: fires once the user picks a suggestion ───────────
  // SearchBox handles suggest + session tokens internally; `onRetrieve`
  // gives back a GeoJSON FeatureCollection with the resolved coordinates.

  const handleRetrieve = useCallback(
    (res: any) => {
      const feature = res?.features?.[0];
      if (!feature) {
        setSearchError('Could not resolve that location.');
        return;
      }
      const [lng, lat] = feature.geometry.coordinates as [number, number];
      const label = feature.properties?.full_address ?? feature.properties?.name ?? '';
      setSearchError('');
      onPinChange({ lat, lng, label });
      mapRef.current?.flyTo({ center: [lng, lat], zoom: 15, duration: 800 });
    },
    [onPinChange],
  );

  // ── Use my location ───────────────────────────────────────────────────────

  const handleUseMyLocation = async () => {
    setLocating(true);
    setSearchError('');
    const loc = await getCurrentDeviceLocation();
    setLocating(false);
    if (!loc) { setSearchError('Could not get your current location'); return; }
    setUserLocation(loc);
    setSearchValue('');
    onPinChange(loc);
    mapRef.current?.flyTo({ center: [loc.lng, loc.lat], zoom: 15, duration: 800 });
  };

  // ── Geofence circle layer ─────────────────────────────────────────────────

  const circleLayerStyle: CircleLayer = {
    id: 'geofence-fill',
    type: 'circle',
    paint: {
      'circle-radius': {
        stops: [
          [0,  geofenceRadius ? geofenceRadius / 15000 : 0],
          [20, geofenceRadius ? geofenceRadius * 3 : 0],
        ],
        base: 2,
      },
      'circle-color': markerColor,
      'circle-opacity': 0.15,
      'circle-stroke-width': 2,
      'circle-stroke-color': markerColor,
      'circle-stroke-opacity': 0.5,
      'circle-pitch-alignment': 'map',
    },
  } as any;

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.container, { height }]}>
      {/* Search bar */}
      {showSearch && (
        <View style={styles.searchRow}>
          <View style={styles.searchBoxWrapper}>
            {SearchBoxComp ? (
              <SearchBoxComp
                accessToken={MAPBOX_TOKEN}
                value={searchValue}
                onChange={setSearchValue}
                onRetrieve={handleRetrieve}
                placeholder={placeholder}
                options={{
                  language: 'en',
                  country: 'ke',
                  bbox: SEARCH_BBOX,
                  proximity: [userLocation.lng, userLocation.lat],
                  types: SEARCH_TYPES as any,
                }}
              />
            ) : (
              // Brief placeholder while the client-only SearchBox module loads.
              <View style={styles.searchLoadingPlaceholder}>
                <Text style={styles.searchLoadingText}>{placeholder}</Text>
              </View>
            )}
          </View>
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: '#6b7280' }]}
            onPress={handleUseMyLocation}
            disabled={locating}
          >
            <MaterialIcons name="my-location" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      )}

      {searchError ? (
        <Text style={styles.errorText}>{searchError}</Text>
      ) : null}

      {/* Map */}
      <Map
        ref={mapRef}
        mapboxAccessToken={MAPBOX_TOKEN}
        initialViewState={{
          longitude: center.lng,
          latitude: center.lat,
          zoom: 13,
        }}
        style={{ width: '100%', height: '100%' }}
        mapStyle="mapbox://styles/mapbox/streets-v12"
        onClick={handleMapClick}
        cursor={pin ? 'crosshair' : 'pointer'}
        attributionControl={false}
      >
        {/* Geofence circle */}
        {pin && geofenceRadius && (
          <Source
            id="geofence-src"
            type="geojson"
            data={makeCircleGeoJSON(pin.lat, pin.lng)}
          >
            <Layer {...circleLayerStyle} />
          </Source>
        )}

        {/* Pin marker */}
        {pin && (
          <Marker
            longitude={pin.lng}
            latitude={pin.lat}
            anchor="center"
          >
            <View style={[styles.markerOuter, { borderColor: markerColor }]}>
              <View style={[styles.markerInner, { backgroundColor: markerColor }]} />
            </View>
          </Marker>
        )}
      </Map>

      {/* Coordinate badge */}
      {pin && (
        <View style={styles.coordBadge}>
          <MaterialIcons name="location-on" size={12} color={markerColor} />
          <Text style={[styles.coordText, { color: markerColor }]}>
            {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
            {pin.label ? `  ·  ${pin.label}` : ''}
          </Text>
        </View>
      )}

      {/* Hint */}
      {!pin && (
        <View style={styles.hintBadge}>
          <Text style={styles.hintText}>Click map to place pin</Text>
        </View>
      )}
    </View>
  );
}

// ── Export — controlled pin + fullscreen wrapper ──────────────────────────────

export default function LocationPicker(props: LocationPickerProps) {
  const { height: windowHeight } = useWindowDimensions(); // follows browser resizing
  const [pin, setPin] = useState<Coord | null>(props.initialCoord ?? null);
  const [fullscreen, setFullscreen] = useState(false);

  // If the initial coordinate arrives after mount (e.g. an async fetch), and
  // the user hasn't picked anything yet, adopt it.
  useEffect(() => {
    if (props.initialCoord && !pin) setPin(props.initialCoord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initialCoord]);

  const handlePinChange = (coord: Coord) => {
    setPin(coord);
    props.onLocationSelected(coord);
  };

  const controlledProps: ControlledPickerProps = { ...props, pin, onPinChange: handlePinChange };

  return (
    <>
      <View style={{ position: 'relative' }}>
        <LocationPickerInner {...controlledProps} />
        <TouchableOpacity
          style={expandStyles.button}
          onPress={() => setFullscreen(true)}
          accessibilityLabel="Expand map to full screen"
        >
          <MaterialIcons name="fullscreen" size={18} color="#374151" />
        </TouchableOpacity>
      </View>

      <Modal visible={fullscreen} animationType="slide" onRequestClose={() => setFullscreen(false)}>
        <View style={expandStyles.modalContainer}>
          <View style={expandStyles.header}>
            <Text style={expandStyles.headerTitle}>Pick a location</Text>
            <TouchableOpacity onPress={() => setFullscreen(false)} style={expandStyles.closeBtn}>
              <MaterialIcons name="close" size={22} color="#374151" />
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1 }}>
            <LocationPickerInner
              {...controlledProps}
              height={windowHeight - 120}
            />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#f1f5f9',
    position: 'relative',
  },
  searchRow: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    zIndex: 10,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'flex-start',
  },
  searchBoxWrapper: {
    flex: 1,
    // @ts-ignore — web only; SearchBox renders its own input + dropdown
    boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
    borderRadius: 8,
    overflow: 'hidden',
  },
  searchLoadingPlaceholder: {
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    height: 40,
    justifyContent: 'center',
  },
  searchLoadingText: {
    fontSize: 14,
    color: '#9ca3af',
  },
  searchBtn: {
    borderRadius: 8,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    position: 'absolute',
    top: 54,
    left: 10,
    zIndex: 10,
    fontSize: 12,
    color: '#dc2626',
    backgroundColor: '#fff',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
  },
  markerOuter: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    // @ts-ignore
    boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
  },
  markerInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  coordBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    gap: 4,
    zIndex: 10,
    // @ts-ignore
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  },
  coordText: {
    fontSize: 11,
    fontWeight: '500',
  },
  hintBadge: {
    position: 'absolute',
    bottom: 8,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    zIndex: 10,
  },
  hintText: {
    fontSize: 11,
    color: '#fff',
  },
});

const expandStyles = StyleSheet.create({
  button: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    zIndex: 11,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: 8,
    padding: 6,
    // @ts-ignore
    boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
  },
  modalContainer: { flex: 1, backgroundColor: '#fff' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#111827' },
  closeBtn: { padding: 4 },
});
