import React from 'react';
import { View, Text, StyleSheet, Alert, TouchableOpacity } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';

const getStyles = (isDarkMode) => StyleSheet.create({
  container: {
    flex: 1,
    padding: 0,
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
  },
  header: {
    width: '100%',
    backgroundColor: isDarkMode ? '#181A20' : '#037f8c',
    paddingTop: 20,
    paddingBottom: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 24,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#fff',
    textAlign: 'center',
  },
  content: {
    flex: 1,
    justifyContent: 'flex-start',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  backgroundIconWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 0,
  },
  backgroundIcon: {
    opacity: 0.13,
  },
  blurOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: isDarkMode ? 'rgba(24,26,32,0.45)' : 'rgba(255,255,255,0.45)', // reduced opacity
    zIndex: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  infoSection: {
    // Remove absolute positioning so it fits inline
    alignItems: 'center',
    zIndex: 20,
    paddingHorizontal: 24,
    marginVertical: 10,
  },
  subtitle: {
    fontSize: 18,
    color: isDarkMode ? '#BBB' : '#555',
    marginBottom: 20,
    textAlign: 'center',
    fontWeight: 'bold',
  },
  description: {
    fontSize: 16,
    color: isDarkMode ? '#BBB' : '#666',
    textAlign: 'center',
    lineHeight: 24,
  },
  featureCard: {
    width: '90%',
    backgroundColor: isDarkMode ? '#222' : '#f7fafc',
    borderRadius: 16,
    padding: 18,
    marginVertical: 10,
    alignItems: 'center',
    opacity: 0.95,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  featureIcon: {
    marginBottom: 8,
  },
  featureTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: isDarkMode ? '#fff' : '#037f8c',
    marginBottom: 4,
  },
  featureDesc: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#555',
    textAlign: 'center',
  },
  mockMap: {
    width: '90%',
    height: 160,
    borderRadius: 16,
    backgroundColor: isDarkMode ? '#181A20' : '#e0f7fa',
    marginTop: 18,
    marginBottom: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: isDarkMode ? '#333' : '#b2ebf2',
  },
  mockMapText: {
    color: '#888',
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
  },
});

const TripMonitorScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode);

  const handleComingSoon = () => {
    Alert.alert('Coming Soon', 'This feature will be available soon.');
  };

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#fff'} topColor={isDarkMode ? '#181A20' : '#037f8c'}>
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Trip Monitor</Text>
      </View>
      <View style={styles.content}>
        <TouchableOpacity style={styles.featureCard} onPress={handleComingSoon}>
          <MaterialIcons name="edit-location-alt" size={36} color="#0984e3" style={styles.featureIcon} />
          <Text style={styles.featureTitle}>Add or Edit Drop-off</Text>
          <Text style={styles.featureDesc}>Change your child's drop-off point for today's trip.</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.featureCard} onPress={handleComingSoon}>
          <MaterialIcons name="gps-fixed" size={36} color="#037f8c" style={styles.featureIcon} />
          <Text style={styles.featureTitle}>View Current Location</Text>
          <Text style={styles.featureDesc}>See the bus's live location on the map.</Text>
        </TouchableOpacity>
        {/* Info section between the two cards */}
        <View style={styles.infoSection}>
          <View style={{
            position: 'absolute',
            top: 0, left: 0, right: 0, bottom: 0,
            justifyContent: 'center',
            alignItems: 'center',
            zIndex: 0,
          }}>
            <MaterialIcons
              name="gps-fixed"
              size={100}
              color={isDarkMode ? "#0984e3" : "#037f8c"}
              style={{ opacity: 0.18 }}
            />
          </View>
          <View style={{ zIndex: 1 }}>
            <Text style={styles.subtitle}>Coming Soon!</Text>
            <Text style={styles.description}>
              We're working on this exciting new feature.{"\n\n"}
              The Trip Monitor will allow you to track school trips in real-time with GPS technology.
            </Text>
          </View>
        </View>
        <TouchableOpacity style={styles.featureCard} onPress={handleComingSoon}>
          <MaterialIcons name="summarize" size={36} color="#f59e0b" style={styles.featureIcon} />
          <Text style={styles.featureTitle}>Transport Summary</Text>
          <Text style={styles.featureDesc}>Get a summary of today's trip and drop-off status.</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.mockMap} onPress={handleComingSoon}>
          <MaterialIcons name="map" size={60} color="#b2bec3" />
          <Text style={styles.mockMapText}>Map Preview</Text>
        </TouchableOpacity>
        {/* Blur overlay above cards */}
        <View style={styles.blurOverlay} pointerEvents="none" />
      </View>
    </View>
    </Screen>
  );
};

export default TripMonitorScreen;