import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  Text,
  Platform,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import * as Location from 'expo-location'; // Optional but recommended

// Fallback if no initial location
const FALLBACK_COORD = { latitude: -1.286389, longitude: 36.817223 };

const MapPicker = ({
  onCoordinateSelected,
  initialCoordinate, // Accepts: [lng, lat] OR { latitude, longitude }
  onAddressResolved, // Optional callback: (address) => void
  style,
}) => {
  const [region, setRegion] = useState(null);
  const [markerCoord, setMarkerCoord] = useState(null);
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const mapRef = useRef(null);

  // Normalize initial coordinate
  const parseInitialCoord = (coord) => {
    if (!coord) return null;
    if (Array.isArray(coord) && coord.length >= 2) {
      return { latitude: coord[1], longitude: coord[0] };
    }
    if (typeof coord === 'object' && coord.latitude != null && coord.longitude != null) {
      return { latitude: Number(coord.latitude), longitude: Number(coord.longitude) };
    }
    return null;
  };

  // Reverse geocode coordinates to address
  const reverseGeocode = async (lat, lng) => {
    if (Platform.OS === 'web') return;
    try {
      const result = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (Array.isArray(result) && result.length > 0) {
        const addr = result[0];
        const parts = [addr.name, addr.street, addr.city, addr.region, addr.postalCode].filter(Boolean);
        const fullAddress = parts.length > 0 ? parts.join(', ') : `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        setAddress(fullAddress);
        onAddressResolved?.(fullAddress);
      } else {
        setAddress(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
      }
    } catch (err) {
      console.warn('Reverse geocode failed:', err.message || err);
      setAddress(`${lat.toFixed(4)}, ${lng.toFixed(4)}`);
    }
  };

  // Handle map press
  const handleMapPress = async (event) => {
    const { latitude, longitude } = event.nativeEvent.coordinate;
    const newCoord = { latitude, longitude };
    setMarkerCoord(newCoord);
    onCoordinateSelected([longitude, latitude]); // [lng, lat]
    await reverseGeocode(latitude, longitude);
  };

  // Initialize map
  useEffect(() => {
    let isMounted = true;

    const initMap = async () => {
      let initial = parseInitialCoord(initialCoordinate);

      if (!initial) {
        try {
          const { status } = await Location.requestForegroundPermissionsAsync();
          if (status === 'granted') {
            // Add timeout to avoid hanging
            const location = await Promise.race([
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
              new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000))
            ]);
            initial = {
              latitude: location.coords.latitude,
              longitude: location.coords.longitude,
            };
          }
        } catch (e) {
          // Permission denied or timeout
        }
      }
      if (!initial) {
        initial = FALLBACK_COORD;
      }

      if (isMounted) {
        setRegion({
          latitude: initial.latitude,
          longitude: initial.longitude,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        });
        setMarkerCoord(initial);
        await reverseGeocode(initial.latitude, initial.longitude);
        setLoading(false);
      }
    };

    initMap();

    return () => {
      isMounted = false;
    };
  }, []);

  // Optional: Add place search (requires Google Places API or Mapbox)
  // For simplicity, we'll skip full autocomplete, but you can integrate:
  // - react-native-google-places-autocomplete
  // - expo-location + forward geocoding

  if (Platform.OS === 'web') {
    // Use web version
    const MapPickerWeb = require('./MapPicker.web').default;
    return <MapPickerWeb />;
  }

  if (loading) {
    return (
      <View style={[styles.container, styles.center]}>
        <ActivityIndicator size="large" color="#1e40af" />
        <Text style={styles.loadingText}>Loading map...</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, style]}>
      {/* Optional: Search input (commented out for simplicity) */}
      {/* 
      <TextInput
        style={styles.searchInput}
        placeholder="Search address or place"
        value={searchQuery}
        onChangeText={setSearchQuery}
      />
      */}

      <MapView
        ref={mapRef}
        style={styles.map}
        region={region}
        onRegionChangeComplete={(newRegion) => setRegion(newRegion)}
        onPress={handleMapPress}
        showsUserLocation={true}
        showsMyLocationButton={true}
        provider={PROVIDER_GOOGLE}
      >
        {markerCoord && (
          <Marker
            coordinate={markerCoord}
            title="Selected Location"
            description={address}
            draggable
            onDragEnd={(e) => {
              const { latitude, longitude } = e.nativeEvent.coordinate;
              setMarkerCoord({ latitude, longitude });
              onCoordinateSelected([longitude, latitude]);
              reverseGeocode(latitude, longitude);
            }}
          />
        )}
      </MapView>

      {markerCoord && (
        <View style={styles.addressContainer}>
          <Text numberOfLines={2} style={styles.addressText}>
            {address || `${markerCoord.latitude.toFixed(4)}, ${markerCoord.longitude.toFixed(4)}`}
          </Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    height: 300,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 8,
    color: '#475569',
  },
  map: {
    flex: 1,
  },
  webNotice: {
    flex: 1,
    padding: 16,
    color: '#dc2626',
    textAlign: 'center',
    backgroundColor: '#fee',
  },
  // searchInput: {
  //   height: 40,
  //   paddingHorizontal: 12,
  //   fontSize: 16,
  //   backgroundColor: 'white',
  //   zIndex: 1,
  //   margin: 8,
  //   borderRadius: 6,
  //   borderWidth: 1,
  //   borderColor: '#e2e8f0',
  // },
  addressContainer: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    backgroundColor: 'rgba(255,255,255,0.9)',
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  addressText: {
    fontSize: 14,
    color: '#1e293b',
  },
});

export default MapPicker;