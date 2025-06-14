import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme

const getStyles = (isDarkMode) => StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  icon: {
    marginBottom: 30,
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    marginBottom: 10,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 18,
    color: isDarkMode ? '#BBB' : '#555',
    marginBottom: 20,
    textAlign: 'center',
  },
  description: {
    fontSize: 16,
    color: isDarkMode ? '#BBB' : '#666',
    textAlign: 'center',
    lineHeight: 24,
  },
});

const TripMonitorScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode);

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <MaterialIcons name="gps-fixed" size={100} color={isDarkMode ? "#0984e3" : "#037f8c"} style={styles.icon} />
        <Text style={styles.title}>Coming Soon!</Text>
        <Text style={styles.subtitle}>We're working on this exciting new feature.</Text>
        <Text style={styles.description}>
          The Trip Monitor will allow you to track school trips in real-time with GPS technology.
        </Text>
      </View>
    </View>
  );
};

export default TripMonitorScreen;