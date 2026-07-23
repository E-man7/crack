/**
 * TransportManagement.tsx
 * Thin wrapper — renders the correct admin tab based on `selectedTab`.
 *
 * This replaces the old TransportManagement.js which had:
 *   - broken MapPicker / MapMarker imports (deleted)
 *   - route creation logic (moved to RouteManagementTab)
 *   - bus assignment on routes (moved to TripsTab)
 *   - student boarding (moved to driver app, future)
 *   - livemap / geofencing tabs (replaced by live Mapbox in Dashboard)
 *
 * New tab structure:
 *   Dashboard → TransportDashboard
 *   Routes    → RouteManagementTab
 *   Fleet     → BusesTab
 *   Trips     → TripsTab
 */

import React, { useState } from 'react';
import {
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import tw from 'twrnc';

import TransportDashboard  from './TransportDashboard';
import RouteManagementTab  from './RouteManagementTab';
import BusesTab            from './BusesTab';
import TripsTab            from './TripsTab';

// ── Types ─────────────────────────────────────────────────────────────────────

type Tab = 'dashboard' | 'routes' | 'fleet' | 'trips';

interface TabConfig {
  key: Tab;
  label: string;
  icon: string;
}

const TABS: TabConfig[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'view-dashboard' },
  { key: 'routes',    label: 'Routes',    icon: 'map-marker-path' },
  { key: 'fleet',     label: 'Fleet',     icon: 'bus' },
  { key: 'trips',     label: 'Trips',     icon: 'calendar-clock' },
];

// ── Component ─────────────────────────────────────────────────────────────────

export default function TransportManagement() {
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');

  const renderScreen = () => {
    switch (activeTab) {
      case 'dashboard': return <TransportDashboard />;
      case 'routes':    return <RouteManagementTab />;
      case 'fleet':     return <BusesTab />;
      case 'trips':     return <TripsTab />;
    }
  };

  return (
    <SafeAreaView style={tw`flex-1 bg-gray-50`}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />

      {/* Screen content */}
      <View style={tw`flex-1`}>
        {renderScreen()}
      </View>

      {/* Bottom tab bar */}
      <View style={[tw`flex-row bg-white border-t border-gray-100`, styles.tabBar]}>
        {TABS.map(tab => {
          const active = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={tw`flex-1 items-center py-2.5`}
              onPress={() => setActiveTab(tab.key)}
              activeOpacity={0.7}
            >
              <MaterialCommunityIcons
                name={tab.icon as any}
                size={22}
                color={active ? '#2563eb' : '#9ca3af'}
              />
              <Text style={[
                tw`text-xs mt-0.5 font-semibold`,
                { color: active ? '#2563eb' : '#9ca3af' },
              ]}>
                {tab.label}
              </Text>
              {active && (
                <View style={tw`absolute bottom-0 left-4 right-4 h-0.5 bg-blue-600 rounded-full`} />
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 8,
  },
});
