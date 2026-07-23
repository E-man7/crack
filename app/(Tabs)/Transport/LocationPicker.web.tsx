import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Modal,
  Dimensions,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import Map, {
  Marker,
  Source,
  Layer,
  MapRef,
  MapMouseEvent,
} from 'react-map-gl';
import type { CircleLayer } from 'mapbox-gl';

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

// Rough bounding box covering Kenya: [minLng, minLat, maxLng, maxLat]
const KENYA_BBOX = '33.5,-4.9,42.0,5.6';

// Build a geocoding URL restricted to Kenya and weighted toward `proximity`.
function buildGeocodeUrl(query: string, proximity: Coord) {
  return (
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json` +
    `?access_token=${MAPBOX_TOKEN}` +
    `&country=ke` +
    `&bbox=${KENYA_BBOX}` +
    `&proximity=${proximity.lng},${proximity.lat}` +
    `&limit=1`
  );
}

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
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [userLocation, setUserLocation] = useState<Coord>(pin ?? initialCoord ?? DEFAULT_CENTER);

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
    },
    [onPinChange],
  );

  // ── Geocode search ────────────────────────────────────────────────────────

  const handleSearch = async () => {
    const query = search.trim();
    if (!query) return;
    setSearching(true);
    setSearchError('');

    try {
      const res = await fetch(buildGeocodeUrl(query, userLocation));
      const json = await res.json();

      if (!json.features?.length) {
        setSearchError('No matching places found in Kenya');
        return;
      }

      const [lng, lat] = json.features[0].center as [number, number];
      const label = json.features[0].place_name as string;

      onPinChange({ lat, lng, label });

      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: 15,
        duration: 800,
      });
    } catch {
      setSearchError('Search failed. Check connection.');
    } finally {
      setSearching(false);
    }
  };

  // ── Use my location ───────────────────────────────────────────────────────

  const handleUseMyLocation = async () => {
    setLocating(true);
    setSearchError('');
    const loc = await getCurrentDeviceLocation();
    setLocating(false);
    if (!loc) { setSearchError('Could not get your current location'); return; }
    setUserLocation(loc);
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
          <TextInput
            style={styles.searchInput}
            placeholder={placeholder}
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={handleSearch}
            returnKeyType="search"
            autoCorrect={false}
          />
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: markerColor }]}
            onPress={handleSearch}
            disabled={searching}
          >
            {searching
              ? <ActivityIndicator size="small" color="#fff" />
              : <MaterialIcons name="search" size={20} color="#fff" />
            }
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: '#6b7280' }]}
            onPress={handleUseMyLocation}
            disabled={locating}
          >
            {locating
              ? <ActivityIndicator size="small" color="#fff" />
              : <MaterialIcons name="my-location" size={18} color="#fff" />
            }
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
              height={Dimensions.get('window').height - 120}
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
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    // @ts-ignore — web only
    boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
    outline: 'none',
  },
  searchBtn: {
    borderRadius: 8,
    width: 40,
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
