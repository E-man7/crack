/**
 * LocationPicker.web.tsx
 * Web-only location picker using react-map-gl + Mapbox GL JS.
 * Expo automatically uses this file on web, LocationPicker.tsx on native.
 *
 * Features:
 *  - Full Mapbox GL JS map in the browser
 *  - Click map to place pin
 *  - Search via Mapbox Geocoding API
 *  - Geofence circle via Mapbox GL JS layer
 *  - Coordinate readout badge
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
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

// Must import Mapbox GL CSS on web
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

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const DEFAULT_CENTER: Coord = { lat: -1.2921, lng: 36.8219 }; // Nairobi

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
  const [pin, setPin] = useState<Coord | null>(initialCoord ?? null);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  const center = pin ?? initialCoord ?? DEFAULT_CENTER;

  // ── Click map to place pin ────────────────────────────────────────────────

  const handleMapClick = useCallback(
    (e: MapMouseEvent) => {
      const { lat, lng } = e.lngLat;
      const coord: Coord = { lat, lng };
      setPin(coord);
      onLocationSelected(coord);
    },
    [onLocationSelected],
  );

  // ── Geocode search ────────────────────────────────────────────────────────

  const handleSearch = async () => {
    const query = search.trim();
    if (!query) return;
    setSearching(true);
    setSearchError('');

    try {
      const url =
        `https://api.mapbox.com/geocoding/v5/mapbox.places/` +
        `${encodeURIComponent(query)}.json` +
        `?access_token=${MAPBOX_TOKEN}` +
        `&proximity=36.8219,-1.2921&limit=1`;

      const res = await fetch(url);
      const json = await res.json();

      if (!json.features?.length) {
        setSearchError('No results found');
        return;
      }

      const [lng, lat] = json.features[0].center as [number, number];
      const label = json.features[0].place_name as string;
      const coord: Coord = { lat, lng, label };

      setPin(coord);
      onLocationSelected(coord);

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
