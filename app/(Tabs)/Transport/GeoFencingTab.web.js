import React, { useEffect, useRef } from 'react';
import { Animated, View, StyleSheet, Text, Platform } from 'react-native';
import { MapView } from '@rnmapbox/maps'; // Updated import

const MAPBOX_TOKEN = process.env.MAPBOX_ACCESS_TOKEN || 'YOUR_MAPBOX_ACCESS_TOKEN';

export default function GeoFencingTab() {
  const mapContainer = useRef(null);
  const mapInstance = useRef(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (!mapContainer.current || mapInstance.current) return;

    let mounted = true;

    const initMap = async () => {
      try {
        const mapboxModule = await import('mapbox-gl');
        await import('mapbox-gl/dist/mapbox-gl.css');

        if (!mounted) return;
        const mapboxgl = mapboxModule.default ?? mapboxModule;

        mapboxgl.accessToken = MAPBOX_TOKEN;
        mapInstance.current = new mapboxgl.Map({
          container: mapContainer.current,
          style: 'mapbox://styles/mapbox/streets-v11',
          center: [-74.006, 40.7128],
          zoom: 12,
        });

        new mapboxgl.Marker().setLngLat([-74.006, 40.7128]).addTo(mapInstance.current);
      } catch (e) {
        console.warn('Mapbox init failed:', e);
      }
    };

    initMap();

    return () => {
      mounted = false;
      mapInstance.current?.remove();
      mapInstance.current = null;
    };
  }, []);

  if (Platform.OS !== 'web') {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Mapbox is only supported on web in this component.</Text>
      </View>
    );
  }

  if (!MAPBOX_TOKEN || MAPBOX_TOKEN === 'YOUR_MAPBOX_ACCESS_TOKEN') {
    return (
      <View style={styles.container}>
        <Text style={styles.text}>Missing Mapbox token. Set MAPBOX_ACCESS_TOKEN.</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View ref={mapContainer} style={styles.map} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 400 },
  map: { flex: 1, width: '100%', minHeight: 400 },
  text: { fontSize: 16, color: '#666' },
});
