import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated, Text, Dimensions, ScrollView, Alert } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';

const { width, height } = Dimensions.get('window');

// Dashboard Component with real Supabase data
const Dashboard = () => {
  const [stats, setStats] = useState({
    totalStudents: 0,
    totalTeachers: 0,
    totalParents: 0,
    presentToday: 0,
    absentToday: 0,
    lateToday: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchDashboardStats();
  }, []);

  const fetchDashboardStats = async () => {
    try {
      setLoading(true);
      
      // Get total students
      const { count: studentsCount } = await supabase
        .from('students')
        .select('*', { count: 'exact', head: true });

      // Get total teachers
      const { count: teachersCount } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'teacher');

      // Get total parents
      const { count: parentsCount } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'parent');

      // Get today's attendance
      const today = new Date().toISOString().split('T')[0];
      const { data: todayAttendance } = await supabase
        .from('attendance')
        .select('status')
        .eq('date', today);

      const presentCount = todayAttendance?.filter(a => a.status === 'present').length || 0;
      const absentCount = todayAttendance?.filter(a => a.status === 'absent').length || 0;
      const lateCount = todayAttendance?.filter(a => a.status === 'late').length || 0;

      setStats({
        totalStudents: studentsCount || 0,
        totalTeachers: teachersCount || 0,
        totalParents: parentsCount || 0,
        presentToday: presentCount,
        absentToday: absentCount,
        lateToday: lateCount,
      });
    } catch (error) {
      console.error('Error fetching dashboard stats:', error);
      Alert.alert('Error', 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  const StatCard = ({ title, value, icon, color }) => (
    <View style={{
      flex: 1,
      backgroundColor: 'white',
      borderRadius: 12,
      padding: 16,
      marginHorizontal: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 3.84,
      elevation: 5,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Icon name={icon} size={24} color={color} />
        <Text style={{ fontSize: 12, fontWeight: '500', color: color }}>
          {title}
        </Text>
      </View>
      <Text style={{ fontSize: 24, fontWeight: 'bold', color: '#111827' }}>
        {loading ? '...' : value}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 48, paddingBottom: 16 }}>
        <Text style={{ fontSize: 32, fontWeight: 'bold', marginBottom: 8, color: '#111827' }}>
          Admin Dashboard
        </Text>
        <Text style={{ fontSize: 16, color: '#6b7280' }}>
          GPS Tracking Overview
        </Text>
      </View>

      {/* Stats Cards */}
      <View style={{ paddingHorizontal: 20, marginBottom: 24 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Overview Statistics
        </Text>
        <View style={{ flexDirection: 'row', marginBottom: 12 }}>
          <StatCard
            title="Total Students"
            value={stats.totalStudents}
            icon="account-group"
            color="#3b82f6"
          />
          <StatCard
            title="Total Teachers"
            value={stats.totalTeachers}
            icon="account-tie"
            color="#10b981"
          />
        </View>
        <View style={{ flexDirection: 'row', marginBottom: 12 }}>
          <StatCard
            title="Total Parents"
            value={stats.totalParents}
            icon="account-multiple"
            color="#f59e0b"
          />
          <StatCard
            title="Present Today"
            value={stats.presentToday}
            icon="check-circle"
            color="#10b981"
          />
        </View>
      </View>

      {/* Attendance Summary */}
      <View style={{ paddingHorizontal: 20, marginBottom: 24 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Today's Attendance
        </Text>
        <View style={{
          backgroundColor: 'white',
          borderRadius: 12,
          padding: 16,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 3.84,
          elevation: 5,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="check-circle" size={20} color="#10b981" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Present
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#10b981' }}>
              {stats.presentToday}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="clock-alert" size={20} color="#f59e0b" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Late
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#f59e0b' }}>
              {stats.lateToday}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="close-circle" size={20} color="#ef4444" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Absent
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#ef4444' }}>
              {stats.absentToday}
            </Text>
          </View>
        </View>
      </View>

      {/* Quick Actions */}
      <View style={{ paddingHorizontal: 20 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Quick Actions
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <TouchableOpacity style={{
            backgroundColor: '#3b82f6',
            borderRadius: 8,
            padding: 16,
            marginRight: 12,
            marginBottom: 12,
            width: '47%',
          }}>
            <Icon name="account-plus" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Add Student</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#10b981',
            borderRadius: 8,
            padding: 16,
            marginBottom: 12,
            width: '47%',
          }}>
            <Icon name="map-marker-plus" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Create Zone</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#8b5cf6',
            borderRadius: 8,
            padding: 16,
            marginRight: 12,
            width: '47%',
          }}>
            <Icon name="chart-line" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Generate Report</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#f59e0b',
            borderRadius: 8,
            padding: 16,
            width: '47%',
          }}>
            <Icon name="cog" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Settings</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

// LiveMap Component with real student data
const LiveMap = () => {
  const [selectedFilter, setSelectedFilter] = useState('all');
  const [mapView, setMapView] = useState('satellite');
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStudents();
  }, []);

  const fetchStudents = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('students')
        .select(`
          *,
          attendance!inner(
            status,
            date
          )
        `)
        .eq('attendance.date', new Date().toISOString().split('T')[0]);

      if (error) throw error;

      // Transform data for GPS tracking (mock coordinates for demo)
      const studentsWithGPS = data?.map((student, index) => ({
        id: student.id,
        name: student.name,
        status: student.attendance?.[0]?.status || 'unknown',
        location: 'School Zone',
        coordinates: { 
          lat: -1.2921 + (index * 0.001), 
          lng: 36.8219 + (index * 0.001) 
        },
        lastUpdate: '2 minutes ago',
        battery: Math.floor(Math.random() * 100) + 1,
        speed: '0 km/h',
        deviceId: `GPS${student.adm_no}`,
        adm_no: student.adm_no,
        class: student.class,
      })) || [];

      setStudents(studentsWithGPS);
    } catch (error) {
      console.error('Error fetching students:', error);
      Alert.alert('Error', 'Failed to load student data');
    } finally {
      setLoading(false);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'present': return '#10b981';
      case 'late': return '#f59e0b';
      case 'absent': return '#ef4444';
      default: return '#6b7280';
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case 'present': return 'check-circle';
      case 'late': return 'clock-alert';
      case 'absent': return 'close-circle';
      default: return 'help-circle';
    }
  };

  const filters = [
    { key: 'all', label: 'All', icon: 'account-group' },
    { key: 'present', label: 'Present', icon: 'check-circle' },
    { key: 'late', label: 'Late', icon: 'clock-alert' },
    { key: 'absent', label: 'Absent', icon: 'close-circle' },
  ];

  const mapViews = [
    { key: 'satellite', label: 'Satellite', icon: 'satellite-variant' },
    { key: 'street', label: 'Street', icon: 'map' },
    { key: 'hybrid', label: 'Hybrid', icon: 'map-marker' },
  ];

  const FilterButton = ({ filter, isSelected, onPress }) => (
    <TouchableOpacity
      style={[
        { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, marginRight: 8 },
        isSelected ? { backgroundColor: '#3b82f6' } : { backgroundColor: '#e5e7eb' },
      ]}
      onPress={onPress}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Icon 
          name={filter.icon} 
          size={16} 
          color={isSelected ? 'white' : '#6b7280'} 
        />
        <Text style={[
          { marginLeft: 4, fontWeight: '500' },
          isSelected ? { color: 'white' } : { color: '#374151' }
        ]}>
          {filter.label}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const StudentCard = ({ student }) => (
    <TouchableOpacity
      style={{
        backgroundColor: 'white',
        borderRadius: 8,
        padding: 16,
        marginBottom: 12,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 3.84,
        elevation: 5,
      }}
      onPress={() => Alert.alert(student.name, `Admission: ${student.adm_no}\nClass: ${student.class}\nStatus: ${student.status}\nDevice: ${student.deviceId}`)}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Icon 
            name={getStatusIcon(student.status)} 
            size={20} 
            color={getStatusColor(student.status)} 
          />
          <Text style={{ marginLeft: 8, fontWeight: '600', color: '#111827' }}>
            {student.name}
          </Text>
        </View>
        <View style={[
          { width: 12, height: 12, borderRadius: 6 },
          { backgroundColor: getStatusColor(student.status) }
        ]} />
      </View>
      
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ fontSize: 14, color: '#6b7280' }}>Class: {student.class}</Text>
        <Text style={{ fontSize: 12, color: '#9ca3af' }}>{student.lastUpdate}</Text>
      </View>
      
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Icon name="battery" size={16} color="#6b7280" />
          <Text style={{ fontSize: 14, color: '#6b7280', marginLeft: 4 }}>{student.battery}%</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Icon name="speedometer" size={16} color="#6b7280" />
          <Text style={{ fontSize: 14, color: '#6b7280', marginLeft: 4 }}>{student.speed}</Text>
        </View>
        <Text style={{ fontSize: 12, color: '#9ca3af' }}>ID: {student.adm_no}</Text>
      </View>
    </TouchableOpacity>
  );

  const filteredStudents = selectedFilter === 'all' 
    ? students 
    : students.filter(student => student.status === selectedFilter);

  return (
    <View style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 48, paddingBottom: 16 }}>
        <Text style={{ fontSize: 32, fontWeight: 'bold', marginBottom: 8, color: '#111827' }}>
          Live Map
        </Text>
        <Text style={{ fontSize: 16, color: '#6b7280' }}>
          Real-time GPS tracking
        </Text>
      </View>

      {/* Map Controls */}
      <View style={{ paddingHorizontal: 20, marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: '600', color: '#111827' }}>
            Map View
          </Text>
          <View style={{ flexDirection: 'row' }}>
            {mapViews.map((view) => (
              <TouchableOpacity
                key={view.key}
                style={[
                  { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20, marginRight: 8 },
                  mapView === view.key ? { backgroundColor: '#3b82f6' } : { backgroundColor: '#e5e7eb' },
                ]}
                onPress={() => setMapView(view.key)}
              >
                <Icon 
                  name={view.icon} 
                  size={16} 
                  color={mapView === view.key ? 'white' : '#6b7280'} 
                />
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>

      {/* Filters */}
      <View style={{ paddingHorizontal: 20, marginBottom: 16 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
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

      {/* Google Maps Placeholder */}
      <View style={{
        marginHorizontal: 20,
        marginBottom: 16,
        borderRadius: 12,
        overflow: 'hidden',
        backgroundColor: 'white',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 3.84,
        elevation: 5,
        height: height * 0.3,
      }}>
        <View style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          padding: 20,
          backgroundColor: '#f8fafc',
        }}>
          <Icon name="map" size={48} color="#6b7280" />
          <Text style={{ fontSize: 18, fontWeight: '600', marginTop: 8, color: '#111827' }}>
            Google Maps Integration
          </Text>
          <Text style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', marginTop: 4 }}>
            API Key: AIzaSyCBU2HSaYp0yzTk0GK0a3kbdpKILpnW1-c
          </Text>
          <Text style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', marginTop: 4 }}>
            {loading ? 'Loading...' : `${filteredStudents.length} students tracked`}
          </Text>
          
          {/* Map Legend */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 16 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#10b981', marginRight: 4 }} />
              <Text style={{ fontSize: 12, color: '#6b7280' }}>Present</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 16 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#f59e0b', marginRight: 4 }} />
              <Text style={{ fontSize: 12, color: '#6b7280' }}>Late</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: '#ef4444', marginRight: 4 }} />
              <Text style={{ fontSize: 12, color: '#6b7280' }}>Absent</Text>
            </View>
          </View>
        </View>
      </View>

      {/* Tracked Students List */}
      <View style={{ paddingHorizontal: 20, marginBottom: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: '600', color: '#111827' }}>
            Tracked Students ({filteredStudents.length})
          </Text>
          <TouchableOpacity onPress={fetchStudents}>
            <Text style={{ color: '#3b82f6', fontWeight: '500' }}>Refresh</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={{ flex: 1, paddingHorizontal: 20 }} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={{ alignItems: 'center', padding: 20 }}>
            <Text style={{ color: '#6b7280' }}>Loading students...</Text>
          </View>
        ) : (
          filteredStudents.map((student) => (
            <StudentCard key={student.id} student={student} />
          ))
        )}
      </ScrollView>

      {/* Floating Action Button */}
      <TouchableOpacity
        style={{
          position: 'absolute',
          bottom: 24,
          right: 24,
          width: 56,
          height: 56,
          borderRadius: 28,
          backgroundColor: '#3b82f6',
          justifyContent: 'center',
          alignItems: 'center',
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.3,
          shadowRadius: 4.65,
          elevation: 8,
        }}
        onPress={fetchStudents}
      >
        <Icon name="refresh" size={24} color="white" />
      </TouchableOpacity>
    </View>
  );
};

// UserManagement Component with real data
const UserManagement = () => {
  const [activeTab, setActiveTab] = useState('students');
  const [students, setStudents] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      
      if (activeTab === 'students') {
        const { data, error } = await supabase
          .from('students')
          .select('*')
          .order('name');
        
        if (error) throw error;
        setStudents(data || []);
      } else {
        const { data, error } = await supabase
          .from('users')
          .select('*')
          .order('email');
        
        if (error) throw error;
        setUsers(data || []);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
      Alert.alert('Error', 'Failed to load data');
    } finally {
      setLoading(false);
    }
  };

  const tabs = [
    { key: 'students', label: 'Students', icon: 'account-child' },
    { key: 'users', label: 'Users', icon: 'account-group' },
  ];

  const TabButton = ({ tab, isActive, onPress }) => (
    <TouchableOpacity
      style={[
        { flex: 1, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 8, marginRight: 8 },
        isActive ? { backgroundColor: '#3b82f6' } : { backgroundColor: '#e5e7eb' },
      ]}
      onPress={onPress}
    >
      <View style={{ alignItems: 'center' }}>
        <Icon 
          name={tab.icon} 
          size={20} 
          color={isActive ? 'white' : '#6b7280'} 
        />
        <Text style={[
          { fontSize: 12, fontWeight: '500', marginTop: 4 },
          isActive ? { color: 'white' } : { color: '#374151' }
        ]}>
          {tab.label}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const StudentCard = ({ student }) => (
    <View style={{
      backgroundColor: 'white',
      borderRadius: 8,
      padding: 16,
      marginBottom: 12,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 3.84,
      elevation: 5,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: '#dbeafe',
            justifyContent: 'center',
            alignItems: 'center',
          }}>
            <Icon name="account-child" size={24} color="#3b82f6" />
          </View>
          <View style={{ marginLeft: 12 }}>
            <Text style={{ fontSize: 18, fontWeight: '600', color: '#111827' }}>
              {student.name}
            </Text>
            <Text style={{ fontSize: 14, color: '#6b7280' }}>
              Class: {student.class}
            </Text>
          </View>
        </View>
      </View>
      
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ fontSize: 14, color: '#6b7280' }}>Admission: {student.adm_no}</Text>
        <Text style={{ fontSize: 14, color: '#6b7280' }}>School ID: {student.school_id}</Text>
      </View>
      
      <View style={{ flexDirection: 'row' }}>
        <TouchableOpacity style={{ flex: 1, backgroundColor: '#3b82f6', borderRadius: 8, padding: 8, marginRight: 8 }}>
          <Text style={{ color: 'white', textAlign: 'center', fontWeight: '500' }}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={{ flex: 1, backgroundColor: '#ef4444', borderRadius: 8, padding: 8 }}>
          <Text style={{ color: 'white', textAlign: 'center', fontWeight: '500' }}>Remove</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const UserCard = ({ user }) => (
    <View style={{
      backgroundColor: 'white',
      borderRadius: 8,
      padding: 16,
      marginBottom: 12,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 3.84,
      elevation: 5,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            backgroundColor: user.role === 'teacher' ? '#dcfce7' : '#fef3c7',
            justifyContent: 'center',
            alignItems: 'center',
          }}>
            <Icon 
              name={user.role === 'teacher' ? 'account-tie' : 'account'} 
              size={24} 
              color={user.role === 'teacher' ? '#10b981' : '#f59e0b'} 
            />
          </View>
          <View style={{ marginLeft: 12 }}>
            <Text style={{ fontSize: 18, fontWeight: '600', color: '#111827' }}>
              {user.email}
            </Text>
            <Text style={{ fontSize: 14, color: '#6b7280', textTransform: 'capitalize' }}>
              {user.role}
            </Text>
          </View>
        </View>
      </View>
      
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={{ fontSize: 14, color: '#6b7280' }}>School: {user.school}</Text>
        <Text style={{ fontSize: 14, color: '#6b7280' }}>
          {user.role === 'teacher' ? `TSC: ${user.tsc_number}` : `Adm: ${user.adm_no}`}
        </Text>
      </View>
      
      <View style={{ flexDirection: 'row' }}>
        <TouchableOpacity style={{ flex: 1, backgroundColor: '#3b82f6', borderRadius: 8, padding: 8, marginRight: 8 }}>
          <Text style={{ color: 'white', textAlign: 'center', fontWeight: '500' }}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={{ flex: 1, backgroundColor: '#ef4444', borderRadius: 8, padding: 8 }}>
          <Text style={{ color: 'white', textAlign: 'center', fontWeight: '500' }}>Remove</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />

      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 48, paddingBottom: 16 }}>
        <Text style={{ fontSize: 32, fontWeight: 'bold', marginBottom: 8, color: '#111827' }}>
          User Management
        </Text>
        <Text style={{ fontSize: 16, color: '#6b7280' }}>
          Manage students and users
        </Text>
      </View>

      {/* Tabs */}
      <View style={{ paddingHorizontal: 20, marginBottom: 16 }}>
        <View style={{ flexDirection: 'row' }}>
          {tabs.map((tab) => (
            <TabButton
              key={tab.key}
              tab={tab}
              isActive={activeTab === tab.key}
              onPress={() => {
                setActiveTab(tab.key);
                fetchData();
              }}
            />
          ))}
        </View>
      </View>

      {/* Content */}
      <ScrollView style={{ flex: 1, paddingHorizontal: 20 }} showsVerticalScrollIndicator={false}>
        {loading ? (
          <View style={{ alignItems: 'center', padding: 20 }}>
            <Text style={{ color: '#6b7280' }}>Loading...</Text>
          </View>
        ) : activeTab === 'students' ? (
          students.map((student) => (
            <StudentCard key={student.id} student={student} />
          ))
        ) : (
          users.map((user) => (
            <UserCard key={user.id} user={user} />
          ))
        )}
      </ScrollView>
    </View>
  );
};

const Geofencing = () => (
  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f5' }}>
    <Icon name="map-marker-radius" size={48} color="#3b82f6" />
    <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Geofencing</Text>
    <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>Manage safe zones & rules</Text>
  </View>
);

const Alerts = () => (
  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f5' }}>
    <Icon name="bell" size={48} color="#3b82f6" />
    <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Alerts</Text>
    <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>Monitor and manage alerts</Text>
  </View>
);

const Reports = () => (
  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f5' }}>
    <Icon name="chart-line" size={48} color="#3b82f6" />
    <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Reports</Text>
    <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>View and export tracking data</Text>
  </View>
);

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const MainTabs = ({ navigation }) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const hamburgerTimerRef = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // Hamburger icon timeout effect
  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1);
      clearTimeout(hamburgerTimerRef.current);
      hamburgerTimerRef.current = setTimeout(() => {
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }).start(() => setShowHamburger(false));
      }, 3000);
    }
    return () => clearTimeout(hamburgerTimerRef.current);
  }, [showHamburger, modalVisible]);

  const handleTabPress = () => {
    setShowHamburger(true);
    setModalVisible(false);
  };

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: 0,
      right: 0,
      zIndex: 100,
      backgroundColor: '#fff',
      borderRadius: 20,
      padding: 8,
      elevation: 5,
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.2)',
      justifyContent: 'flex-start',
      alignItems: 'flex-end',
    },
    modalContent: {
      marginTop: StatusBar.currentHeight + 20,
      marginRight: 20,
      backgroundColor: '#fff',
      borderRadius: 10,
      padding: 16,
      elevation: 10,
    },
    modalIcon: {
      marginVertical: 12,
    },
  });

  return (
    <>
      <StatusBar
        barStyle="dark-content"
        backgroundColor="#ffffff"
      />

      {/* Floating Hamburger Menu */}
      {showHamburger && (
        <Animated.View style={[styles.hamburger, { opacity: fadeAnim }]}>
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Icon name="menu" size={28} color="#037f8c" />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Settings Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity 
          style={styles.modalOverlay} 
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <View style={styles.modalContent}>
            <TouchableOpacity onPress={() => alert('Theme toggle')}>
              <Icon
                name="theme-light-dark"
                size={26}
                color="#037f8c"
                style={styles.modalIcon}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => alert('Settings coming soon')}>
              <Icon
                name="cog"
                size={26}
                color="#037f8c"
                style={styles.modalIcon}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => alert('Profile coming soon')}>
              <Icon
                name="account"
                size={26}
                color="#037f8c"
                style={styles.modalIcon}
              />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: '#fff',
            borderTopColor: '#eee',
            height: 60,
            paddingBottom: 5,
          },
          tabBarIcon: ({ focused, color, size }) => {
            const icons = {
              Dashboard: focused ? 'view-dashboard' : 'view-dashboard-outline',
              LiveMap: focused ? 'map-marker' : 'map-marker-outline',
              Users: focused ? 'account-group' : 'account-group-outline',
              Geofencing: focused ? 'map-marker-radius' : 'map-marker-radius-outline',
              Alerts: focused ? 'bell' : 'bell-outline',
              Reports: focused ? 'chart-line' : 'chart-line-variant',
            };
            return (
              <Icon name={icons[route.name]} size={size} color={color} />
            );
          },
          tabBarActiveTintColor: '#037f8c',
          tabBarInactiveTintColor: 'gray',
        })}
        screenListeners={{
          tabPress: handleTabPress,
        }}
      >
        <Tab.Screen name="Dashboard" component={Dashboard} />
        <Tab.Screen name="LiveMap" component={LiveMap} />
        <Tab.Screen name="Users" component={UserManagement} />
        <Tab.Screen name="Geofencing" component={Geofencing} />
        <Tab.Screen name="Alerts" component={Alerts} />
        <Tab.Screen name="Reports" component={Reports} />
      </Tab.Navigator>
    </>
  );
};

const AdminTabs = () => {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Main" component={MainTabs} />
    </Stack.Navigator>
  );
};

export default AdminTabs; 