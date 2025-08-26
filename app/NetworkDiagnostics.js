// NetworkDiagnostics.js
import React, { useState, useEffect } from 'react';
import { View, Text, Button, StyleSheet, ScrollView } from 'react-native';
import * as Network from 'expo-network';
import supabase from './supabase'; // Your Supabase client

export default function NetworkDiagnostics() {
  const [networkInfo, setNetworkInfo] = useState(null);
  const [supabaseStatus, setSupabaseStatus] = useState(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    // Initial check
    checkNetworkAndSupabase();
  }, []);

  const checkNetworkAndSupabase = async () => {
    setChecking(true);
    setNetworkInfo(null);
    setSupabaseStatus(null);

    try {
      // Check network state
      const networkState = await Network.getNetworkStateAsync();
      setNetworkInfo(networkState);

      // Test Supabase connectivity
      const { data, error } = await supabase.auth.getUser();
      setSupabaseStatus(error ? 'Error' : 'Connected');
    } catch (error) {
      console.error('Error checking network or Supabase status:', error);
    } finally {
      setChecking(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Network and Supabase Diagnostics</Text>

      <View style={styles.section}>
        <Text style={styles.header}>Network Information</Text>
        {checking ? (
          <Text>Checking...</Text>
        ) : networkInfo ? (
          <View>
            <Text>Status: {networkInfo.isConnected ? 'Online' : 'Offline'}</Text>
            <Text>Type: {networkInfo.type}</Text>
            <Text>Details: {JSON.stringify(networkInfo, null, 2)}</Text>
          </View>
        ) : (
          <Text>No network information available.</Text>
        )}
      </View>

      <View style={styles.section}>
        <Text style={styles.header}>Supabase Status</Text>
        {checking ? (
          <Text>Checking...</Text>
        ) : (
          <Text>Status: {supabaseStatus || 'Unknown'}</Text>
        )}
      </View>

      <Button title="Retry" onPress={checkNetworkAndSupabase} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 24,
    textAlign: 'center',
  },
  section: {
    marginBottom: 24,
    padding: 16,
    borderRadius: 8,
    backgroundColor: '#f9f9f9',
    elevation: 1,
  },
  header: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 12,
  },
});