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

const Reports = () => {
  const { isDarkMode } = useTheme();
  const [activeTab, setActiveTab] = useState('routes');
  const [showExportModal, setShowExportModal] = useState(false);
  const [selectedReport, setSelectedReport] = useState(null);

  const [routeReports, setRouteReports] = useState([
    {
      id: 1,
      child: 'John Doe',
      date: '2024-01-15',
      type: 'daily',
      startLocation: 'Home',
      endLocation: 'School',
      startTime: '07:30',
      endTime: '08:15',
      distance: '2.5 km',
      duration: '45 min',
      status: 'completed',
      route: [
        { lat: -1.2950, lng: 36.8200, time: '07:30' },
        { lat: -1.2930, lng: 36.8210, time: '07:45' },
        { lat: -1.2921, lng: 36.8219, time: '08:15' },
      ],
    },
    {
      id: 2,
      child: 'Sarah Wilson',
      date: '2024-01-15',
      type: 'daily',
      startLocation: 'Home',
      endLocation: 'School',
      startTime: '07:45',
      endTime: '08:30',
      distance: '3.2 km',
      duration: '45 min',
      status: 'completed',
      route: [
        { lat: -1.2940, lng: 36.8230, time: '07:45' },
        { lat: -1.2925, lng: 36.8215, time: '08:15' },
        { lat: -1.2921, lng: 36.8219, time: '08:30' },
      ],
    },
    {
      id: 3,
      child: 'Mike Johnson',
      date: '2024-01-14',
      type: 'weekly',
      startLocation: 'Home',
      endLocation: 'Various',
      startTime: '07:00',
      endTime: '17:00',
      distance: '15.8 km',
      duration: '10 hours',
      status: 'completed',
      route: [
        { lat: -1.2930, lng: 36.8225, time: '07:00' },
        { lat: -1.2921, lng: 36.8219, time: '08:00' },
        { lat: -1.2900, lng: 36.8250, time: '12:00' },
        { lat: -1.2930, lng: 36.8225, time: '17:00' },
      ],
    },
  ]);

  const [attendanceReports, setAttendanceReports] = useState([
    {
      id: 1,
      child: 'John Doe',
      date: '2024-01-15',
      leftHome: '07:30',
      arrivedSchool: '08:15',
      leftSchool: '16:00',
      arrivedHome: '16:45',
      totalTime: '9h 15m',
      status: 'present',
    },
    {
      id: 2,
      child: 'Sarah Wilson',
      date: '2024-01-15',
      leftHome: '07:45',
      arrivedSchool: '08:30',
      leftSchool: '16:15',
      arrivedHome: '17:00',
      totalTime: '9h 15m',
      status: 'present',
    },
    {
      id: 3,
      child: 'Mike Johnson',
      date: '2024-01-15',
      leftHome: '07:00',
      arrivedSchool: '08:00',
      leftSchool: '15:30',
      arrivedHome: '16:15',
      totalTime: '9h 15m',
      status: 'late',
    },
  ]);

  const [exportOptions, setExportOptions] = useState([
    { id: 'pdf', name: 'PDF Report', icon: 'file-pdf-box' },
    { id: 'csv', name: 'CSV Data', icon: 'file-excel' },
    { id: 'json', name: 'JSON Data', icon: 'code-json' },
    { id: 'excel', name: 'Excel Sheet', icon: 'microsoft-excel' },
  ]);

  const tabs = [
    { key: 'routes', label: 'Route History', icon: 'map-marker-path' },
    { key: 'attendance', label: 'Attendance', icon: 'calendar-check' },
    { key: 'analytics', label: 'Analytics', icon: 'chart-line' },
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

  const RouteCard = ({ route }) => (
    <TouchableOpacity
      style={[
        tw`bg-white rounded-lg p-4 mb-3`,
        isDarkMode && tw`bg-gray-800`,
        styles.cardShadow,
      ]}
      onPress={() => setSelectedReport(route)}
    >
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="map-marker-path" size={20} color="#3b82f6" />
          <Text style={[
            tw`ml-2 font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            {route.child}
          </Text>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          route.status === 'completed' ? tw`bg-green-100` : tw`bg-yellow-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            route.status === 'completed' ? tw`text-green-800` : tw`text-yellow-800`
          ]}>
            {route.status}
          </Text>
        </View>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>{route.date}</Text>
        <Text style={tw`text-sm text-gray-600 capitalize`}>{route.type}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>
          {route.startLocation} → {route.endLocation}
        </Text>
        <Text style={tw`text-sm text-gray-600`}>
          {route.startTime} - {route.endTime}
        </Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="map-marker-distance" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{route.distance}</Text>
        </View>
        <View style={tw`flex-row items-center`}>
          <Icon name="clock-outline" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{route.duration}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );

  const AttendanceCard = ({ attendance }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="calendar-check" size={20} color="#10b981" />
          <Text style={[
            tw`ml-2 font-semibold`,
            isDarkMode ? tw`text-white` : tw`text-gray-900`
          ]}>
            {attendance.child}
          </Text>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          attendance.status === 'present' ? tw`bg-green-100` : tw`bg-yellow-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            attendance.status === 'present' ? tw`text-green-800` : tw`text-yellow-800`
          ]}>
            {attendance.status}
          </Text>
        </View>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-2`}>{attendance.date}</Text>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>Left Home:</Text>
        <Text style={tw`text-sm text-gray-900`}>{attendance.leftHome}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>Arrived School:</Text>
        <Text style={tw`text-sm text-gray-900`}>{attendance.arrivedSchool}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>Left School:</Text>
        <Text style={tw`text-sm text-gray-900`}>{attendance.leftSchool}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <Text style={tw`text-sm text-gray-600`}>Arrived Home:</Text>
        <Text style={tw`text-sm text-gray-900`}>{attendance.arrivedHome}</Text>
      </View>
      
      <View style={tw`flex-row items-center justify-between`}>
        <Text style={tw`text-sm text-gray-600`}>Total Time:</Text>
        <Text style={tw`text-sm text-gray-900 font-medium`}>{attendance.totalTime}</Text>
      </View>
    </View>
  );

  const AnalyticsCard = () => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <Text style={[
        tw`text-lg font-semibold mb-3`,
        isDarkMode ? tw`text-white` : tw`text-gray-900`
      ]}>
        Weekly Analytics
      </Text>
      
      <View style={tw`flex-row justify-between mb-3`}>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-blue-600`}>156</Text>
          <Text style={tw`text-sm text-gray-600`}>Total Children</Text>
        </View>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-green-600`}>142</Text>
          <Text style={tw`text-sm text-gray-600`}>Present Today</Text>
        </View>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-yellow-600`}>14</Text>
          <Text style={tw`text-sm text-gray-600`}>Late Arrivals</Text>
        </View>
      </View>
      
      <View style={tw`flex-row justify-between`}>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-purple-600`}>8</Text>
          <Text style={tw`text-sm text-gray-600`}>Alerts Today</Text>
        </View>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-red-600`}>2</Text>
          <Text style={tw`text-sm text-gray-600`}>Incidents</Text>
        </View>
        <View style={tw`items-center`}>
          <Text style={tw`text-2xl font-bold text-indigo-600`}>95%</Text>
          <Text style={tw`text-sm text-gray-600`}>Safety Score</Text>
        </View>
      </View>
    </View>
  );

  const ReportDetailModal = () => (
    <Modal
      visible={selectedReport !== null}
      transparent
      animationType="slide"
      onRequestClose={() => setSelectedReport(null)}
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
              Route Details
            </Text>
            <TouchableOpacity onPress={() => setSelectedReport(null)}>
              <Icon name="close" size={24} color={isDarkMode ? '#9ca3af' : '#6b7280'} />
            </TouchableOpacity>
          </View>
          
          {selectedReport && (
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-lg font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  {selectedReport.child} - {selectedReport.date}
                </Text>
                <Text style={tw`text-sm text-gray-600`}>
                  {selectedReport.startLocation} → {selectedReport.endLocation}
                </Text>
              </View>
              
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-base font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  Route Information
                </Text>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Start Time:</Text>
                  <Text style={tw`text-sm text-gray-900`}>{selectedReport.startTime}</Text>
                </View>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>End Time:</Text>
                  <Text style={tw`text-sm text-gray-900`}>{selectedReport.endTime}</Text>
                </View>
                <View style={tw`flex-row justify-between mb-1`}>
                  <Text style={tw`text-sm text-gray-600`}>Distance:</Text>
                  <Text style={tw`text-sm text-gray-900`}>{selectedReport.distance}</Text>
                </View>
                <View style={tw`flex-row justify-between`}>
                  <Text style={tw`text-sm text-gray-600`}>Duration:</Text>
                  <Text style={tw`text-sm text-gray-900`}>{selectedReport.duration}</Text>
                </View>
              </View>
              
              <View style={tw`mb-4`}>
                <Text style={[
                  tw`text-base font-semibold mb-2`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  Route Points
                </Text>
                {selectedReport.route.map((point, index) => (
                  <View key={index} style={tw`flex-row justify-between mb-1`}>
                    <Text style={tw`text-sm text-gray-600`}>
                      Point {index + 1}: {point.lat.toFixed(4)}, {point.lng.toFixed(4)}
                    </Text>
                    <Text style={tw`text-sm text-gray-900`}>{point.time}</Text>
                  </View>
                ))}
              </View>
              
              <View style={tw`flex-row`}>
                <TouchableOpacity 
                  style={tw`flex-1 bg-blue-600 rounded-lg py-3 mr-2`}
                  onPress={() => {
                    setSelectedReport(null);
                    setShowExportModal(true);
                  }}
                >
                  <Text style={tw`text-white text-center font-medium`}>Export</Text>
                </TouchableOpacity>
                <TouchableOpacity 
                  style={tw`flex-1 bg-green-600 rounded-lg py-3`}
                  onPress={() => Alert.alert('Playback', 'Route playback started')}
                >
                  <Text style={tw`text-white text-center font-medium`}>Playback</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );

  const ExportModal = () => (
    <Modal
      visible={showExportModal}
      transparent
      animationType="slide"
      onRequestClose={() => setShowExportModal(false)}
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
              Export Report
            </Text>
            <TouchableOpacity onPress={() => setShowExportModal(false)}>
              <Icon name="close" size={24} color={isDarkMode ? '#9ca3af' : '#6b7280'} />
            </TouchableOpacity>
          </View>
          
          <ScrollView showsVerticalScrollIndicator={false}>
            {exportOptions.map((option) => (
              <TouchableOpacity
                key={option.id}
                style={[
                  tw`flex-row items-center p-4 mb-2 rounded-lg`,
                  isDarkMode ? tw`bg-gray-700` : tw`bg-gray-100`,
                ]}
                onPress={() => {
                  setShowExportModal(false);
                  Alert.alert('Export', `${option.name} export started`);
                }}
              >
                <Icon name={option.icon} size={24} color="#3b82f6" />
                <Text style={[
                  tw`ml-3 font-medium`,
                  isDarkMode ? tw`text-white` : tw`text-gray-900`
                ]}>
                  {option.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );

  const renderContent = () => {
    switch (activeTab) {
      case 'routes':
        return routeReports.map(route => <RouteCard key={route.id} route={route} />);
      case 'attendance':
        return attendanceReports.map(attendance => <AttendanceCard key={attendance.id} attendance={attendance} />);
      case 'analytics':
        return <AnalyticsCard />;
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
          Reports & History
        </Text>
        <Text style={tw`text-gray-500 text-base`}>
          View and export tracking data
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
            onPress={() => setShowExportModal(true)}
          >
            <Text style={tw`text-white font-medium text-center`}>Export Data</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={tw`flex-1 bg-green-600 rounded-lg py-3`}
            onPress={() => Alert.alert('Generate', 'Generating comprehensive report...')}
          >
            <Text style={tw`text-white font-medium text-center`}>Generate Report</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Content */}
      <ScrollView style={tw`flex-1 px-5`} showsVerticalScrollIndicator={false}>
        {renderContent()}
      </ScrollView>

      <ReportDetailModal />
      <ExportModal />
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

export default Reports; 