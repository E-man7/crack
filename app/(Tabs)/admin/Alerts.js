import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  StatusBar,
  TouchableOpacity,
  ScrollView,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import tw from 'twrnc';

const Alerts = () => {
  const { isDarkMode } = useTheme();
  const [activeTab, setActiveTab] = useState('active');
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState(null);

  const [alerts, setAlerts] = useState([
    {
      id: 1,
      type: 'geofence_exit',
      child: 'John Doe',
      location: 'School Zone',
      time: '2 minutes ago',
      severity: 'high',
      status: 'active',
      description: 'Child left school zone unexpectedly',
      deviceId: 'GPS001',
      coordinates: { lat: -1.2921, lng: 36.8219 },
      escalation: 'immediate',
    },
    {
      id: 2,
      type: 'sos',
      child: 'Jane Smith',
      location: 'Unknown Location',
      time: '5 minutes ago',
      severity: 'critical',
      status: 'active',
      description: 'SOS button pressed by child',
      deviceId: 'GPS002',
      coordinates: { lat: -1.2950, lng: 36.8200 },
      escalation: 'emergency',
    },
    {
      id: 3,
      type: 'battery_low',
      child: 'Mike Johnson',
      location: 'Home Zone',
      time: '10 minutes ago',
      severity: 'medium',
      status: 'resolved',
      description: 'Device battery below 20%',
      deviceId: 'GPS003',
      coordinates: { lat: -1.2930, lng: 36.8225 },
      escalation: 'low',
    },
    {
      id: 4,
      type: 'speed_alert',
      child: 'Sarah Wilson',
      location: 'Main Street',
      time: '15 minutes ago',
      severity: 'high',
      status: 'active',
      description: 'Child moving at 25 km/h (above limit)',
      deviceId: 'GPS004',
      coordinates: { lat: -1.2900, lng: 36.8250 },
      escalation: 'immediate',
    },
    {
      id: 5,
      type: 'prolonged_stop',
      child: 'Alex Brown',
      location: 'Park Area',
      time: '30 minutes ago',
      severity: 'medium',
      status: 'resolved',
      description: 'Child stopped for more than 30 minutes',
      deviceId: 'GPS005',
      coordinates: { lat: -1.2940, lng: 36.8230 },
      escalation: 'low',
    },
  ]);

  const [customAlerts, setCustomAlerts] = useState([
    {
      id: 1,
      name: 'High Speed Alert',
      type: 'speed',
      condition: 'speed > 20 km/h',
      severity: 'high',
      status: 'active',
    },
    {
      id: 2,
      name: 'Late Arrival Alert',
      type: 'time',
      condition: 'arrival_time > 08:30',
      severity: 'medium',
      status: 'active',
    },
    {
      id: 3,
      name: 'Unusual Route Alert',
      type: 'route',
      condition: 'deviation > 500m',
      severity: 'high',
      status: 'inactive',
    },
  ]);

  const tabs = [
    { key: 'active', label: 'Active', icon: 'alert-circle' },
    { key: 'resolved', label: 'Resolved', icon: 'check-circle' },
    { key: 'custom', label: 'Custom Rules', icon: 'cog' },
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

  const getSeverityColor = (severity) => {
    switch (severity) {
      case 'critical': return '#ef4444';
      case 'high': return '#f59e0b';
      case 'medium': return '#3b82f6';
      case 'low': return '#10b981';
      default: return '#6b7280';
    }
  };

  const getAlertIcon = (type) => {
    switch (type) {
      case 'geofence_exit': return 'map-marker-off';
      case 'sos': return 'alert-circle';
      case 'battery_low': return 'battery-low';
      case 'speed_alert': return 'speedometer';
      case 'prolonged_stop': return 'clock-outline';
      default: return 'bell';
    }
  };

  const getEscalationText = (escalation) => {
    switch (escalation) {
      case 'immediate': return 'Immediate';
      case 'emergency': return 'Emergency';
      case 'low': return 'Low Priority';
      default: return 'Standard';
    }
  };

  const AlertCard = ({ alert }) => (
    <TouchableOpacity
      style={[
        tw`bg-white rounded-lg p-4 mb-3`,
        isDarkMode && tw`bg-gray-800`,
        styles.cardShadow,
      ]}
      onPress={() => setSelectedAlert(alert)}
    >
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <View style={tw`flex-row items-center`}>
          <Icon 
            name={getAlertIcon(alert.type)} 
            size={20} 
            color={getSeverityColor(alert.severity)} 
          />
          <Text style={[
            tw`ml-2 font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            {alert.child}
          </Text>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          alert.status === 'active' ? tw`bg-red-100` : tw`bg-green-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            alert.status === 'active' ? tw`text-red-800` : tw`text-green-800`
          ]}>
            {alert.status}
          </Text>
        </View>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-2`}>{alert.description}</Text>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>{alert.location}</Text>
        <Text style={tw`text-xs text-gray-500`}>{alert.time}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-2 h-2 rounded-full mr-2`,
            { backgroundColor: getSeverityColor(alert.severity) }
          ]} />
          <Text style={tw`text-xs text-gray-500 capitalize`}>
            {alert.type.replace('_', ' ')}
          </Text>
        </View>
        <Text style={tw`text-xs text-gray-500`}>
          {getEscalationText(alert.escalation)}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const CustomAlertCard = ({ customAlert }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="cog" size={20} color="#3b82f6" />
          <Text style={[
            tw`ml-2 font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            {customAlert.name}
          </Text>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          customAlert.status === 'active' ? tw`bg-green-100` : tw`bg-gray-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            customAlert.status === 'active' ? tw`text-green-800` : tw`text-gray-800`
          ]}>
            {customAlert.status}
          </Text>
        </View>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-2`}>
        Condition: {customAlert.condition}
      </Text>
      
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-2 h-2 rounded-full mr-2`,
            { backgroundColor: getSeverityColor(customAlert.severity) }
          ]} />
          <Text style={tw`text-xs text-gray-500 capitalize`}>
            {customAlert.severity} severity
          </Text>
        </View>
        <Text style={tw`text-xs text-gray-500 capitalize`}>
          {customAlert.type} type
        </Text>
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

  const AlertDetailModal = () => (
    <Modal
      visible={selectedAlert !== null}
      transparent
      animationType="slide"
      onRequestClose={() => setSelectedAlert(null)}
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
              Alert Details
            </Text>
            <TouchableOpacity onPress={() => setSelectedAlert(null)}>
              <Icon name="close" size={24} color={isDarkMode ? '#9ca3af' : '#6b7280'} />
            </TouchableOpacity>
          </View>
          
          {selectedAlert && (
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-lg font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  {selectedAlert.child}
                </Text>
                <Text style={tw`text-sm text-gray-600 mb-2`}>
                  {selectedAlert.description}
                </Text>
                <Text style={tw`text-sm text-gray-600`}>
                  Location: {selectedAlert.location}
                </Text>
              </View>
              
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-base font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  Alert Information
                </Text>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Type:</Text>
                  <Text style={tw`text-sm text-gray-900 capitalize`}>
                    {selectedAlert.type.replace('_', ' ')}
                  </Text>
                </View>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Severity:</Text>
                  <Text style={tw`text-sm text-gray-900 capitalize`}>
                    {selectedAlert.severity}
                  </Text>
                </View>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Device ID:</Text>
                  <Text style={tw`text-sm text-gray-900`}>
                    {selectedAlert.deviceId}
                  </Text>
                </View>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Escalation:</Text>
                  <Text style={tw`text-sm text-gray-900`}>
                    {getEscalationText(selectedAlert.escalation)}
                  </Text>
                </View>
                <View style={tw`flex-row justify-between`}>
                  <Text style={tw`text-sm text-gray-600`}>Time:</Text>
                  <Text style={tw`text-sm text-gray-900`}>
                    {selectedAlert.time}
                  </Text>
                </View>
              </View>
              
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-base font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  Actions
                </Text>
                <View style={tw`flex-row mb-2`}>
                  <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
                    <Text style={tw`text-white text-center font-medium`}>Contact Parent</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={tw`flex-1 bg-green-600 rounded-lg py-2`}>
                    <Text style={tw`text-white text-center font-medium`}>Resolve</Text>
                  </TouchableOpacity>
                </View>
                <View style={tw`flex-row`}>
                  <TouchableOpacity style={tw`flex-1 bg-yellow-600 rounded-lg py-2 mr-2`}>
                    <Text style={tw`text-white text-center font-medium`}>Escalate</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-2`}>
                    <Text style={tw`text-white text-center font-medium`}>Emergency</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );

  const AddCustomAlertModal = () => (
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
              Create Custom Alert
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
              placeholder="Alert Name"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Condition (e.g., speed > 20 km/h)"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Description"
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
                Alert.alert('Success', 'Custom alert created successfully!');
              }}
            >
              <Text style={tw`text-white text-center font-medium`}>Create Alert</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderContent = () => {
    const filteredAlerts = alerts.filter(alert => {
      if (activeTab === 'active') return alert.status === 'active';
      if (activeTab === 'resolved') return alert.status === 'resolved';
      return true;
    });

    switch (activeTab) {
      case 'active':
      case 'resolved':
        return filteredAlerts.map(alert => <AlertCard key={alert.id} alert={alert} />);
      case 'custom':
        return customAlerts.map(customAlert => <CustomAlertCard key={customAlert.id} customAlert={customAlert} />);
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
          Alerts & Incidents
        </Text>
        <Text style={tw`text-gray-500 text-base`}>
          Monitor and manage alerts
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

      {/* Action Button */}
      {activeTab === 'custom' && (
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity
            style={tw`bg-blue-600 rounded-lg py-3 flex-row items-center justify-center`}
            onPress={() => setShowAddModal(true)}
          >
            <Icon name="plus" size={20} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Create Custom Alert</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Content */}
      <ScrollView style={tw`flex-1 px-5`} showsVerticalScrollIndicator={false}>
        {renderContent()}
      </ScrollView>

      <AlertDetailModal />
      <AddCustomAlertModal />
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

export default Alerts; 