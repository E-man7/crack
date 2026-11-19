import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import Mapbox from '@rnmapbox/maps';
import * as Location from 'expo-location';
import ModalScreen from '../../../components/layout/ModalScreen';

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
Mapbox.setAccessToken(MAPBOX_TOKEN);

// Search runs on Google Places (Autocomplete + Details) instead of Mapbox's
// own place index. Mapbox's Kenya POI coverage is thin — well-known local
// businesses (e.g. supermarket chains like Quickmart/Naivas) often return
// "no matching places" — which is the same reason the web LocationPicker
// was migrated to Google Places previously. Mapbox is kept here purely for
// map tile rendering (MapView/Camera/PointAnnotation below), not search.
const GOOGLE_PLACES_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';

export interface Coord {
  lat: number;
  lng: number;
  label?: string;
}

// Google Places Autocomplete prediction shape (no coordinates yet — those
// only come back from the Place Details call, same two-step idea as before).
interface Suggestion {
  placeId: string;
  name: string;
  fullAddress: string;
  placeFormatted: string;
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

const DEFAULT_CENTER: Coord = { lat: -1.2921, lng: 36.8219 }; // Nairobi fallback

// Circular bias covering Nairobi + Kiambu counties. Google Places
// Autocomplete doesn't take a rectangular bbox the way Mapbox's Search Box
// API does — it uses a center point + radius instead, made a hard filter
// via `strictbounds=true`. Centered roughly between Nairobi CBD and Kiambu
// town; 45km comfortably covers both counties from there. Adjust the
// center/radius if results feel clipped near either county's edges.
const SEARCH_BIAS_CENTER: Coord = { lat: -1.15, lng: 36.85 };
const SEARCH_BIAS_RADIUS_METERS = 45000;

/**
 * Minimal RFC4122-ish v4 UUID generator. Google Places Autocomplete uses
 * session tokens the same way Mapbox's Search Box API does — group a run of
 * keystrokes into one billed session, reset after a Place Details call.
 * crypto.randomUUID isn't guaranteed available under Hermes, so this avoids
 * an extra dependency.
 */
function makeSessionToken(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Build a Google Places Autocomplete URL. This is the autocomplete-as-you-type
 * call — returns lightweight predictions (name/address text) but NOT
 * coordinates. Coordinates only come back from the Place Details call.
 */
function buildAutocompleteUrl(query: string, sessionToken: string) {
  const params = new URLSearchParams({
    input: query,
    key: GOOGLE_PLACES_KEY,
    sessiontoken: sessionToken,
    components: 'country:ke',
    location: `${SEARCH_BIAS_CENTER.lat},${SEARCH_BIAS_CENTER.lng}`,
    radius: String(SEARCH_BIAS_RADIUS_METERS),
    strictbounds: 'true',
    language: 'en',
  });
  return `https://maps.googleapis.com/maps/api/place/autocomplete/json?${params}`;
}

/**
 * Build a Google Place Details URL — call this once the user picks a
 * prediction (or you want the top result for an explicit search) to get
 * back the actual coordinates + formatted address.
 */
function buildPlaceDetailsUrl(placeId: string, sessionToken: string) {
  const params = new URLSearchParams({
    place_id: placeId,
    key: GOOGLE_PLACES_KEY,
    sessiontoken: sessionToken,
    fields: 'geometry,formatted_address,name',
  });
  return `https://maps.googleapis.com/maps/api/place/details/json?${params}`;
}

/**
 * Get the device's current location via expo-location — same pattern
 * already used in GeoFencingTab.native.js. (Mapbox.locationManager isn't
 * reliably exposed on the @rnmapbox/maps default export across versions,
 * which is what caused the "Cannot read properties of undefined (reading
 * 'start')" crash when this called Mapbox.locationManager directly.)
 */
async function getCurrentDeviceLocation(): Promise<Coord | null> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;

    const loc = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    if (!loc?.coords) return null;
    return { lat: loc.coords.latitude, lng: loc.coords.longitude };
  } catch {
    return null;
  }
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
  const cameraRef = useRef<Mapbox.Camera>(null);
  const fullscreenCameraRef = useRef<Mapbox.Camera>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One session token per "search conversation". Reset after every retrieve
  // (i.e. after the user actually picks somewhere), per Mapbox's session
  // model — reusing a token across unrelated searches hurts both ranking
  // quality and billing efficiency.
  const sessionToken = useRef<string>(makeSessionToken());

  const [pin, setPin] = useState<Coord | null>(initialCoord ?? null);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [userLocation, setUserLocation] = useState<Coord>(initialCoord ?? DEFAULT_CENTER);
  const [fullscreen, setFullscreen] = useState(false);

  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const center = pin ?? initialCoord ?? userLocation;

  // ── Device location on mount ─────────────────────────────────────────────

  useEffect(() => {
    getCurrentDeviceLocation().then(loc => {
      if (!loc) return;
      setUserLocation(loc);
      if (!pin && !initialCoord) {
        cameraRef.current?.setCamera({
          centerCoordinate: [loc.lng, loc.lat],
          zoomLevel: 13,
          animationDuration: 400,
        });
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialCoord && !pin) setPin(initialCoord);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCoord]);

  // ── Autocomplete: debounced Google Places call as user types ─────────────

  const fetchSuggestions = useCallback(
    async (query: string) => {
      if (query.trim().length < 2) {
        setSuggestions([]);
        setShowSuggestions(false);
        return;
      }
      try {
        const res = await fetch(buildAutocompleteUrl(query, sessionToken.current));
        const json = await res.json();
        if (json.status !== 'OK' && json.status !== 'ZERO_RESULTS') {
          console.warn('Places Autocomplete error:', json.status, json.error_message);
        }
        const results: Suggestion[] = (json.predictions ?? []).map((p: any) => ({
          placeId: p.place_id,
          name: p.structured_formatting?.main_text ?? p.description,
          fullAddress: p.description,
          placeFormatted: p.structured_formatting?.secondary_text ?? '',
        }));
        setSuggestions(results);
        setShowSuggestions(results.length > 0);
      } catch {
        // silently ignore suggestion errors
      }
    },
    [],
  );

  const handleSearchChange = (text: string) => {
    setSearch(text);
    setSearchError('');
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => fetchSuggestions(text), 300);
  };

  // ── Resolve a suggestion's actual coordinates via Place Details ──────────

  const retrieveCoord = async (placeId: string): Promise<Coord | null> => {
    const res = await fetch(buildPlaceDetailsUrl(placeId, sessionToken.current));
    const json = await res.json();
    const result = json.result;
    if (json.status !== 'OK' || !result?.geometry?.location) return null;
    const { lat, lng } = result.geometry.location;
    const label = result.formatted_address ?? result.name ?? '';
    return { lat, lng, label };
  };

  // ── Pick a suggestion ────────────────────────────────────────────────────

  const selectSuggestion = async (
    suggestion: Suggestion,
    activeCameraRef: React.RefObject<Mapbox.Camera>,
  ) => {
    setSuggestions([]);
    setShowSuggestions(false);
    setSearch(suggestion.fullAddress);
    setSearching(true);
    setSearchError('');

    try {
      const coord = await retrieveCoord(suggestion.placeId);
      if (!coord) {
        setSearchError('Could not resolve that location.');
        return;
      }
      setPin(coord);
      onLocationSelected(coord);
      activeCameraRef.current?.setCamera({
        centerCoordinate: [coord.lng, coord.lat],
        zoomLevel: 15,
        animationDuration: 800,
      });
    } catch {
      setSearchError('Could not resolve that location.');
    } finally {
      setSearching(false);
      // Session is "spent" once a place has actually been retrieved —
      // start a fresh token for the next search conversation.
      sessionToken.current = makeSessionToken();
    }
  };

  // ── Explicit search (Enter / button): autocomplete, then details on top hit ─

  const handleSearch = async (activeCameraRef: React.RefObject<Mapbox.Camera>) => {
    const query = search.trim();
    if (!query) return;
    setSearching(true);
    setSearchError('');
    setSuggestions([]);
    setShowSuggestions(false);

    try {
      const res = await fetch(buildAutocompleteUrl(query, sessionToken.current));
      const json = await res.json();
      const top = json.predictions?.[0];

      if (!top) {
        setSearchError('No matching places found in Kenya');
        return;
      }

      const coord = await retrieveCoord(top.place_id);
      if (!coord) {
        setSearchError('Could not resolve that location.');
        return;
      }

      setPin(coord);
      onLocationSelected(coord);
      setSearch(coord.label ?? top.description ?? '');

      activeCameraRef.current?.setCamera({
        centerCoordinate: [coord.lng, coord.lat],
        zoomLevel: 15,
        animationDuration: 800,
      });
    } catch {
      setSearchError('Search failed. Check connection.');
    } finally {
      setSearching(false);
      sessionToken.current = makeSessionToken();
    }
  };

  // ── Use current location ─────────────────────────────────────────────────

  const handleUseMyLocation = async (activeCameraRef: React.RefObject<Mapbox.Camera>) => {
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
    activeCameraRef.current?.setCamera({
      centerCoordinate: [loc.lng, loc.lat],
      zoomLevel: 15,
      animationDuration: 600,
    });
  };

  // ── Map press ────────────────────────────────────────────────────────────

  const handleMapPress = useCallback(
    (feature: any) => {
      const [lng, lat] = feature.geometry.coordinates;
      const coord: Coord = { lat, lng };
      setPin(coord);
      onLocationSelected(coord);
      setSuggestions([]);
      setShowSuggestions(false);
    },
    [onLocationSelected],
  );

  // ── Shared: search row + suggestions ────────────────────────────────────

  const renderSearchRow = (activeCameraRef: React.RefObject<Mapbox.Camera>) =>
    showSearch ? (
      <View style={styles.searchWrapper}>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            placeholder={placeholder}
            placeholderTextColor="#9ca3af"
            value={search}
            onChangeText={handleSearchChange}
            onSubmitEditing={() => handleSearch(activeCameraRef)}
            returnKeyType="search"
            autoCorrect={false}
          />
          <TouchableOpacity
            style={[styles.searchBtn, { backgroundColor: markerColor }]}
            onPress={() => handleSearch(activeCameraRef)}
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
            onPress={() => handleUseMyLocation(activeCameraRef)}
            disabled={locating}
          >
            {locating ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <MaterialIcons name="my-location" size={18} color="#fff" />
            )}
          </TouchableOpacity>
        </View>

        {showSuggestions && suggestions.length > 0 && (
          <View style={styles.suggestionsList}>
            {suggestions.map((s, idx) => (
              <TouchableOpacity
                key={s.placeId}
                style={[
                  styles.suggestionItem,
                  idx < suggestions.length - 1 && styles.suggestionBorder,
                ]}
                onPress={() => selectSuggestion(s, activeCameraRef)}
                activeOpacity={0.7}
              >
                <MaterialIcons name="place" size={14} color="#6b7280" style={styles.suggestionIcon} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.suggestionText} numberOfLines={1}>
                    {s.name}
                  </Text>
                  {!!s.placeFormatted && (
                    <Text style={styles.suggestionSubtext} numberOfLines={1}>
                      {s.placeFormatted}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>
    ) : null;

  // ── Shared: map + badges ─────────────────────────────────────────────────

  const renderMap = (activeCameraRef: React.RefObject<Mapbox.Camera>) => (
    <>
      <Mapbox.MapView
        style={{ width: '100%', height: '100%' }}
        styleURL={Mapbox.StyleURL.Street}
        onPress={handleMapPress}
        attributionEnabled={false}
        logoEnabled={false}
      >
        <Mapbox.Camera
          ref={activeCameraRef}
          defaultSettings={{
            centerCoordinate: [center.lng, center.lat],
            zoomLevel: 13,
          }}
        />

        {pin && geofenceRadius && (
          <Mapbox.ShapeSource id="geofence-src" shape={makeCircleGeoJSON(pin.lat, pin.lng)}>
            <Mapbox.CircleLayer
              id="geofence-fill"
              style={{
                circleRadius: geofenceRadius / 10,
                circleColor: markerColor,
                circleOpacity: 0.15,
                circleStrokeWidth: 2,
                circleStrokeColor: markerColor,
                circleStrokeOpacity: 0.5,
                circlePitchAlignment: 'map',
              }}
            />
          </Mapbox.ShapeSource>
        )}

        {pin && (
          <Mapbox.PointAnnotation id="pin-marker" coordinate={[pin.lng, pin.lat]}>
            <View style={[styles.markerOuter, { borderColor: markerColor }]}>
              <View style={[styles.markerInner, { backgroundColor: markerColor }]} />
            </View>
          </Mapbox.PointAnnotation>
        )}
      </Mapbox.MapView>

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
          <Text style={styles.hintText}>Tap map to place pin</Text>
        </View>
      )}
    </>
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={[styles.container, { height }]}>
      {renderSearchRow(cameraRef)}

      {searchError ? <Text style={styles.errorText}>{searchError}</Text> : null}

      {renderMap(cameraRef)}

      <TouchableOpacity
        style={styles.expandBtn}
        onPress={() => setFullscreen(true)}
        accessibilityLabel="Expand map to full screen"
      >
        <MaterialIcons name="fullscreen" size={18} color="#374151" />
      </TouchableOpacity>

      <ModalScreen visible={fullscreen} animationType="slide" onRequestClose={() => setFullscreen(false)} background="#FFFFFF">
        <View style={styles.modalContainer}>
          <View style={styles.modalHeader}>
            <Text style={styles.modalTitle}>Pick a location</Text>
            <TouchableOpacity onPress={() => setFullscreen(false)} style={styles.closeBtn}>
              <MaterialIcons name="close" size={22} color="#374151" />
            </TouchableOpacity>
          </View>

          <View style={[styles.container, { flex: 1, borderRadius: 0 }]}>
            {renderSearchRow(fullscreenCameraRef)}
            {searchError ? <Text style={styles.errorText}>{searchError}</Text> : null}
            {renderMap(fullscreenCameraRef)}
          </View>
        </View>
      </ModalScreen>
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
    elevation: 2,
  },
  searchBtn: {
    borderRadius: 8,
    width: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionsList: {
    marginTop: 4,
    backgroundColor: '#fff',
    borderRadius: 8,
    overflow: 'hidden',
    elevation: 4,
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
    fontSize: 13,
    fontWeight: '600',
    color: '#111827',
    lineHeight: 18,
  },
  suggestionSubtext: {
    fontSize: 12,
    color: '#6b7280',
    lineHeight: 16,
    marginTop: 1,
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
  expandBtn: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    zIndex: 11,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderRadius: 8,
    padding: 6,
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
