// This file will be used on WEB
import React, { useEffect, useState } from 'react';
import { LoadScript, GoogleMap, Marker } from '@react-google-maps/api';
import { View, Text, StyleSheet } from 'react-native';

// 🔑 Replace with your actual Google Maps API key
const GOOGLE_MAPS_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || 'YOUR_API_KEY_HERE';

const containerStyle = {
  width: '100%',
  height: '100%',
};

const MapPicker = ({ initialRegion, onRegionChange, children }) => {
  const [map, setMap] = useState(null);
  const [isLibLoaded, setIsLibLoaded] = useState(false);

  // Handle map load
  const onLoad = (mapInstance) => {
    setMap(mapInstance);
    setIsLibLoaded(true);
  };

  // Handle map idle (equivalent to onRegionChangeComplete)
  const onIdle = () => {
    if (map && onRegionChange) {
      const center = map.getCenter();
      const bounds = map.getBounds();
      const ne = bounds.getNorthEast();
      const sw = bounds.getSouthWest();

      const latitudeDelta = ne.lat() - sw.lat();
      const longitudeDelta = ne.lng() - sw.lng();

      onRegionChange({
        latitude: center.lat(),
        longitude: center.lng(),
        latitudeDelta,
        longitudeDelta,
      });
    }
  };

  // Fallback if no API key
  if (!GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_API_KEY === 'YOUR_API_KEY_HERE') {
    return (
      <View style={styles.errorContainer}>
        <Text style={styles.errorText}>Google Maps API key is missing.</Text>
        <Text style={styles.subText}>Set EXPO_PUBLIC_GOOGLE_MAPS_API_KEY in your .env file.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <LoadScript
        googleMapsApiKey={GOOGLE_MAPS_API_KEY}
        loadingElement={<View style={styles.loading} />}
        onLoad={() => {}}
      >
        <GoogleMap
          mapContainerStyle={containerStyle}
          center={{
            lat: initialRegion.latitude,
            lng: initialRegion.longitude,
          }}
          zoom={14}
          onLoad={onLoad}
          onIdle={onIdle}
          options={{
            fullscreenControl: true,
            mapTypeControl: true,
            streetViewControl: true,
          }}
        >
          {isLibLoaded && children}
        </GoogleMap>
      </LoadScript>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1 },
  loading: { flex: 1, backgroundColor: '#f3f4f6' },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#fef2f2',
  },
  errorText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#b91c1c',
    textAlign: 'center',
  },
  subText: {
    fontSize: 14,
    color: '#991b1b',
    textAlign: 'center',
    marginTop: 8,
  },
});

export default MapPicker;