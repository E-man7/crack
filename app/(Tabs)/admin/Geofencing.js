import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  StatusBar,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  Modal,
  Switch,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import tw from 'twrnc';

const Geofencing = () => {
  const { isDarkMode } = useTheme();
  const [activeTab, setActiveTab] = useState('zones');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);

  const [safeZones, setSafeZones] = useState([
    {
      id: 1,
      name: 'School Zone',
      type: 'school',
      radius: 500,
      coordinates: { lat: -1.2921, lng: 36.8219 },
      status: 'active',
      children: 45,
      alerts: 2,
      allowedHours: '07:00-17:00',
      autoAlert: true,
    },
    {
      id: 2,
      name: 'Home Zone - John',
      type: 'home',
      radius: 200,
      coordinates: { lat: -1.2950, lng: 36.8200 },
      status: 'active',
      children: 1,
      alerts: 0,
      allowedHours: '16:00-08:00',
      autoAlert: true,
    },
    {
      id: 3,
      name: 'Playground Zone',
      type: 'recreation',
      radius: 300,
      coordinates: { lat: -1.2900, lng: 36.8250 },
      status: 'inactive',
      children: 0,
      alerts: 0,
      allowedHours: '09:00-18:00',
      autoAlert: false,
    },
  ]);

  const [zoneTemplates, setZoneTemplates] = useState([
    {
      id: 1,
      name: 'Primary School Template',
      type: 'school',
      radius: 500,
      allowedHours: '07:00-17:00',
      description: 'Standard school zone with 500m radius',
    },
    {
      id: 2,
      name: 'Residential Area Template',
      type: 'residential',
      radius: 300,
      allowedHours: '16:00-08:00',
      description: 'Home zone for residential areas',
    },
    {
      id: 3,
      name: 'Shopping Mall Template',
      type: 'commercial',
      radius: 400,
      allowedHours: '09:00-21:00',
      description: 'Commercial area with extended hours',
    },
  ]);

  const tabs = [
    { key: 'zones', label: 'Safe Zones', icon: 'map-marker-radius' },
    { key: 'templates', label: 'Templates', icon: 'file-document' },
    { key: 'rules', label: 'Zone Rules', icon: 'cog' },
  ];

  const TabButton = ({ tab, isActive, onPress }) => (
    <TouchableOpacity
      style={[
        tw`flex-1 py-3 px-4 rounded-lg mr-2`,
        isActive ? tw`bg-blue-600` : tw`bg-gray-200`,
        isDarkMode && !isActive && tw`bg-gray-700`,
      ]}
      onPress={onPress}
    >
      <View style={tw`items-center`}>
        <Icon 
          name={tab.icon} 
          size={20} 
          color={isActive ? 'white' : (isDarkMode ? '#9ca3af' : '#6b7280')} 
        />
        <Text style={[
          tw`text-xs font-medium mt-1`,
          isActive ? tw`text-white` : (isDarkMode ? tw`text-gray-300` : tw`text-gray-700`)
        ]}>
          {tab.label}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const getZoneTypeColor = (type) => {
    switch (type) {
      case 'school': return '#3b82f6';
      case 'home': return '#10b981';
      case 'recreation': return '#f59e0b';
      case 'commercial': return '#8b5cf6';
      case 'residential': return '#ef4444';
      default: return '#6b7280';
    }
  };

  const getZoneTypeIcon = (type) => {
    switch (type) {
      case 'school': return 'school';
      case 'home': return 'home';
      case 'recreation': return 'basketball';
      case 'commercial': return 'store';
      case 'residential': return 'home-city';
      default: return 'map-marker';
    }
  };

  const ZoneCard = ({ zone }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-12 h-12 rounded-full items-center justify-center`,
            { backgroundColor: `${getZoneTypeColor(zone.type)}20` },
          ]}>
            <Icon name={getZoneTypeIcon(zone.type)} size={24} color={getZoneTypeColor(zone.type)} />
          </View>
          <View style={tw`ml-3`}>
            <Text style={[
              tw`text-lg font-semibold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              {zone.name}
            </Text>
            <Text style={tw`text-sm text-gray-600 capitalize`}>
              {zone.type} • {zone.radius}m radius
            </Text>
          </View>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          zone.status === 'active' ? tw`bg-green-100` : tw`bg-red-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            zone.status === 'active' ? tw`text-green-800` : tw`text-red-800`
          ]}>
            {zone.status}
          </Text>
        </View>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="account-group" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{zone.children} children</Text>
        </View>
        <View style={tw`flex-row items-center`}>
          <Icon name="bell" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{zone.alerts} alerts</Text>
        </View>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <Text style={tw`text-sm text-gray-600`}>Hours: {zone.allowedHours}</Text>
        <View style={tw`flex-row items-center`}>
          <Icon name="alarm" size={16} color={zone.autoAlert ? "#10b981" : "#6b7280"} />
          <Text style={tw`text-sm text-gray-600 ml-1`}>
            {zone.autoAlert ? 'Auto Alert' : 'Manual Alert'}
          </Text>
        </View>
      </View>
      
      <View style={tw`flex-row`}>
        <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
          <Text style={tw`text-white text-center font-medium`}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-2`}>
          <Text style={tw`text-white text-center font-medium`}>Delete</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const TemplateCard = ({ template }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-12 h-12 rounded-full items-center justify-center`,
            { backgroundColor: `${getZoneTypeColor(template.type)}20` },
          ]}>
            <Icon name={getZoneTypeIcon(template.type)} size={24} color={getZoneTypeColor(template.type)} />
          </View>
          <View style={tw`ml-3`}>
            <Text style={[
              tw`text-lg font-semibold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              {template.name}
            </Text>
            <Text style={tw`text-sm text-gray-600 capitalize`}>
              {template.type} • {template.radius}m radius
            </Text>
          </View>
        </View>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-2`}>{template.description}</Text>
      <Text style={tw`text-sm text-gray-600 mb-3`}>Hours: {template.allowedHours}</Text>
      
      <View style={tw`flex-row`}>
        <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
          <Text style={tw`text-white text-center font-medium`}>Use Template</Text>
        </TouchableOpacity>
        <TouchableOpacity style={tw`flex-1 bg-gray-600 rounded-lg py-2`}>
          <Text style={tw`text-white text-center font-medium`}>Edit</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const ZoneRules = () => (
    <View style={tw`px-5`}>
      <View style={[
        tw`bg-white rounded-lg p-4 mb-4`,
        isDarkMode && tw`bg-gray-800`,
        styles.cardShadow,
      ]}>
        <Text style={[
          tw`text-lg font-semibold mb-3`,
          isDarkMode ? tw`text-white` : tw`text-gray-900`
        ]}>
          Global Zone Rules
        </Text>
        
        <View style={tw`flex-row items-center justify-between mb-3`}>
          <Text style={[
            tw`text-base`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Auto-alert on zone exit
          </Text>
          <Switch value={true} />
        </View>
        
        <View style={tw`flex-row items-center justify-between mb-3`}>
          <Text style={[
            tw`text-base`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Auto-alert on zone entry
          </Text>
          <Switch value={false} />
        </View>
        
        <View style={tw`flex-row items-center justify-between mb-3`}>
          <Text style={[
            tw`text-base`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Speed limit alerts
          </Text>
          <Switch value={true} />
        </View>
        
        <View style={tw`flex-row items-center justify-between`}>
          <Text style={[
            tw`text-base`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Prolonged stop alerts
          </Text>
          <Switch value={true} />
        </View>
      </View>

      <View style={[
        tw`bg-white rounded-lg p-4`,
        isDarkMode && tw`bg-gray-800`,
        styles.cardShadow,
      ]}>
        <Text style={[
          tw`text-lg font-semibold mb-3`,
          isDarkMode ? tw`text-white` : tw`text-gray-900`
        ]}>
          Alert Escalation
        </Text>
        
        <View style={tw`mb-3`}>
          <Text style={[
            tw`text-base font-medium mb-2`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Immediate (0-5 minutes)
          </Text>
          <Text style={tw`text-sm text-gray-600`}>
            Send SMS to parent and admin
          </Text>
        </View>
        
        <View style={tw`mb-3`}>
          <Text style={[
            tw`text-base font-medium mb-2`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Escalation (5-15 minutes)
          </Text>
          <Text style={tw`text-sm text-gray-600`}>
            Call parent and notify school
          </Text>
        </View>
        
        <View>
          <Text style={[
            tw`text-base font-medium mb-2`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            Emergency (15+ minutes)
          </Text>
          <Text style={tw`text-sm text-gray-600`}>
            Contact authorities and emergency contacts
          </Text>
        </View>
      </View>
    </View>
  );

  const AddZoneModal = () => (
    <Modal
      visible={showAddModal}
      transparent
      animationType="slide"
      onRequestClose={() => setShowAddModal(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={[
          tw`bg-white rounded-t-xl p-6`,
          isDarkMode && tw`bg-gray-800`,
          styles.modalContent,
        ]}>
          <View style={tw`flex-row items-center justify-between mb-4`}>
            <Text style={[
              tw`text-xl font-bold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              Create Safe Zone
            </Text>
            <TouchableOpacity onPress={() => setShowAddModal(false)}>
              <Icon name="close" size={24} color={isDarkMode ? '#9ca3af' : '#6b7280'} />
            </TouchableOpacity>
          </View>
          
          <ScrollView showsVerticalScrollIndicator={false}>
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Zone Name"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Radius (meters)"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Allowed Hours (e.g., 07:00-17:00)"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Latitude"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Longitude"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
          </ScrollView>
          
          <View style={tw`flex-row mt-4`}>
            <TouchableOpacity 
              style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`}
              onPress={() => setShowAddModal(false)}
            >
              <Text style={tw`text-center font-medium`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity 
              style={tw`flex-1 bg-blue-600 rounded-lg py-3`}
              onPress={() => {
                setShowAddModal(false);
                Alert.alert('Success', 'Safe zone created successfully!');
              }}
            >
              <Text style={tw`text-white text-center font-medium`}>Create Zone</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderContent = () => {
    switch (activeTab) {
      case 'zones':
        return safeZones.map(zone => <ZoneCard key={zone.id} zone={zone} />);
      case 'templates':
        return zoneTemplates.map(template => <TemplateCard key={template.id} template={template} />);
      case 'rules':
        return <ZoneRules />;
      default:
        return null;
    }
  };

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
          Geofencing
        </Text>
        <Text style={tw`text-gray-500 text-base`}>
          Manage safe zones & rules
        </Text>
      </View>

      {/* Tabs */}
      <View style={tw`px-5 mb-4`}>
        <View style={tw`flex-row`}>
          {tabs.map((tab) => (
            <TabButton
              key={tab.key}
              tab={tab}
              isActive={activeTab === tab.key}
              onPress={() => setActiveTab(tab.key)}
            />
          ))}
        </View>
      </View>

      {/* Action Buttons */}
      <View style={tw`px-5 mb-4`}>
        <View style={tw`flex-row`}>
          <TouchableOpacity
            style={tw`flex-1 bg-blue-600 rounded-lg py-3 mr-2`}
            onPress={() => setShowAddModal(true)}
          >
            <Text style={tw`text-white font-medium text-center`}>Create Zone</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={tw`flex-1 bg-green-600 rounded-lg py-3`}
            onPress={() => setShowTemplateModal(true)}
          >
            <Text style={tw`text-white font-medium text-center`}>Use Template</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Content */}
      <ScrollView style={tw`flex-1`} showsVerticalScrollIndicator={false}>
        {activeTab === 'zones' && (
          <View style={tw`px-5`}>
            {renderContent()}
          </View>
        )}
        {activeTab === 'templates' && (
          <View style={tw`px-5`}>
            {renderContent()}
          </View>
        )}
        {activeTab === 'rules' && renderContent()}
      </ScrollView>

      <AddZoneModal />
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    maxHeight: '80%',
  },
});

export default Geofencing; 