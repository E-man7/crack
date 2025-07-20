import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  StatusBar,
  TouchableOpacity,
  ScrollView,
  Alert,
  Dimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import tw from 'twrnc';

const { width, height } = Dimensions.get('window');

const LiveMap = () => {
  const { isDarkMode } = useTheme();
  const [selectedFilter, setSelectedFilter] = useState('all');
  const [mapView, setMapView] = useState('satellite');

  const [trackedChildren, setTrackedChildren] = useState([
    {
      id: 1,
      name: 'John Doe',
      status: 'safe',
      location: 'School Zone',
      coordinates: { lat: -1.2921, lng: 36.8219 },
      lastUpdate: '2 minutes ago',
      battery: 85,
      speed: '0 km/h',
      deviceId: 'GPS001',
    },
    {
      id: 2,
      name: 'Jane Smith',
      status: 'warning',
      location: 'Unknown Location',
      coordinates: { lat: -1.2950, lng: 36.8200 },
      lastUpdate: '5 minutes ago',
      battery: 45,
      speed: '15 km/h',
      deviceId: 'GPS002',
    },
    {
      id: 3,
      name: 'Mike Johnson',
      status: 'danger',
      location: 'Outside Safe Zone',
      coordinates: { lat: -1.2900, lng: 36.8250 },
      lastUpdate: '1 minute ago',
      battery: 20,
      speed: '25 km/h',
      deviceId: 'GPS003',
    },
    {
      id: 4,
      name: 'Sarah Wilson',
      status: 'safe',
      location: 'Home Zone',
      coordinates: { lat: -1.2930, lng: 36.8225 },
      lastUpdate: '3 minutes ago',
      battery: 92,
      speed: '0 km/h',
      deviceId: 'GPS004',
    },
  ]);

  const getStatusColor = (status) => {
    switch (status) {
      case 'safe': return '#10b981';
      case 'warning': return '#f59e0b';
      case 'danger': return '#ef4444';
      default: return '#6b7280';
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'safe': return 'check-circle';
      case 'warning': return 'alert-circle';
      case 'danger': return 'close-circle';
      default: return 'help-circle';
    }
  };

  const filters = [
    { key: 'all', label: 'All', icon: 'account-group' },
    { key: 'safe', label: 'Safe', icon: 'check-circle' },
    { key: 'warning', label: 'Warning', icon: 'alert-circle' },
    { key: 'danger', label: 'Danger', icon: 'close-circle' },
  ];

  const mapViews = [
    { key: 'satellite', label: 'Satellite', icon: 'satellite-variant' },
    { key: 'street', label: 'Street', icon: 'map' },
    { key: 'hybrid', label: 'Hybrid', icon: 'map-marker' },
  ];

  const FilterButton = ({ filter, isSelected, onPress }) => (
    <TouchableOpacity
      style={[
        tw`px-4 py-2 rounded-full mr-2`,
        isSelected ? tw`bg-blue-600` : tw`bg-gray-200`,
        isDarkMode && !isSelected && tw`bg-gray-700`,
      ]}
      onPress={onPress}
    >
      <View style={tw`flex-row items-center`}>
        <Icon 
          name={filter.icon} 
          size={16} 
          color={isSelected ? 'white' : (isDarkMode ? '#9ca3af' : '#6b7280')} 
        />
        <Text style={[
          tw`ml-1 font-medium`,
          isSelected ? tw`text-white` : (isDarkMode ? tw`text-gray-300` : tw`text-gray-700`)
        ]}>
          {filter.label}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const ChildCard = ({ child }) => (
    <TouchableOpacity
      style={[
        tw`bg-white rounded-lg p-4 mb-3`,
        isDarkMode && tw`bg-gray-800`,
        styles.cardShadow,
      ]}
      onPress={() => Alert.alert(child.name, `Device: ${child.deviceId}\nLocation: ${child.location}\nBattery: ${child.battery}%`)}
    >
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <View style={tw`flex-row items-center`}>
          <Icon 
            name={getStatusIcon(child.status)} 
            size={20} 
            color={getStatusColor(child.status)} 
          />
          <Text style={[
            tw`ml-2 font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            {child.name}
          </Text>
        </View>
        <View style={[
          tw`w-3 h-3 rounded-full`,
          { backgroundColor: getStatusColor(child.status) }
        ]} />
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>{child.location}</Text>
        <Text style={tw`text-xs text-gray-500`}>{child.lastUpdate}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="battery" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{child.battery}%</Text>
        </View>
        <View style={tw`flex-row items-center`}>
          <Icon name="speedometer" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{child.speed}</Text>
        </View>
        <Text style={tw`text-xs text-gray-500`}>ID: {child.deviceId}</Text>
      </View>
    </TouchableOpacity>
  );

  const filteredChildren = selectedFilter === 'all' 
    ? trackedChildren 
    : trackedChildren.filter(child => child.status === selectedFilter);

  return (
    <View style={[
      tw`flex-1`,
      isDarkMode ? tw`bg-gray-900` : tw`bg-gray-50`
    ]}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />

      {/* Header */}
      <View style={tw`px-5 pt-12 pb-4`}>
        <Text style={[
          tw`text-3xl font-bold mb-2`,
          isDarkMode ? tw`text-white` : tw`text-gray-900`
        ]}>
          Live Map
        </Text>
        <Text style={tw`text-gray-500 text-base`}>
          Real-time GPS tracking
        </Text>
      </View>

      {/* Map Controls */}
      <View style={tw`px-5 mb-4`}>
        <View style={tw`flex-row items-center justify-between mb-3`}>
          <Text style={[
            tw`text-lg font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Map View
          </Text>
          <View style={tw`flex-row`}>
            {mapViews.map((view) => (
              <TouchableOpacity
                key={view.key}
                style={[
                  tw`px-3 py-1 rounded-full mr-2`,
                  mapView === view.key ? tw`bg-blue-600` : tw`bg-gray-200`,
                  isDarkMode && mapView !== view.key && tw`bg-gray-700`,
                ]}
                onPress={() => setMapView(view.key)}
              >
                <Icon 
                  name={view.icon} 
                  size={16} 
                  color={mapView === view.key ? 'white' : (isDarkMode ? '#9ca3af' : '#6b7280')} 
                />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>

      {/* Filters */}
      <View style={tw`px-5 mb-4`}>
        <Text style={[
          tw`text-lg font-semibold mb-3`,
          isDarkMode ? tw`text-white` : tw`text-gray-900`
        ]}>
          Filter by Status
        </Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {filters.map((filter) => (
            <FilterButton
              key={filter.key}
              filter={filter}
              isSelected={selectedFilter === filter.key}
              onPress={() => setSelectedFilter(filter.key)}
            />
          ))}
        </ScrollView>
      </View>

      {/* Map Placeholder */}
      <View style={[
        tw`mx-5 mb-4 rounded-xl overflow-hidden`,
        styles.mapContainer,
        isDarkMode ? tw`bg-gray-800` : tw`bg-white`,
        styles.cardShadow,
      ]}>
        <View style={styles.mapPlaceholder}>
          <Icon name="map" size={48} color={isDarkMode ? '#6b7280' : '#9ca3af'} />
          <Text style={[
            tw`text-lg font-semibold mt-2`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Interactive Map
          </Text>
          <Text style={tw`text-gray-500 text-center mt-1`}>
            {filteredChildren.length} children tracked
          </Text>
          
          {/* Map Legend */}
          <View style={tw`flex-row items-center justify-center mt-4`}>
            <View style={tw`flex-row items-center mr-4`}>
              <View style={tw`w-3 h-3 rounded-full bg-green-500 mr-1`} />
              <Text style={tw`text-xs text-gray-600`}>Safe</Text>
            </View>
            <View style={tw`flex-row items-center mr-4`}>
              <View style={tw`w-3 h-3 rounded-full bg-yellow-500 mr-1`} />
              <Text style={tw`text-xs text-gray-600`}>Warning</Text>
            </View>
            <View style={tw`flex-row items-center`}>
              <View style={tw`w-3 h-3 rounded-full bg-red-500 mr-1`} />
              <Text style={tw`text-xs text-gray-600`}>Danger</Text>
            </View>
          </View>
        </View>
      </View>

      {/* Tracked Children List */}
      <View style={tw`px-5 mb-4`}>
        <View style={tw`flex-row items-center justify-between mb-3`}>
          <Text style={[
            tw`text-lg font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Tracked Children ({filteredChildren.length})
          </Text>
          <TouchableOpacity>
            <Text style={tw`text-blue-600 font-medium`}>View All</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={tw`flex-1 px-5`} showsVerticalScrollIndicator={false}>
        {filteredChildren.map((child) => (
          <ChildCard key={child.id} child={child} />
        ))}
      </ScrollView>

      {/* Floating Action Button */}
      <TouchableOpacity
        style={[
          tw`absolute bottom-6 right-6 w-14 h-14 rounded-full bg-blue-600 items-center justify-center`,
          styles.fabShadow,
        ]}
        onPress={() => Alert.alert('Refresh', 'Refreshing live data...')}
      >
        <Icon name="refresh" size={24} color="white" />
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  cardShadow: {
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
    elevation: 5,
  },
  mapContainer: {
    height: height * 0.3,
  },
  mapPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  fabShadow: {
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.3,
    shadowRadius: 4.65,
    elevation: 8,
  },
});

export default LiveMap; 