import React, { useEffect, useState } from 'react';
import { View, Text, Alert, ActivityIndicator, Platform } from 'react-native';
import supabase from '../supabase';
import tw from 'twrnc';

// Conditionally import maps only for native platforms
let MapView, Marker, Circle;
if (Platform.OS !== 'web') {
  const MapsModule = require('react-native-maps');
  MapView = MapsModule.default;
  Marker = MapsModule.Marker;
  Circle = MapsModule.Circle;
}

const LiveMapScreen = ({ routeId }) => {
  const [busLocation, setBusLocation] = useState(null);
  const [stops, setStops] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [routeStatus, setRouteStatus] = useState(null);
  const [loading, setLoading] = useState(true);

  // Fetch route status and stops
  useEffect(() => {
    const loadRouteData = async () => {
      try {
        setLoading(true);
        
        // Fetch route status
        const { data: route } = await supabase
          .from('routes')
          .select('status')
          .eq('id', routeId)
          .single();
        
        setRouteStatus(route?.status);

        // Fetch stops
        const { data } = await supabase
          .from('stops')
          .select('*')
          .eq('route_id', routeId)
          .order('order_number');
        setStops(data || []);
      } catch (err) {
        console.error('Failed to load route data:', err);
      } finally {
        setLoading(false);
      }
    };

    loadRouteData();
  }, [routeId]);

  // Listen to vehicle location updates
  useEffect(() => {
    const vehicleChannel = supabase
      .channel(`vehicle-updates-${routeId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'vehicles',
          filter: `route_id=eq.${routeId}`,
        },
        (payload) => {
          const { current_lat, current_lng } = payload.new;
          if (current_lat && current_lng) {
            setBusLocation({ lat: current_lat, lng: current_lng });
          }
        }
      )
      .subscribe();

    // Listen to geofence alerts
    const alertChannel = supabase
      .channel(`geofence-alerts-${routeId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'geofence_alerts',
          filter: `route_id=eq.${routeId}`,
        },
        (payload) => {
          const alert = payload.new;
          setAlerts((prev) => [alert, ...prev.slice(0, 4)]);
          Alert.alert(
            '📍 Geofence Alert',
            `Bus entered ${alert.event_type.replace(/_/g, ' ')}`,
            [{ text: 'OK' }]
          );
        }
      )
      .subscribe();

    // Listen to route status changes
    const statusChannel = supabase
      .channel(`route-status-${routeId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'routes',
          filter: `id=eq.${routeId}`,
        },
        (payload) => {
          setRouteStatus(payload.new.status);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(vehicleChannel);
      supabase.removeChannel(alertChannel);
      supabase.removeChannel(statusChannel);
    };
  }, [routeId]);

  if (loading) {
    return (
      <View style={tw`flex-1 items-center justify-center bg-white`}>
        <ActivityIndicator size="large" color="#3b82f6" />
      </View>
    );
  }

  if (routeStatus !== 'active') {
    return (
      <View style={tw`flex-1 items-center justify-center bg-white`}>
        <Text style={tw`text-gray-600 text-lg font-semibold mb-2`}>Route Not Active</Text>
        <Text style={tw`text-gray-500 text-center px-4`}>
          Start the route to view live tracking and geofence alerts.
        </Text>
      </View>
    );
  }

  return (
    <View style={tw`flex-1 bg-white`}>
      {MapView && Marker && Circle ? (
        <>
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

            {/* Stop Markers with Geofence Circles */}
            {stops.map((stop) => (
              <View key={stop.id}>
                {/* Geofence Circle */}
                <Circle
                  center={{ latitude: stop.latitude, longitude: stop.longitude }}
                  radius={stop.geofence_radius || 100}
                  strokeColor={stop.is_school ? '#4ade80' : '#f87171'}
                  fillColor={stop.is_school ? 'rgba(74, 222, 128, 0.1)' : 'rgba(248, 113, 113, 0.1)'}
                  strokeWidth={2}
                />
                {/* Marker */}
                <Marker
                  coordinate={{ latitude: stop.latitude, longitude: stop.longitude }}
                  title={stop.stop_name}
                  description={`${stop.geofence_radius}m radius`}
                  pinColor={stop.is_school ? 'green' : 'red'}
                />
              </View>
            ))}
          </MapView>

          {/* Recent Alerts */}
          {alerts.length > 0 && (
            <View style={tw`absolute top-4 left-4 right-4 bg-yellow-100 p-3 rounded-lg border border-yellow-300`}>
              <View style={tw`flex-row items-center mb-1`}>
                <Text style={tw`font-bold text-yellow-800`}>📍 Latest Alert:</Text>
              </View>
              <Text style={tw`text-yellow-700 text-sm`}>
                {alerts[0].event_type.replace(/_/g, ' ')}
              </Text>
            </View>
          )}

          {/* Route Status Footer */}
          <View style={tw`bg-green-600 p-3 flex-row items-center`}>
            <View style={tw`w-2 h-2 bg-white rounded-full mr-2`} />
            <Text style={tw`text-white font-medium flex-1`}>Route Active</Text>
            <Text style={tw`text-white text-xs`}>{stops.length} stops</Text>
          </View>
        </>
      ) : (
        <View style={tw`flex-1 items-center justify-center bg-gray-100`}>
          <Text style={tw`text-gray-600 text-center`}>Maps not available on web</Text>
        </View>
      )}
    </View>
  );
};

export default LiveMapScreen;
