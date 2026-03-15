import React from 'react';
import { View, Text, StyleSheet } from 'react-native';

export default function GeoFencingTab() {
  return (
    <View style={styles.container}>
      <Text style={styles.text}>Map view is not available on web.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  text: { fontSize: 16, color: '#666' },
});
