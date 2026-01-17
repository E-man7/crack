// GeoFencingTab.js
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import tw from 'twrnc';
import { MaterialIcons } from '@expo/vector-icons';
import supabase from '../../../supabase';

const GeoFencingTab = () => {
  const [busLocation, setBusLocation] = useState(null);
  const [stops, setStops] = useState([]);
  const [routeId, setRouteId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeAssignment, setActiveAssignment] = useState(null);

  // Fetch active route assignment (from route_assignments)
  useEffect(() => {
    const fetchActiveRoute = async () => {
      try {
        // Get active route assignment for any bus
        const { data: assignments } = await supabase
          .from('route_assignments')
          .select('route_id, bus_id')
          .eq('status', 'active')
          .limit(1);

        if (assignments && assignments.length > 0) {
          const assignment = assignments[0];
          setRouteId(assignment.route_id);
          setActiveAssignment(assignment);
          await loadStops(assignment.route_id);
        }
      } catch (err) {
        console.error('Failed to fetch active route:', err);
        Alert.alert('Error', 'Could not load active route');
      } finally {
        setLoading(false);
      }
    };

    fetchActiveRoute();
  }, []);

  const loadStops = async (id) => {
    try {
      const { data } = await supabase
        .from('stops')
        .select('*')
        .eq('route_id', id)
        .order('order_number');
      setStops(data || []);
    } catch (err) {
      console.error('Failed to load stops:', err);
    }
  };

  // Listen to NEW gps_logs for real-time bus location
  useEffect(() => {
    if (!activeAssignment?.bus_id) return;

    const gpsChannel = supabase
      .channel('gps-logs')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'gps_logs',
          filter: `bus_id=eq.${activeAssignment.bus_id}`,
        },
        (payload) => {
          const { latitude, longitude } = payload.new;
          setBusLocation({ lat: latitude, lng: longitude });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(gpsChannel);
    };
  }, [activeAssignment?.bus_id]);

  // Optional: Fetch latest known location on mount
  useEffect(() => {
    if (!activeAssignment?.bus_id) return;
    const fetchLatestLocation = async () => {
      const { data } = await supabase
        .from('gps_logs')
        .select('latitude, longitude')
        .eq('bus_id', activeAssignment.bus_id)
        .order('created_at', { ascending: false })
        .limit(1)
        .single();
      if (data) {
        setBusLocation({ lat: data.latitude, lng: data.longitude });
      }
    };
    fetchLatestLocation();
  }, [activeAssignment?.bus_id]);

  if (loading) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50`}>
        <ActivityIndicator size="large" color="#3b82f6" />
      </View>
    );
  }

  if (!routeId) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-gray-50 p-5`}>
        <MaterialIcons name="location-off" size={48} color="#ef4444" style={tw`mb-4`} />
        <Text style={tw`text-lg font-bold text-gray-900 mb-2`}>No Active Route</Text>
        <Text style={tw`text-gray-600 text-center`}>
          Please start a route assignment to enable live tracking
        </Text>
      </View>
    );
  }

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      {/* Map View */}
      <MapView
        style={tw`flex-1`}
        initialRegion={{
          latitude: -1.286389,
          longitude: 36.817223,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        }}
      >
        {/* Bus Marker */}
        {busLocation && (
          <Marker
            coordinate={busLocation}
            title="🚌 Bus"
            pinColor="blue"
          />
        )}

        {/* Stop Markers */}
        {stops.map((stop) => (
          <Marker
            key={stop.id}
            coordinate={{ latitude: stop.latitude, longitude: stop.longitude }}
            title={stop.stop_name}
            description={`Radius: ${stop.geofence_radius || 100}m`}
            pinColor={stop.is_school ? 'green' : 'red'}
          />
        ))}
      </MapView>

      {/* Control Panel */}
      <View style={tw`bg-white border-t border-gray-200 p-4`}>
        <View style={tw`flex-row items-center justify-between mb-2`}>
          <Text style={tw`font-semibold text-gray-800`}>Live Geofencing</Text>
          <Text style={tw`text-sm text-gray-600`}>{stops.length} stops</Text>
        </View>

        {busLocation ? (
          <View style={tw`bg-blue-50 rounded-lg p-3 border border-blue-200`}>
            <Text style={tw`text-xs text-blue-600 font-semibold mb-1`}>BUS LOCATION</Text>
            <Text style={tw`text-sm text-blue-800`}>
              {busLocation.lat.toFixed(5)}, {busLocation.lng.toFixed(5)}
            </Text>
          </View>
        ) : (
          <Text style={tw`text-gray-500 italic`}>Waiting for GPS signal...</Text>
        )}

        <View style={tw`mt-3 p-3 bg-yellow-50 rounded-lg border border-yellow-200`}>
          <Text style={tw`text-yellow-800 text-sm`}>
            📍 Geofence zones are defined per stop. Alerts are triggered automatically in the driver app.
          </Text>
        </View>
      </View>
    </View>
  );
};

export default GeoFencingTab;