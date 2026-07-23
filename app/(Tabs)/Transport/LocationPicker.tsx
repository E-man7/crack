import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Modal,
  FlatList,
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

interface Suggestion {
  id: string;
  place_name: string;
  center: [number, number];
}

interface LocationPickerProps {
  onLocationSelected: (coord: Coord) => void;
  initialCoord?: Coord;
  geofenceRadius?: number; // metres
  markerColor?: string;
  height?: number;
  placeholder?: string;
  showSearch?: boolean;
}

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const DEFAULT_CENTER: Coord = { lat: -1.2921, lng: 36.8219 }; // Nairobi fallback

// Bounding box covering Kenya: [minLng, minLat, maxLng, maxLat]
const KENYA_BBOX = '33.5,-4.9,42.0,5.6';

// POI types to search — broad enough to find shops, landmarks, suburbs, roads
const GEOCODE_TYPES = 'poi,place,locality,neighborhood,address,district,region';

/**
 * Build a Mapbox Geocoding URL.
 *  - country=ke  restricts to Kenya
 *  - bbox         clips results to the Kenya bounding box
 *  - proximity    biases toward the user's current location
 *  - types        broadens what kinds of features are returned
 *  - fuzzyMatch   tolerates minor spelling differences
 */
function buildGeocodeUrl(query: string, proximity: Coord, limit = 5) {
  const params = new URLSearchParams({
    access_token: MAPBOX_TOKEN,
    country: 'ke',
    bbox: KENYA_BBOX,
    proximity: `${proximity.lng},${proximity.lat}`,
    types: GEOCODE_TYPES,
    fuzzyMatch: 'true',
    limit: String(limit),
  });
  return `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(query)}.json?${params}`;
}

function getCurrentDeviceLocation(): Promise<Coord | null> {
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 6000, enableHighAccuracy: true },
    );
  });
}

function makeCircleGeoJSON(lat: number, lng: number) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [lng, lat] },
    properties: {},
  };
}

export default function LocationPicker({
  onLocationSelected,
  initialCoord,
  geofenceRadius,
  markerColor = '#2563eb',
  height = 300,
  placeholder = 'Search location...',
  showSearch = true,
}: LocationPickerProps) {
  const mapRef = useRef<MapRef>(null);
  const fullscreenMapRef = useRef<MapRef>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pin, setPin] = useState<Coord | null>(initialCoord ?? null);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [userLocation, setUserLocation] = useState<Coord>(initialCoord ?? DEFAULT_CENTER);
  const [fullscreen, setFullscreen] = useState(false);

  // Autocomplete suggestions
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const center = pin ?? initialCoord ?? userLocation;

  // ── Device location on mount ─────────────────────────────────────────────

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

  useEffect(() => {
    if (initialCoord && !pin) setPin(initialCoord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCoord]);

  // ── Autocomplete: debounced fetch as user types ──────────────────────────

  const fetchSuggestions = useCallback(
    async (query: string) => {
      if (query.trim().length < 2) {
        setSuggestions([]);
        setShowSuggestions(false);
        return;
      }
      try {
        const res = await fetch(buildGeocodeUrl(query, userLocation, 6));
        const json = await res.json();
        const features: Suggestion[] = (json.features ?? []).map((f: any) => ({
          id: f.id,
          place_name: f.place_name,
          center: f.center,
        }));
        setSuggestions(features);
        setShowSuggestions(features.length > 0);
      } catch {
        // silently ignore suggestion errors
      }
    },
    [userLocation],
  );

  const handleSearchChange = (text: string) => {
    setSearch(text);
    setSearchError('');
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => fetchSuggestions(text), 300);
  };

  // ── Pick a suggestion ────────────────────────────────────────────────────

  const selectSuggestion = (suggestion: Suggestion, activeMapRef: React.RefObject<MapRef>) => {
    const [lng, lat] = suggestion.center;
    const coord: Coord = { lat, lng, label: suggestion.place_name };
    setPin(coord);
    onLocationSelected(coord);
    setSearch(suggestion.place_name);
    setSuggestions([]);
    setShowSuggestions(false);
    setSearchError('');
    activeMapRef.current?.flyTo({ center: [lng, lat], zoom: 15, duration: 800 });
  };

  // ── Explicit search (Enter / button) ─────────────────────────────────────

  const handleSearch = async (activeMapRef: React.RefObject<MapRef>) => {
    const query = search.trim();
    if (!query) return;
    setSearching(true);
    setSearchError('');
    setSuggestions([]);
    setShowSuggestions(false);

    try {
      const res = await fetch(buildGeocodeUrl(query, userLocation, 1));
      const json = await res.json();

      if (!json.features?.length) {
        setSearchError('No matching places found in Kenya');
        return;
      }

      const [lng, lat] = json.features[0].center as [number, number];
      const label = json.features[0].place_name as string;
      const coord: Coord = { lat, lng, label };

      setPin(coord);
      onLocationSelected(coord);
      setSearch(label);

      activeMapRef.current?.flyTo({ center: [lng, lat], zoom: 15, duration: 800 });
    } catch {
      setSearchError('Search failed. Check connection.');
    } finally {
      setSearching(false);
    }
  };

  // ── Use current location ─────────────────────────────────────────────────

  const handleUseMyLocation = async (activeMapRef: React.RefObject<MapRef>) => {
    setLocating(true);
    setSearchError('');
    setSuggestions([]);
    setShowSuggestions(false);
    const loc = await getCurrentDeviceLocation();
    setLocating(false);
    if (!loc) {
      setSearchError('Could not get your current location');
      return;
    }
    setUserLocation(loc);
    setPin(loc);
    onLocationSelected(loc);
    activeMapRef.current?.flyTo({ center: [loc.lng, loc.lat], zoom: 15, duration: 600 });
  };

  // ── Map click ────────────────────────────────────────────────────────────

  const handleMapClick = useCallback(
    (e: MapMouseEvent) => {
      const { lat, lng } = e.lngLat;
      const coord: Coord = { lat, lng };
      setPin(coord);
      onLocationSelected(coord);
      setSuggestions([]);
      setShowSuggestions(false);
    },
    [onLocationSelected],
  );

  // ── Geofence circle layer ─────────────────────────────────────────────────

  const circleLayerStyle: CircleLayer = {
    id: 'geofence-fill',
    type: 'circle',
    paint: {
      'circle-radius': {
        stops: [
          [0, geofenceRadius ? geofenceRadius / 15000 : 0],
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

  // ── Shared: search row + suggestions ────────────────────────────────────

  const renderSearchRow = (activeMapRef: React.RefObject<MapRef>) =>
    showSearch ? (
      <View style={styles.searchWrapper}>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            placeholder={placeholder}
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={handleSearchChange}
            onSubmitEditing={() => handleSearch(activeMapRef)}
            returnKeyType="search"
            autoCorrect={false}
          />
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: markerColor }]}
            onPress={() => handleSearch(activeMapRef)}
            disabled={searching}
          >
            {searching ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <MaterialIcons name="search" size={20} color="#fff" />
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: '#6b7280' }]}
            onPress={() => handleUseMyLocation(activeMapRef)}
            disabled={locating}
          >
            {locating ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <MaterialIcons name="my-location" size={18} color="#fff" />
            )}
          </TouchableOpacity>
        </View>

        {/* Suggestions dropdown */}
        {showSuggestions && suggestions.length > 0 && (
          <View style={styles.suggestionsList}>
            {suggestions.map((s, idx) => (
              <TouchableOpacity
                key={s.id}
                style={[
                  styles.suggestionItem,
                  idx < suggestions.length - 1 && styles.suggestionBorder,
                ]}
                onPress={() => selectSuggestion(s, activeMapRef)}
                activeOpacity={0.7}
              >
                <MaterialIcons name="place" size={14} color="#6b7280" style={styles.suggestionIcon} />
                <Text style={styles.suggestionText} numberOfLines={2}>
                  {s.place_name}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    ) : null;

  // ── Shared: map + badges ─────────────────────────────────────────────────

  const renderMap = (activeMapRef: React.RefObject<MapRef>) => (
    <>
      <Map
        ref={activeMapRef}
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
        {pin && geofenceRadius && (
          <Source id="geofence-src" type="geojson" data={makeCircleGeoJSON(pin.lat, pin.lng)}>
            <Layer {...circleLayerStyle} />
          </Source>
        )}
        {pin && (
          <Marker longitude={pin.lng} latitude={pin.lat} anchor="center">
            <View style={[styles.markerOuter, { borderColor: markerColor }]}>
              <View style={[styles.markerInner, { backgroundColor: markerColor }]} />
            </View>
          </Marker>
        )}
      </Map>

      {pin && (
        <View style={styles.coordBadge}>
          <MaterialIcons name="location-on" size={12} color={markerColor} />
          <Text style={[styles.coordText, { color: markerColor }]}>
            {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
            {pin.label ? `  ·  ${pin.label}` : ''}
          </Text>
        </View>
      )}

      {!pin && (
        <View style={styles.hintBadge}>
          <Text style={styles.hintText}>Click map to place pin</Text>
        </View>
      )}
    </>
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.container, { height }]}>
      {renderSearchRow(mapRef)}

      {searchError ? <Text style={styles.errorText}>{searchError}</Text> : null}

      {renderMap(mapRef)}

      <TouchableOpacity
        style={styles.expandBtn}
        onPress={() => setFullscreen(true)}
        accessibilityLabel="Expand map to full screen"
      >
        <MaterialIcons name="fullscreen" size={18} color="#374151" />
      </TouchableOpacity>

      <Modal visible={fullscreen} animationType="slide" onRequestClose={() => setFullscreen(false)}>
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Pick a location</Text>
            <TouchableOpacity onPress={() => setFullscreen(false)} style={styles.closeBtn}>
              <MaterialIcons name="close" size={22} color="#374151" />
            </TouchableOpacity>
          </View>

          <View style={[styles.container, { flex: 1, borderRadius: 0 }]}>
            {renderSearchRow(fullscreenMapRef)}
            {searchError ? <Text style={styles.errorText}>{searchError}</Text> : null}
            {renderMap(fullscreenMapRef)}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#f1f5f9',
    position: 'relative',
  },
  // ── Search ──────────────────────────────────────────────────────────────
  searchWrapper: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    zIndex: 20,
  },
  searchRow: {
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
  // ── Suggestions dropdown ─────────────────────────────────────────────────
  suggestionsList: {
    marginTop: 4,
    backgroundColor: '#fff',
    borderRadius: 8,
    overflow: 'hidden',
    // @ts-ignore
    boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  suggestionBorder: {
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  suggestionIcon: {
    marginTop: 1,
    marginRight: 8,
    flexShrink: 0,
  },
  suggestionText: {
    flex: 1,
    fontSize: 13,
    color: '#111827',
    lineHeight: 18,
  },
  // ── Errors ───────────────────────────────────────────────────────────────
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
  // ── Marker ───────────────────────────────────────────────────────────────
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
  // ── Badges ───────────────────────────────────────────────────────────────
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
  // ── Expand / fullscreen ──────────────────────────────────────────────────
  expandBtn: {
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
  modalContainer: {
    flex: 1,
    backgroundColor: '#fff',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#f3f4f6',
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#111827',
  },
  closeBtn: {
    padding: 4,
  },
});
