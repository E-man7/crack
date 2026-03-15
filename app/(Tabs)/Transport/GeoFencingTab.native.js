import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Text,
  Platform,
  ActivityIndicator,
  Animated,
  TextInput,
  TouchableOpacity,
  Alert,
} from 'react-native';

import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';

const MAP_INIT_TIMEOUT = 8000;
const GEOCODE_PRECISION = 5;

// Conditionally import MapView and Marker only on native
let MapView, Marker, PROVIDER_GOOGLE;
if (Platform.OS !== 'web') {
  try {
    const MapsModule = require('react-native-maps');
    MapView = MapsModule.default;
    Marker = MapsModule.Marker;
    PROVIDER_GOOGLE = MapsModule.PROVIDER_GOOGLE;
  } catch (e) {
    console.warn('react-native-maps not available:', e.message);
  }
}

const MapPicker = ({
  onLocationResolved,
  schoolLocation,
  initialCoordinate,
  mode = 'pickup',
  style,
}) => {
  const [region, setRegion] = useState(null);
  const [address, setAddress] = useState('Drag map to choose location');
  const [isResolving, setIsResolving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [hasInteracted, setHasInteracted] = useState(false);
  const [manualLat, setManualLat] = useState('');
  const [manualLng, setManualLng] = useState('');
  const [isLatValid, setIsLatValid] = useState(true);
  const [isLngValid, setIsLngValid] = useState(true);
  const mapRef = useRef(null);
  const bounceAnim = useRef(new Animated.Value(0)).current;
  const debouncedGeocode = useRef(null);
  const initTimeoutRef = useRef(null);
  const lastGeocoded = useRef({ lat: null, lng: null });
  const onLocationResolvedRef = useRef(onLocationResolved);

  // Update ref when callback changes
  useEffect(() => {
    onLocationResolvedRef.current = onLocationResolved;
  }, [onLocationResolved]);

  // ✅ NEW: Strict coordinate parser with format flexibility
  const parseCoord = (coord) => {
    if (!coord) return null;

    let lat, lng;

    // Handle array: [lng, lat]
    if (Array.isArray(coord) && coord.length >= 2) {
      lng = parseFloat(coord[0]);
      lat = parseFloat(coord[1]);
    }
    // Handle object: {latitude, longitude} or {lat, lng}
    else if (typeof coord === 'object') {
      lat = parseFloat(coord.latitude ?? coord.lat);
      lng = parseFloat(coord.longitude ?? coord.lng);
    }

    // Validate numbers
    if (isNaN(lat) || isNaN(lng)) return null;
    if (lat < -90 || lat > 90) return null;
    if (lng < -180 || lng > 180) return null;

    return { latitude: lat, longitude: lng };
  };

  const isValidCoordinate = (lat, lng) => {
    const latNum = typeof lat === 'string' ? parseFloat(lat) : lat;
    const lngNum = typeof lng === 'string' ? parseFloat(lng) : lng;
    return (
      !isNaN(latNum) &&
      !isNaN(lngNum) &&
      latNum >= -90 &&
      latNum <= 90 &&
      lngNum >= -180 &&
      lngNum <= 180
    );
  };

  // ✅ NEW: Real-time validation helpers
  const validateLat = (val) => {
    const num = parseFloat(val);
    return !isNaN(num) && num >= -90 && num <= 90;
  };

  const validateLng = (val) => {
    const num = parseFloat(val);
    return !isNaN(num) && num >= -180 && num <= 180;
  };

  // ✅ Emit location using ref (not as dependency)
  const emitLocation = useCallback((lat, lng, addr) => {
    onLocationResolvedRef.current?.({ lat, lng, address: addr });
  }, []);

  // ✅ Reverse geocode WITHOUT circular dependencies
  const reverseGeocode = useCallback(async (lat, lng) => {
    if (Platform.OS === 'web') {
      const coordStr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      setAddress(coordStr);
      emitLocation(lat, lng, coordStr);
      return;
    }

    setIsResolving(true);
    try {
      const result = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (Array.isArray(result) && result.length > 0) {
        const addr = result[0];
        const parts = [addr.name, addr.street, addr.city].filter(Boolean);
        const fullAddress = parts.join(', ') || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        setAddress(fullAddress);
        emitLocation(lat, lng, fullAddress);
      } else {
        const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        setAddress(fallback);
        emitLocation(lat, lng, fallback);
      }
    } catch (err) {
      console.warn('Geocode failed:', err.message);
      const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
      setAddress(fallback);
      emitLocation(lat, lng, fallback);
    } finally {
      setIsResolving(false);
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
    }
  }, [emitLocation]);

  // ✅ Handle region change WITHOUT reverseGeocode in deps
  const handleRegionChangeComplete = useCallback((newRegion) => {
    if (!isValidCoordinate(newRegion.latitude, newRegion.longitude)) return;

    setRegion(newRegion);
    setError(null);

    if (!hasInteracted) setHasInteracted(true);

    const { latitude: lat, longitude: lng } = newRegion;
    const roundedLat = parseFloat(lat.toFixed(GEOCODE_PRECISION));
    const roundedLng = parseFloat(lng.toFixed(GEOCODE_PRECISION));

    const last = lastGeocoded.current;
    if (last.lat === roundedLat && last.lng === roundedLng) {
      return;
    }

    lastGeocoded.current = { lat: roundedLat, lng: roundedLng };

    if (debouncedGeocode.current) clearTimeout(debouncedGeocode.current);
    debouncedGeocode.current = setTimeout(() => {
      reverseGeocode(roundedLat, roundedLng);
    }, 400);

    Animated.sequence([
      Animated.timing(bounceAnim, { toValue: 1, duration: 150, useNativeDriver: true }),
      Animated.timing(bounceAnim, { toValue: 0, duration: 150, useNativeDriver: true }),
    ]).start();
  }, [bounceAnim, hasInteracted, reverseGeocode]);

  // ✅ Context-aware fallback
  const getFallbackCoordinate = useCallback(async () => {
    if (Platform.OS !== 'web') {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const loc = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Low,
            timeout: 3000,
          });
          if (loc?.coords) {
            return {
              latitude: loc.coords.latitude,
              longitude: loc.coords.longitude,
            };
          }
        }
      } catch (err) {
        console.warn('Could not get device location for fallback:', err);
      }
    }

    Alert.alert(
      '📍 Location Needed',
      'Your location could not be determined. Please choose a point on the map or enter coordinates manually.',
      [{ text: 'OK' }]
    );

    return { latitude: 0, longitude: 0 };
  }, []);

  // Initialize map with region
  useEffect(() => {
    let isMounted = true;

    const init = async () => {
      try {
        let center = parseCoord(initialCoordinate);

        if (!center && schoolLocation?.latitude && schoolLocation?.longitude) {
          center = parseCoord({
            latitude: schoolLocation.latitude,
            longitude: schoolLocation.longitude,
          });
        }

        if (!center && Platform.OS !== 'web') {
          try {
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status === 'granted') {
              const loc = await Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
                timeout: 5000,
              });
              if (loc?.coords) {
                center = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
              }
            }
          } catch (locErr) {
            console.warn('Device location unavailable:', locErr.message);
          }
        }

        if (!center) {
          center = await getFallbackCoordinate();
        }

        if (!isValidCoordinate(center.latitude, center.longitude)) {
          center = await getFallbackCoordinate();
        }

        if (isMounted) {
          const region = {
            ...center,
            latitudeDelta: 0.01,
            longitudeDelta: 0.01,
          };
          setRegion(region);
          setManualLat(center.latitude.toString());
          setManualLng(center.longitude.toString());

          const initialAddr = `${center.latitude.toFixed(5)}, ${center.longitude.toFixed(5)}`;
          setAddress(initialAddr);

          lastGeocoded.current = {
            lat: parseFloat(center.latitude.toFixed(GEOCODE_PRECISION)),
            lng: parseFloat(center.longitude.toFixed(GEOCODE_PRECISION)),
          };

          reverseGeocode(center.latitude, center.longitude);
          setLoading(false);
          setError(null);
        }
      } catch (err) {
        console.error('Map initialization error:', err);
        if (isMounted) {
          setError(err.message);
          const fallback = { latitude: 0, longitude: 0 };
          const region = {
            ...fallback,
            latitudeDelta: 0.01,
            longitudeDelta: 0.01,
          };
          setRegion(region);
          setManualLat(fallback.latitude.toString());
          setManualLng(fallback.longitude.toString());

          const initialAddr = `${fallback.latitude.toFixed(5)}, ${fallback.longitude.toFixed(5)}`;
          setAddress(initialAddr);

          lastGeocoded.current = {
            lat: parseFloat(fallback.latitude.toFixed(GEOCODE_PRECISION)),
            lng: parseFloat(fallback.longitude.toFixed(GEOCODE_PRECISION)),
          };

          reverseGeocode(fallback.latitude, fallback.longitude);
          setLoading(false);
        }
      }
    };

    init();

    initTimeoutRef.current = setTimeout(() => {
      if (isMounted && loading) {
        console.warn('Map init timeout – forcing fallback');
        const fallback = { latitude: 0, longitude: 0 };
        const region = {
          ...fallback,
          latitudeDelta: 0.01,
          longitudeDelta: 0.01,
        };
        setRegion(region);
        setManualLat(fallback.latitude.toString());
        setManualLng(fallback.longitude.toString());

        const initialAddr = `${fallback.latitude.toFixed(5)}, ${fallback.longitude.toFixed(5)}`;
        setAddress(initialAddr);

        reverseGeocode(fallback.latitude, fallback.longitude);
        setLoading(false);
      }
    }, MAP_INIT_TIMEOUT);

    return () => {
      isMounted = false;
      if (initTimeoutRef.current) clearTimeout(initTimeoutRef.current);
      if (debouncedGeocode.current) clearTimeout(debouncedGeocode.current);
    };
  }, [initialCoordinate, schoolLocation, reverseGeocode, getFallbackCoordinate]);

  // ✅ NEW: Handle school marker tap
  const handleSchoolMarkerPress = useCallback(() => {
    const lat = parseFloat(schoolLocation.latitude);
    const lng = parseFloat(schoolLocation.longitude);
    if (!isNaN(lat) && !isNaN(lng) && isValidCoordinate(lat, lng)) {
      reverseGeocode(lat, lng);
    }
  }, [schoolLocation, reverseGeocode]);

  const handleManualCoordinates = useCallback(() => {
    const lat = parseFloat(manualLat);
    const lng = parseFloat(manualLng);

    if (!isValidCoordinate(lat, lng)) {
      setError('Invalid coordinates. Latitude: -90 to 90, Longitude: -180 to 180');
      return;
    }

    setRegion({
      latitude: lat,
      longitude: lng,
      latitudeDelta: 0.01,
      longitudeDelta: 0.01,
    });

    lastGeocoded.current = { lat: null, lng: null };
    reverseGeocode(lat, lng);
    setError(null);
  }, [manualLat, manualLng, reverseGeocode]);

  if (error && !region) {
    return (
      <View style={[styles.centered, style]}>
        <Text style={styles.errorText}>⚠️ Map Error</Text>
        <Text style={styles.errorDetails}>{error}</Text>
      </View>
    );
  }

  if (loading || !region) {
    return (
      <View style={[styles.centered, style]}>
        <ActivityIndicator size="large" color="#1e40af" />
        <Text style={styles.loadingText}>Finding your location...</Text>
      </View>
    );
  }

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.container, style]}>
        <View style={styles.webFallback}>
          <Text style={styles.webTitle}>📍 Select Location</Text>
          <Text style={styles.webSubtitle}>Enter coordinates or use a map service</Text>

          <View style={styles.webForm}>
            <View style={styles.webInputGroup}>
              <Text style={styles.webLabel}>Latitude</Text>
              <TextInput
                style={[styles.webInput, !isLatValid && styles.webInputError]}
                placeholder="-1.286389"
                value={manualLat}
                onChangeText={(text) => {
                  setManualLat(text);
                  setIsLatValid(validateLat(text));
                }}
                keyboardType="decimal-pad"
                placeholderTextColor="#9ca3af"
              />
              {!isLatValid && manualLat && (
                <Text style={styles.webValidationError}>Invalid latitude</Text>
              )}
            </View>

            <View style={styles.webInputGroup}>
              <Text style={styles.webLabel}>Longitude</Text>
              <TextInput
                style={[styles.webInput, !isLngValid && styles.webInputError]}
                placeholder="36.817223"
                value={manualLng}
                onChangeText={(text) => {
                  setManualLng(text);
                  setIsLngValid(validateLng(text));
                }}
                keyboardType="decimal-pad"
                placeholderTextColor="#9ca3af"
              />
              {!isLngValid && manualLng && (
                <Text style={styles.webValidationError}>Invalid longitude</Text>
              )}
            </View>
          </View>

          <TouchableOpacity
            style={[
              styles.webButton,
              (!isLatValid || !isLngValid) && styles.webButtonDisabled
            ]}
            onPress={handleManualCoordinates}
            disabled={!isLatValid || !isLngValid}
          >
            <Text style={styles.webButtonText}>Set Location</Text>
          </TouchableOpacity>

          {address && (
            <View style={styles.webAddressBox}>
              <Text style={styles.webAddressLabel}>Selected:</Text>
              <Text style={styles.webAddressText}>{address}</Text>
            </View>
          )}

          {error && (
            <View style={styles.webErrorBox}>
              <Text style={styles.webErrorText}>{error}</Text>
            </View>
          )}
        </View>
      </View>
    );
  }

  const pinScale = bounceAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.2],
  });

  return (
    <View style={[styles.container, style]}>
      {MapView && Marker ? (
        <MapView
          ref={mapRef}
          style={styles.map}
          region={region}
          onRegionChangeComplete={handleRegionChangeComplete}
          showsUserLocation={true}
          showsMyLocationButton={true}
          provider={PROVIDER_GOOGLE}
          loadingEnabled={true}
          moveOnMarkerPress={false}
          loadingIndicatorColor="#1e40af"
        >
          {/* ✅ Interactive School Marker */}
          {schoolLocation?.latitude && schoolLocation?.longitude && (
            <Marker
              coordinate={{
              latitude: parseFloat(schoolLocation.latitude),
              longitude: parseFloat(schoolLocation.longitude),
            }}
            title="🏫 School"
            pinColor="blue"
            draggable={false}
            onPress={handleSchoolMarkerPress}
            />
          )}
        </MapView>
      ) : (
        <View style={[styles.map, { justifyContent: 'center', alignItems: 'center' }]}>
          <Text style={{ color: '#666', fontSize: 16, textAlign: 'center' }}>
            Map not available on web.{'\n'}Use a native app or development build.
          </Text>
        </View>
      )}

      <Animated.View
        style={[
          styles.fixedPinContainer,
          { transform: [{ scale: pinScale }] }
        ]}
        pointerEvents="none"
      >
        <View style={styles.pinShadow} />
        <View style={styles.pin}>
          <View style={styles.pinDot} />
        </View>
      </Animated.View>

      <View style={styles.addressBanner}>
        <Text style={styles.addressText} numberOfLines={2}>
          {isResolving ? 'Resolving address...' : !hasInteracted ? 'Drag map to choose location' : address}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
    minHeight: 200,
  },
  map: {
    flex: 1,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f8fafc',
    minHeight: 200,
  },
  loadingText: {
    marginTop: 8,
    color: '#475569',
    fontSize: 14,
  },
  errorText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#dc2626',
    marginBottom: 8,
  },
  errorDetails: {
    fontSize: 12,
    color: '#991b1b',
    textAlign: 'center',
    paddingHorizontal: 20,
  },
  fixedPinContainer: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    marginLeft: -20,
    marginTop: -40,
    alignItems: 'center',
    zIndex: 100,
  },
  pinShadow: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#000',
    opacity: 0.1,
    position: 'absolute',
    top: 10,
  },
  pin: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1e40af',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: 'white',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
  },
  pinDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'white',
  },
  addressBanner: {
    position: 'absolute',
    bottom: 20,
    left: 20,
    right: 20,
    backgroundColor: 'white',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 5,
    zIndex: 50,
  },
  addressText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#1e293b',
    textAlign: 'center',
  },
  webFallback: {
    flex: 1,
    padding: 24,
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
  },
  webTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1e293b',
    marginBottom: 4,
    textAlign: 'center',
  },
  webSubtitle: {
    fontSize: 14,
    color: '#64748b',
    marginBottom: 24,
    textAlign: 'center',
  },
  webForm: {
    marginBottom: 16,
  },
  webInputGroup: {
    marginBottom: 12,
  },
  webLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 4,
  },
  webInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1e293b',
    backgroundColor: 'white',
  },
  webInputError: {
    borderColor: '#ef4444',
    backgroundColor: '#fef2f2',
  },
  webValidationError: {
    fontSize: 12,
    color: '#dc2626',
    marginTop: 4,
  },
  webButton: {
    backgroundColor: '#1e40af',
    borderRadius: 8,
    paddingVertical: 12,
    marginBottom: 16,
  },
  webButtonDisabled: {
    backgroundColor: '#9ca3af',
  },
  webButtonText: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  webAddressBox: {
    backgroundColor: '#dbeafe',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  webAddressLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0369a1',
    marginBottom: 4,
  },
  webAddressText: {
    fontSize: 14,
    color: '#0c4a6e',
  },
  webErrorBox: {
    backgroundColor: '#fee2e2',
    borderRadius: 8,
    padding: 12,
  },
  webErrorText: {
    fontSize: 14,
    color: '#991b1b',
  },
});

export default MapPicker;