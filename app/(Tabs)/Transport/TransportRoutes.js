import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import tw from 'twrnc';
import GeoFencingTab from './GeoFencingTab';
import RouteManagementTab from './RouteManagementTab';
import BusesTab from './BusesTab';

const TAB_GEOFENCING = 'Geo-Fencing';
const TAB_ROUTE_MANAGEMENT = 'Route Management';
const TAB_BUSES = 'Buses';

const TransportRoutes = () => {
  const [activeTab, setActiveTab] = useState(TAB_GEOFENCING);

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      {/* Top Tabs Navigation */}
      <View style={tw`bg-white border-b border-gray-200`}>
        <ScrollView 
          horizontal 
          showsHorizontalScrollIndicator={false}
          style={tw`pt-12`}
          contentContainerStyle={tw`px-2 pb-2`}
        >
          {[TAB_GEOFENCING, TAB_ROUTE_MANAGEMENT, TAB_BUSES].map(tab => (
            <TouchableOpacity
              key={tab}
              style={tw`px-4 py-3 mx-1 rounded-lg border-b-2 ${
                activeTab === tab 
                  ? 'border-blue-600 bg-blue-50' 
                  : 'border-transparent bg-transparent'
              }`}
              onPress={() => setActiveTab(tab)}
            >
              <Text 
                style={tw`${
                  activeTab === tab 
                    ? 'text-blue-600 font-bold text-base' 
                    : 'text-gray-600 font-semibold text-base'
                }`}
              >
                {tab}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Tab Content */}
      <View style={tw`flex-1`}>
        {activeTab === TAB_GEOFENCING && <GeoFencingTab />}
        {activeTab === TAB_ROUTE_MANAGEMENT && <RouteManagementTab />}
        {activeTab === TAB_BUSES && <BusesTab />}
      </View>
    </View>
  );
};

export default TransportRoutes;