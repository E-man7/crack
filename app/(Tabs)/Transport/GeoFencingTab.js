import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import tw from 'twrnc';
import { MaterialIcons } from '@expo/vector-icons'; // Optional: for icons

const GeoFencingTab = () => {
  return (
    <View style={tw`flex-1 p-5 bg-gray-50`}>
      {/* Header */}
      <View style={tw`flex-row items-center mb-6`}>
        <MaterialIcons name="location-on" size={28} color="#3b82f6" style={tw`mr-3`} />
        <Text style={tw`text-2xl font-bold text-gray-900`}>Geo-Fencing</Text>
      </View>

      {/* Main Content Card */}
      <View style={tw`bg-white rounded-xl shadow-sm p-6 mb-6`}>
        <View style={tw`items-center justify-center py-8`}>
          {/* Placeholder Icon */}
          <View style={tw`bg-blue-50 rounded-full p-4 mb-4`}>
            <MaterialIcons name="gps-fixed" size={32} color="#3b82f6" />
          </View>
          
          {/* Main Message */}
          <Text style={tw`text-lg font-medium text-gray-800 text-center mb-2`}>
            Live Bus Tracking & Geo-Fencing Alerts
          </Text>
          
          <Text style={tw`text-gray-600 text-center px-4 mb-6`}>
            Get real-time notifications when buses enter or exit designated zones. 
            Monitor routes and receive instant alerts for any deviations.
          </Text>
          
          {/* Feature Status */}
          <View style={tw`flex-row items-center bg-amber-50 rounded-full px-4 py-2`}>
            <ActivityIndicator size="small" color="#f59e0b" style={tw`mr-2`} />
            <Text style={tw`text-amber-700 font-medium`}>Coming Soon</Text>
          </View>
        </View>
      </View>

      {/* Additional Info Cards */}
      <View style={tw`space-y-4`}>
        <View style={tw`bg-blue-50 rounded-lg p-4 border border-blue-100`}>
          <View style={tw`flex-row items-start mb-2`}>
            <MaterialIcons name="notifications-active" size={20} color="#2563eb" style={tw`mr-2 mt-0.5`} />
            <Text style={tw`font-semibold text-blue-800`}>Real-time Alerts</Text>
          </View>
          <Text style={tw`text-blue-700 text-sm`}>
            Instant notifications when buses cross geo-fence boundaries
          </Text>
        </View>
        
        <View style={tw`bg-green-50 rounded-lg p-4 border border-green-100`}>
          <View style={tw`flex-row items-start mb-2`}>
            <MaterialIcons name="map" size={20} color="#16a34a" style={tw`mr-2 mt-0.5`} />
            <Text style={tw`font-semibold text-green-800`}>Zone Management</Text>
          </View>
          <Text style={tw`text-green-700 text-sm`}>
            Create and manage custom geo-fenced areas for your routes
          </Text>
        </View>
      </View>

      {/* Action Button (Optional) */}
      <TouchableOpacity 
        style={tw`mt-6 bg-gray-200 rounded-lg py-3 items-center`}
        disabled
      >
        <Text style={tw`text-gray-500 font-medium`}>Notify Me When Available</Text>
      </TouchableOpacity>
    </View>
  );
};

export default GeoFencingTab;