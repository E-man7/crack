import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StatusBar, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
// Add this to access env variables if needed elsewhere
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

import tw from 'twrnc';

// Add useNavigation for navigation
import { useNavigation } from '@react-navigation/native';

const TransportDashboard = () => {
  const [stats, setStats] = useState({
    totalRoutes: 0,
    totalBuses: 0,
    activeBuses: 0,
    completedRoutes: 0,
  });
  const [loading, setLoading] = useState(true);
  const [showCreateRoute, setShowCreateRoute] = useState(false);
  const [showAssignBus, setShowAssignBus] = useState(false);
  const [showAddBus, setShowAddBus] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [routeDesc, setRouteDesc] = useState('');
  const [buses, setBuses] = useState([]);
  const [routes, setRoutes] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [selectedBus, setSelectedBus] = useState(null);
  const [selectedTeacher, setSelectedTeacher] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [weeklyCompleted, setWeeklyCompleted] = useState(0);
  const [busForm, setBusForm] = useState({
    number_plate: '',
    driver_name: '',
    driver_phone: '',
    capacity: '40',
    status: 'active',
  });

  const navigation = useNavigation();

  const fetchBuses = async () => {
    const { data } = await supabase.from('busses').select('*');
    setBuses(data || []);
  };

  const fetchRoutes = async () => {
    const { data } = await supabase.from('routes').select('*');
    setRoutes(data || []);
  };

  const fetchTeachers = async () => {
    const { data } = await supabase.from('teachers').select('*');
    setTeachers(data || []);
  };

  const fetchNotifications = async () => {
    // Example: fetch from a 'transport_notifications' table or similar
    const { data } = await supabase
      .from('transport_notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(10);
    setNotifications(data || []);
  };

  const fetchStats = async () => {
    setLoading(true);
    // Total routes
    const { count: totalRoutes } = await supabase.from('routes').select('*', { count: 'exact', head: true });
    // Total buses
    const { count: totalBuses } = await supabase.from('busses').select('*', { count: 'exact', head: true });
    // Active buses in transit (last gps_logs within 5 mins)
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: gpsLogs } = await supabase
      .from('gps_logs')
      .select('bus_id,created_at')
      .gte('created_at', fiveMinAgo);
    const activeBuses = gpsLogs ? new Set(gpsLogs.map(l => l.bus_id)).size : 0;
    // Completed routes today
    const today = new Date().toISOString().split('T')[0];
    const { count: completedRoutes } = await supabase
      .from('routes')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'completed')
      .gte('created_at', today);
    // Weekly completed routes
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { count: weekly } = await supabase
      .from('routes')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'completed')
      .gte('created_at', weekAgo);
    setStats({
      totalRoutes: totalRoutes || 0,
      totalBuses: totalBuses || 0,
      activeBuses: activeBuses || 0,
      completedRoutes: completedRoutes || 0,
    });
    setWeeklyCompleted(weekly || 0);
    setLoading(false);
  };

  useEffect(() => {
    fetchStats();
    fetchBuses();
    fetchRoutes();
    fetchTeachers();
    fetchNotifications();
  }, []);

  const handleCreateRoute = async () => {
    if (!routeName) return Alert.alert('Error', 'Route name required');
    const { error } = await supabase.from('routes').insert([{ name: routeName, description: routeDesc }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowCreateRoute(false);
      setRouteName('');
      setRouteDesc('');
      fetchStats();
      fetchRoutes();
      Alert.alert('Success', 'Route created');
    }
  };

  const handleAssignBus = async () => {
    if (!selectedRoute || !selectedBus || !selectedTeacher) return Alert.alert('Error', 'Select route, bus, and teacher');
    const { error } = await supabase.from('route_assignments').insert([{
      route_id: selectedRoute,
      bus_id: selectedBus,
      staff_id: selectedTeacher,
    }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowAssignBus(false);
      setSelectedRoute(null);
      setSelectedBus(null);
      setSelectedTeacher(null);
      Alert.alert('Success', 'Bus and teacher assigned to route');
    }
  };

  const handleAddBus = async () => {
    if (!busForm.number_plate) {
      Alert.alert('Error', 'Number plate is required');
      return;
    }
    const { error } = await supabase.from('busses').insert([{
      number_plate: busForm.number_plate,
      driver_name: busForm.driver_name,
      driver_phone: busForm.driver_phone,
      capacity: parseInt(busForm.capacity, 10) || 40,
      status: busForm.status,
    }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowAddBus(false);
      setBusForm({
        number_plate: '',
        driver_name: '',
        driver_phone: '',
        capacity: '40',
        status: 'active',
      });
      fetchBuses();
      Alert.alert('Success', 'Bus added');
    }
  };

  const activeRoutes = routes.filter(r => r.status === 'active');
  const completedRoutes = routes.filter(r => r.status === 'completed');

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigation.reset({
      index: 0,
      routes: [{ name: 'SignIn' }],
    });
  };

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      {/* Sign Out Button */}
      <View style={tw`px-5 pt-8 flex-row justify-end`}>
        <TouchableOpacity
          style={tw`bg-red-500 px-4 py-2 rounded-lg flex-row items-center`}
          onPress={handleSignOut}
        >
          <Icon name="logout" size={18} color="#fff" />
          <Text style={tw`text-white font-semibold ml-2`}>Sign Out</Text>
        </TouchableOpacity>
      </View>
      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-8`}>
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Transport Dashboard</Text>
          <Text style={tw`text-gray-500 text-base`}>Overview of school transport</Text>
        </View>
        {/* Overview Cards */}
        <View style={tw`px-5 flex-row mb-4`}>
          <View style={tw`flex-1 bg-white rounded-lg p-4 mr-2`}>
            <Icon name="routes" size={28} color="#3b82f6" />
            <Text style={tw`text-xs text-gray-500 mt-2`}>Total Routes</Text>
            <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : stats.totalRoutes}</Text>
          </View>
          <View style={tw`flex-1 bg-white rounded-lg p-4 mr-2`}>
            <Icon name="bus" size={28} color="#10b981" />
            <Text style={tw`text-xs text-gray-500 mt-2`}>Total Buses</Text>
            <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : stats.totalBuses}</Text>
          </View>
          <View style={tw`flex-1 bg-white rounded-lg p-4`}>
            <Icon name="bus-clock" size={28} color="#f59e0b" />
            <Text style={tw`text-xs text-gray-500 mt-2`}>Active Buses</Text>
            <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : stats.activeBuses}</Text>
          </View>
        </View>
        <View style={tw`px-5 flex-row mb-4`}>
          <View style={tw`flex-1 bg-white rounded-lg p-4`}>
            <Icon name="check-circle" size={28} color="#10b981" />
            <Text style={tw`text-xs text-gray-500 mt-2`}>Completed Routes Today</Text>
            <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : stats.completedRoutes}</Text>
          </View>
        </View>
        {/* Quick Actions */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Quick Actions</Text>
          <View style={tw`flex-row mb-2`}>
            <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3 mr-2 flex-row items-center justify-center`} onPress={() => setShowCreateRoute(true)}>
              <Icon name="plus" size={20} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Create Route</Text>
            </TouchableOpacity>
            <TouchableOpacity style={tw`flex-1 bg-green-600 rounded-lg py-3 flex-row items-center justify-center`} onPress={() => setShowAssignBus(true)}>
              <Icon name="bus" size={20} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Assign Bus</Text>
            </TouchableOpacity>
            <TouchableOpacity style={tw`flex-1 bg-yellow-600 rounded-lg py-3 ml-2 flex-row items-center justify-center`} onPress={() => setShowAddBus(true)}>
              <Icon name="plus-box" size={20} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Bus</Text>
            </TouchableOpacity>
            <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-3 ml-2 flex-row items-center justify-center`}>
              <Icon name="bell-alert" size={20} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Notifications</Text>
            </TouchableOpacity>
          </View>
          <View style={tw`flex-row`}>
            <TouchableOpacity style={tw`flex-1 bg-gray-200 rounded-lg py-3 mr-2 flex-row items-center justify-center`}>
              <Icon name="check-circle-outline" size={20} color="#10b981" />
              <Text style={tw`text-gray-800 font-medium ml-2`}>View Completed</Text>
            </TouchableOpacity>
            <TouchableOpacity style={tw`flex-1 bg-yellow-100 rounded-lg py-3 flex-row items-center justify-center`}>
              <Icon name="bus-clock" size={20} color="#f59e0b" />
              <Text style={tw`text-gray-800 font-medium ml-2`}>Buses in Transit</Text>
            </TouchableOpacity>
          </View>
        </View>
        {/* Completed Routes */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Completed Routes Today</Text>
          {completedRoutes.length === 0 && <Text style={tw`text-gray-500`}>No completed routes today.</Text>}
          {completedRoutes.map(r => (
            <View key={r.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-gray-900`}>{r.name}</Text>
              <Text style={tw`text-xs text-gray-500`}>{r.description}</Text>
            </View>
          ))}
        </View>
        {/* Active Buses */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Buses Currently on Transit</Text>
          {activeRoutes.length === 0 && <Text style={tw`text-gray-500`}>No active routes.</Text>}
          {activeRoutes.map(r => (
            <View key={r.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-gray-900`}>{r.name}</Text>
              <Text style={tw`text-xs text-gray-500`}>{r.description}</Text>
            </View>
          ))}
        </View>
        {/* Completed Routes Summary */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Completed Routes Summary</Text>
          <Text style={tw`text-gray-700`}>Today: {loading ? '...' : stats.completedRoutes}</Text>
          <Text style={tw`text-gray-700`}>This week: {loading ? '...' : weeklyCompleted}</Text>
        </View>
        {/* Notifications */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Notifications</Text>
          {notifications.length === 0 && <Text style={tw`text-gray-500`}>No notifications.</Text>}
          {notifications.map(n => (
            <View key={n.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-gray-900`}>{n.type || 'Alert'}</Text>
              <Text style={tw`text-xs text-gray-500`}>{n.message}</Text>
              <Text style={tw`text-xs text-gray-400`}>{new Date(n.created_at).toLocaleString()}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      {/* Create Route Modal */}
      <Modal visible={showCreateRoute} transparent animationType="slide" onRequestClose={() => setShowCreateRoute(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Create Route</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Route Name"
              value={routeName}
              onChangeText={setRouteName}
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Description"
              value={routeDesc}
              onChangeText={setRouteDesc}
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowCreateRoute(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleCreateRoute}>
                <Text style={tw`text-white text-center font-medium`}>Create</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Assign Bus Modal */}
      <Modal visible={showAssignBus} transparent animationType="slide" onRequestClose={() => setShowAssignBus(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Assign Bus to Route</Text>
            <Text style={tw`mb-2`}>Select Route:</Text>
            <ScrollView style={tw`max-h-32 mb-2`}>
              {routes.map(r => (
                <TouchableOpacity key={r.id} style={tw`py-2`} onPress={() => setSelectedRoute(r.id)}>
                  <Text style={selectedRoute === r.id ? tw`font-bold text-blue-600` : tw``}>{r.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={tw`mb-2 mt-2`}>Select Bus:</Text>
            <ScrollView style={tw`max-h-32 mb-2`}>
              {buses.map(b => (
                <TouchableOpacity key={b.id} style={tw`py-2`} onPress={() => setSelectedBus(b.id)}>
                  <Text style={selectedBus === b.id ? tw`font-bold text-green-600` : tw``}>{b.number_plate}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <Text style={tw`mb-2 mt-2`}>Assign Teacher:</Text>
            <ScrollView style={tw`max-h-32 mb-2`}>
              {teachers.map(t => (
                <TouchableOpacity key={t.id} style={tw`py-2`} onPress={() => setSelectedTeacher(t.id)}>
                  <Text style={selectedTeacher === t.id ? tw`font-bold text-blue-600` : tw``}>{t.full_name || t.name}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAssignBus(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleAssignBus}>
                <Text style={tw`text-white text-center font-medium`}>Assign</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Add Bus Modal */}
      <Modal visible={showAddBus} transparent animationType="slide" onRequestClose={() => setShowAddBus(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Add Bus</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Number Plate"
              value={busForm.number_plate}
              onChangeText={v => setBusForm(f => ({ ...f, number_plate: v }))}
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Driver Name"
              value={busForm.driver_name}
              onChangeText={v => setBusForm(f => ({ ...f, driver_name: v }))}
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Driver Phone"
              value={busForm.driver_phone}
              onChangeText={v => setBusForm(f => ({ ...f, driver_phone: v }))}
              keyboardType="phone-pad"
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Capacity"
              value={busForm.capacity}
              onChangeText={v => setBusForm(f => ({ ...f, capacity: v }))}
              keyboardType="numeric"
            />
            <Text style={tw`mb-2`}>Status:</Text>
            <View style={tw`flex-row mb-3`}>
              {['active', 'inactive', 'maintenance'].map(status => (
                <TouchableOpacity
                  key={status}
                  style={tw`mr-2 px-3 py-2 rounded-lg ${busForm.status === status ? 'bg-blue-600' : 'bg-gray-200'}`}
                  onPress={() => setBusForm(f => ({ ...f, status }))}
                >
                  <Text style={tw`${busForm.status === status ? 'text-white' : 'text-gray-900'}`}>{status.charAt(0).toUpperCase() + status.slice(1)}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAddBus(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleAddBus}>
                <Text style={tw`text-white text-center font-medium`}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {loading && <ActivityIndicator style={tw`absolute top-1/2 left-1/2`} />}
    </View>
  );
};

export default TransportDashboard;
