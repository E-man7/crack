import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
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
      {/* Top Tabs */}
      <View style={tw`flex-row bg-white pt-12 pb-2 px-5`}>
        {[TAB_GEOFENCING, TAB_ROUTE_MANAGEMENT, TAB_BUSES].map(tab => (
          <TouchableOpacity
            key={tab}
            style={tw`flex-1 py-2 mx-1 rounded-lg ${activeTab === tab ? 'bg-blue-600' : 'bg-gray-200'}`}
            onPress={() => setActiveTab(tab)}
          >
            <Text style={tw`${activeTab === tab ? 'text-white' : 'text-gray-900'} text-center font-semibold`}>
              {tab}
            </Text>
          </TouchableOpacity>
        ))}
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