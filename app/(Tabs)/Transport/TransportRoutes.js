import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import tw from 'twrnc';
import GeoFencingTab from './GeoFencingTab';
import RouteManagementTab from './RouteManagementTab';
import BusesTab from './BusesTab';
import TripsTab from './TripsTab';
import StopRequestsTab from './StopRequestsTab';
import Screen from '../../../components/layout/Screen';

export const TAB_GEOFENCING = 'Geo-Fencing';
export const TAB_ROUTE_MANAGEMENT = 'Route Management';
export const TAB_STOP_REQUESTS = 'Stop Requests';
export const TAB_BUSES = 'Buses';
export const TAB_TRIPS = 'Trips';

const ALL_TABS = [TAB_GEOFENCING, TAB_ROUTE_MANAGEMENT, TAB_STOP_REQUESTS, TAB_BUSES, TAB_TRIPS];

// Lets callers deep-link into a specific sub-tab, e.g.
// navigation.navigate('Routes', { initialTab: TAB_BUSES })
const TransportRoutes = ({ route }) => {
  const requestedTab = route?.params?.initialTab;
  const [activeTab, setActiveTab] = useState(requestedTab ?? TAB_GEOFENCING);

  // The bottom-tab navigator keeps this screen mounted, so useState's initial
  // value only applies on the first visit. Follow every later deep link too.
  // Depending on route.params (a new object on every navigate) also re-applies
  // the same tab after the user has switched away manually.
  useEffect(() => {
    if (requestedTab && ALL_TABS.includes(requestedTab)) setActiveTab(requestedTab);
  }, [route?.params]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Screen maxWidth={900} background="#F9FAFB" keyboard>
    <View style={tw`flex-1 bg-gray-50`}>
      {/* Top Tabs Navigation */}
      <View style={tw`bg-white border-b border-gray-200`}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={tw`pt-12`}
          contentContainerStyle={tw`px-2 pb-2`}
        >
          {ALL_TABS.map(tab => (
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
        {activeTab === TAB_STOP_REQUESTS && <StopRequestsTab />}
        {activeTab === TAB_BUSES && <BusesTab />}
        {activeTab === TAB_TRIPS && <TripsTab />}
      </View>
    </View>
    </Screen>
  );
};

export default TransportRoutes;
