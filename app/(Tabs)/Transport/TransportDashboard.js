// TransportDashboard.js
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StatusBar, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import tw from 'twrnc';
import { useNavigation } from '@react-navigation/native';
import MapPicker from '../../MapPicker';

const TransportDashboard = () => {
  const [stats, setStats] = useState({
    totalRoutes: 0,
    totalBuses: 0,
    activeBuses: 0,
    completedRoutes: 0,
    weeklyCompleted: 0,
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
  const [notifications, setNotifications] = useState([]);
  const [busForm, setBusForm] = useState({
    number_plate: '',
    driver_name: '',
    driver_phone: '',
    capacity: '40',
    status: 'active',
  });
  const [modalLoading, setModalLoading] = useState(false);
  const [busLocation, setBusLocation] = useState(null);
  const [routeStart, setRouteStart] = useState(null);
  const [routeEnd, setRouteEnd] = useState(null);

  const navigation = useNavigation();

  // Safe fetch with error handling
  const safeFetch = async (fn, fallback = []) => {
    try {
      const { data, error } = await fn();
      if (error) throw error;
      return data || fallback;
    } catch (err) {
      console.error("Fetch error:", err.message);
      Alert.alert('Error', 'Failed to load data. Please try again.');
      return fallback;
    }
  };

  const fetchBuses = async () => {
    const data = await safeFetch(() => supabase.from('busses').select('*'));
    setBuses(data);
  };

  const fetchRoutes = async () => {
    const data = await safeFetch(() => supabase.from('routes').select('*'));
    setRoutes(data);
  };

  const fetchTeachers = async () => {
    const data = await safeFetch(() => supabase.from('teachers').select('*'));
    const teachersWithNames = data.map(t => ({
      ...t,
      displayName: t.full_name || t.name || `Teacher ${t.id}`
    }));
    setTeachers(teachersWithNames);
  };

  const fetchNotifications = async () => {
    try {
      const { data, error } = await supabase
        .from('transport_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(10);

      if (error && error.message.includes('does not exist')) {
        console.log('transport_notifications table missing. Using mock data.');
        setNotifications([
          { id: 1, type: 'Alert', message: 'Bus #KCA 123 is running late', created_at: new Date().toISOString() },
          { id: 2, type: 'Info', message: 'Route "North Zone" completed successfully', created_at: new Date(Date.now() - 3600000).toISOString() },
        ]);
        return;
      }

      if (error) throw error;
      setNotifications(data || []);
    } catch (err) {
      console.error("Notifications fetch error:", err.message);
      setNotifications([
        { id: 1, type: 'System', message: 'Unable to load notifications', created_at: new Date().toISOString() }
      ]);
    }
  };

  const fetchStats = async () => {
    setLoading(true);
    try {
      const { count: totalRoutes } = await supabase.from('routes').select('*', { count: 'exact', head: true });
      const { count: totalBuses } = await supabase.from('busses').select('*', { count: 'exact', head: true });

      let activeBuses = 0;
      try {
        const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
        const { data: gpsLogs, error: gpsError } = await supabase
          .from('gps_logs')
          .select('bus_id,created_at')
          .gte('created_at', fiveMinAgo);

        if (gpsError && gpsError.message.includes('does not exist')) {
          console.log('gps_logs table missing. Simulating active buses.');
          activeBuses = Math.min(3, totalBuses || 0);
        } else if (gpsError) {
          throw gpsError;
        } else {
          activeBuses = gpsLogs ? new Set(gpsLogs.map(l => l.bus_id)).size : 0;
        }
      } catch (err) {
        console.error("GPS logs error:", err.message);
        activeBuses = 0;
      }

      const today = new Date().toISOString().split('T')[0];
      const { count: completedRoutes } = await supabase
        .from('routes')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'completed')
        .gte('created_at', `${today}T00:00:00`);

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
        weeklyCompleted: weekly || 0,
      });
    } catch (err) {
      console.error("Stats fetch error:", err.message);
      Alert.alert('Error', 'Could not load dashboard stats.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
    fetchBuses();
    fetchRoutes();
    fetchTeachers();
    fetchNotifications();
  }, []);

  const handleCreateRoute = async () => {
    if (!routeName.trim()) return Alert.alert('Error', 'Route name is required');
    if (!routeStart) return Alert.alert('Error', 'Please select a start location');
    if (!routeEnd) return Alert.alert('Error', 'Please select an end location');
    
    setModalLoading(true);
    try {
      // 1. Create route
      const { data: routeData, error: routeError } = await supabase
        .from('routes')
        .insert([{ 
          name: routeName.trim(), 
          description: routeDesc.trim() || null,
          status: 'pending',
        }])
        .select();

      if (routeError) throw routeError;
      const routeId = routeData[0].id;

      // 2. Add school stop (start point)
      const { error: schoolStopError } = await supabase
        .from('stops')
        .insert({
          route_id: routeId,
          stop_name: 'School Start',
          latitude: routeStart.lat,
          longitude: routeStart.lng,
          order_number: 1,
          is_school: true,
          geofence_radius: 100
        });

      // 3. Add end point stop
      const { error: endStopError } = await supabase
        .from('stops')
        .insert({
          route_id: routeId,
          stop_name: 'End Point',
          latitude: routeEnd.lat,
          longitude: routeEnd.lng,
          order_number: 2,
          is_school: false,
          geofence_radius: 100
        });

      if (schoolStopError || endStopError) {
        // Rollback
        await supabase.from('routes').delete().eq('id', routeId);
        throw new Error('Failed to create route stops');
      }
      
      setShowCreateRoute(false);
      setRouteName('');
      setRouteDesc('');
      setRouteStart(null);
      setRouteEnd(null);
      await fetchStats();
      await fetchRoutes();
      Alert.alert('Success', 'Route created successfully');
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to create route');
    } finally {
      setModalLoading(false);
    }
  };

  const handleAssignBus = async () => {
    if (!selectedRoute || !selectedBus) {
      return Alert.alert('Error', 'Please select both a route and a bus');
    }
    
    setModalLoading(true);
    try {
      // Update route directly (since we use routes.bus_id)
      const { error } = await supabase
        .from('routes')
        .update({ 
          bus_id: selectedBus
        })
        .eq('id', selectedRoute);
      
      if (error) throw error;
      
      setShowAssignBus(false);
      setSelectedRoute(null);
      setSelectedBus(null);
      await fetchRoutes(); // Refresh to show assigned bus
      Alert.alert('Success', 'Bus assigned to route successfully');
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to assign bus');
    } finally {
      setModalLoading(false);
    }
  };

  const handleAddBus = async () => {
    if (!busForm.number_plate.trim()) {
      return Alert.alert('Error', 'Number plate is required');
    }
    
    setModalLoading(true);
    try {
      const { data: existing } = await supabase
        .from('busses')
        .select('id')
        .eq('number_plate', busForm.number_plate.trim())
        .limit(1);
      
      if (existing && existing.length > 0) {
        Alert.alert('Error', 'A bus with this number plate already exists');
        setModalLoading(false);
        return;
      }

      const { error } = await supabase.from('busses').insert([{
        number_plate: busForm.number_plate.trim(),
        driver_name: busForm.driver_name.trim() || null,
        driver_phone: busForm.driver_phone.trim() || null,
        capacity: parseInt(busForm.capacity, 10) || 40,
        status: busForm.status,
        latitude: busLocation?.lat || null,
        longitude: busLocation?.lng || null,
      }]);
      
      if (error) throw error;
      
      setShowAddBus(false);
      setBusForm({
        number_plate: '',
        driver_name: '',
        driver_phone: '',
        capacity: '40',
        status: 'active',
      });
      await fetchBuses();
      Alert.alert('Success', 'Bus added successfully');
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to add bus');
    } finally {
      setModalLoading(false);
    }
  };

  const handleStartRoute = async (routeId) => {
    try {
      const { error } = await supabase
        .from('routes')
        .update({ status: 'active' })
        .eq('id', routeId);
      if (error) throw error;
      await fetchRoutes();
      Alert.alert('Success', 'Route started successfully');
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to start route');
    }
  };

  const handleEndRoute = async (routeId) => {
    try {
      const { error } = await supabase
        .from('routes')
        .update({ status: 'ended' })
        .eq('id', routeId);
      if (error) throw error;
      await fetchRoutes();
      Alert.alert('Success', 'Route ended successfully');
    } catch (err) {
      Alert.alert('Error', err.message || 'Failed to end route');
    }
  };

  const activeRoutes = routes.filter(r => r.status === 'active');
  const pendingRoutes = routes.filter(r => r.status === 'pending');
  const completedRoutes = routes.filter(r => r.status === 'completed' || r.status === 'ended');

  const handleSignOut = async () => {
    try {
      await supabase.auth.signOut();
      navigation.reset({
        index: 0,
        routes: [{ name: 'SignIn' }],
      });
    } catch (err) {
      Alert.alert('Error', 'Failed to sign out');
    }
  };

  // Helper function to get icon color based on notification type
  const getNotificationIconColor = (type) => {
    switch (type?.toLowerCase()) {
      case 'alert': return '#ef4444';
      case 'warning': return '#f59e0b';
      case 'info': return '#3b82f6';
      case 'success': return '#10b981';
      default: return '#6b7280';
    }
  };

  const getNotificationIconName = (type) => {
    switch (type?.toLowerCase()) {
      case 'alert': return 'alert-circle';
      case 'warning': return 'alert';
      case 'info': return 'information';
      case 'success': return 'check-circle';
      default: return 'bell';
    }
  };

  const closeAssignBusModal = () => setShowAssignBus(false);

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <StatusBar barStyle="dark-content" backgroundColor="#fff" />
      
      {/* Header with Profile & Sign Out */}
      <View style={tw`px-6 pt-12 pb-6 bg-white shadow-sm`}>
        <View style={tw`flex-row justify-between items-center mb-4`}>
          <View>
            <Text style={tw`text-2xl font-bold text-gray-900`}>Transport</Text>
            <Text style={tw`text-lg text-gray-600`}>Dashboard</Text>
          </View>
          <TouchableOpacity
            style={tw`bg-red-500 px-4 py-2 rounded-lg flex-row items-center`}
            onPress={handleSignOut}
          >
            <Icon name="logout" size={18} color="#fff" />
            <Text style={tw`text-white font-medium ml-2`}>Sign Out</Text>
          </TouchableOpacity>
        </View>
        
        {/* Stats Overview Cards */}
        <View style={tw`flex-row justify-between`}>
          <StatCard 
            title="Total Routes" 
            value={loading ? '...' : stats.totalRoutes} 
            icon="routes" 
            color="#3b82f6" 
            loading={loading}
          />
          <StatCard 
            title="Total Buses" 
            value={loading ? '...' : stats.totalBuses} 
            icon="bus" 
            color="#10b981" 
            loading={loading}
          />
          <StatCard 
            title="Active Buses" 
            value={loading ? '...' : stats.activeBuses} 
            icon="bus-clock" 
            color="#f59e0b" 
            loading={loading}
          />
        </View>
      </View>

      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-24`}>

        {/* Quick Actions Section */}
        <View style={tw`px-6 mt-6`}>
          <Text style={tw`text-xl font-bold text-gray-900 mb-4`}>Quick Actions</Text>
          <View style={tw`bg-white rounded-2xl p-4 shadow-sm`}>
            <View style={tw`flex-row flex-wrap gap-3 justify-center`}>
              <ActionButton 
                title="Create Route" 
                icon="plus" 
                color="bg-blue-600" 
                onPress={() => setShowCreateRoute(true)} 
              />
              <ActionButton 
                title="Assign Bus" 
                icon="bus" 
                color="bg-green-600" 
                onPress={() => setShowAssignBus(true)} 
              />
              <ActionButton 
                title="Add Bus" 
                icon="plus-box" 
                color="bg-yellow-600" 
                onPress={() => setShowAddBus(true)} 
              />
              <ActionButton 
                title="Start Route" 
                icon="play" 
                color="bg-emerald-600" 
                onPress={() => {
                  if (pendingRoutes.length === 0) {
                    Alert.alert('Info', 'No pending routes to start');
                  } else {
                    // Navigate to RouteManagementTab or show list
                    navigation.navigate('RouteManagement');
                  }
                }} 
              />
            </View>
          </View>
        </View>

        {/* Today's Summary */}
        <View style={tw`px-6 mt-8`}>
          <Text style={tw`text-xl font-bold text-gray-900 mb-4`}>Today's Summary</Text>
          <View style={tw`bg-white rounded-2xl p-5 shadow-sm`}>
            <View style={tw`flex-row justify-between items-center mb-4`}>
              <View>
                <Text style={tw`text-sm text-gray-500`}>Completed Routes</Text>
                <Text style={tw`text-3xl font-bold text-gray-900`}>{loading ? '...' : stats.completedRoutes}</Text>
              </View>
              <View style={tw`w-16 h-16 bg-green-100 rounded-full flex items-center justify-center`}>
                <Icon name="check-circle" size={32} color="#10b981" />
              </View>
            </View>
            <View style={tw`flex-row justify-between`}>
              <View>
                <Text style={tw`text-sm text-gray-500`}>This Week</Text>
                <Text style={tw`text-xl font-semibold text-gray-700`}>{loading ? '...' : stats.weeklyCompleted}</Text>
              </View>
              <View>
                <Text style={tw`text-sm text-gray-500`}>Pending Routes</Text>
                <Text style={tw`text-xl font-semibold text-gray-700`}>{pendingRoutes.length}</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Pending Routes Section */}
        <View style={tw`px-6 mt-8`}>
          <View style={tw`flex-row justify-between items-center mb-4`}>
            <Text style={tw`text-xl font-bold text-gray-900`}>Pending Routes</Text>
            <Text style={tw`text-sm text-gray-500`}>{pendingRoutes.length} pending</Text>
          </View>
          {pendingRoutes.length === 0 ? (
            <View style={tw`bg-white rounded-2xl p-6 shadow-sm items-center`}>
              <Icon name="routes" size={48} color="#9ca3af" style={tw`mb-4`} />
              <Text style={tw`text-gray-500 text-center`}>No pending routes.</Text>
            </View>
          ) : (
            <View style={tw`space-y-3`}>
              {pendingRoutes.map(r => (
                <View key={r.id} style={tw`bg-white rounded-xl p-4 shadow-sm flex-row items-center`}>
                  <View style={tw`w-12 h-12 bg-gray-100 rounded-lg flex items-center justify-center mr-4`}>
                    <Icon name="routes" size={24} color="#6b7280" />
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`font-semibold text-gray-900 text-lg`}>{r.name}</Text>
                    {r.description && <Text style={tw`text-gray-600 text-sm mt-1`}>{r.description}</Text>}
                  </View>
                  <TouchableOpacity 
                    style={tw`bg-green-600 px-3 py-1 rounded-lg`}
                    onPress={() => handleStartRoute(r.id)}
                  >
                    <Text style={tw`text-white text-xs font-medium`}>Start Route</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Active Routes Section */}
        <View style={tw`px-6 mt-8`}>
          <View style={tw`flex-row justify-between items-center mb-4`}>
            <Text style={tw`text-xl font-bold text-gray-900`}>Active Routes</Text>
            <Text style={tw`text-sm text-gray-500`}>{activeRoutes.length} active</Text>
          </View>
          {activeRoutes.length === 0 ? (
            <View style={tw`bg-white rounded-2xl p-6 shadow-sm items-center`}>
              <Icon name="bus-clock" size={48} color="#f59e0b" style={tw`mb-4`} />
              <Text style={tw`text-gray-500 text-center`}>No routes are currently active.</Text>
            </View>
          ) : (
            <View style={tw`space-y-3`}>
              {activeRoutes.map(r => (
                <View key={r.id} style={tw`bg-white rounded-xl p-4 shadow-sm flex-row items-center`}>
                  <View style={tw`w-12 h-12 bg-blue-100 rounded-lg flex items-center justify-center mr-4`}>
                    <Icon name="bus" size={24} color="#3b82f6" />
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`font-semibold text-gray-900 text-lg`}>{r.name}</Text>
                    {r.description && <Text style={tw`text-gray-600 text-sm mt-1`}>{r.description}</Text>}
                    {r.bus_id && (
                      <Text style={tw`text-xs text-gray-500 mt-1`}>
                        Bus: {buses.find(b => b.id === r.bus_id)?.number_plate || 'Not assigned'}
                      </Text>
                    )}
                  </View>
                  <TouchableOpacity 
                    style={tw`bg-orange-600 px-3 py-1 rounded-lg`}
                    onPress={() => handleEndRoute(r.id)}
                  >
                    <Text style={tw`text-white text-xs font-medium`}>End Route</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Completed Routes Section */}
        <View style={tw`px-6 mt-8`}>
          <View style={tw`flex-row justify-between items-center mb-4`}>
            <Text style={tw`text-xl font-bold text-gray-900`}>Completed Today</Text>
            <Text style={tw`text-sm text-gray-500`}>{completedRoutes.length} completed</Text>
          </View>
          {completedRoutes.length === 0 ? (
            <View style={tw`bg-white rounded-2xl p-6 shadow-sm items-center`}>
              <Icon name="check-circle-outline" size={48} color="#10b981" style={tw`mb-4`} />
              <Text style={tw`text-gray-500 text-center`}>No routes completed today.</Text>
            </View>
          ) : (
            <View style={tw`space-y-3`}>
              {completedRoutes.map(r => (
                <View key={r.id} style={tw`bg-white rounded-xl p-4 shadow-sm flex-row items-center`}>
                  <View style={tw`w-12 h-12 bg-green-100 rounded-lg flex items-center justify-center mr-4`}>
                    <Icon name="check" size={24} color="#10b981" />
                  </View>
                  <View style={tw`flex-1`}>
                    <Text style={tw`font-semibold text-gray-900 text-lg`}>{r.name}</Text>
                    {r.description && <Text style={tw`text-gray-600 text-sm mt-1`}>{r.description}</Text>}
                  </View>
                  <Text style={tw`text-green-600 text-sm font-medium`}>
                    {r.status === 'completed' ? 'Completed' : 'Ended'}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Notifications Section */}
        <View style={tw`px-6 mt-8 mb-8`}>
          <View style={tw`flex-row justify-between items-center mb-4`}>
            <Text style={tw`text-xl font-bold text-gray-900`}>Notifications</Text>
            <Text style={tw`text-sm text-gray-500`}>{notifications.length} new</Text>
          </View>
          {notifications.length === 0 ? (
            <View style={tw`bg-white rounded-2xl p-6 shadow-sm items-center`}>
              <Icon name="bell-off" size={48} color="#9ca3af" style={tw`mb-4`} />
              <Text style={tw`text-gray-500 text-center`}>No notifications at the moment.</Text>
            </View>
          ) : (
            <View style={tw`space-y-3`}>
              {notifications.map(n => (
                <View key={n.id} style={tw`bg-white rounded-xl p-4 shadow-sm`}>
                  <View style={tw`flex-row items-start`}>
                    <View style={[tw`w-10 h-10 rounded-full flex items-center justify-center mr-3`, { backgroundColor: getNotificationIconColor(n.type) + '20' }]}>
                      <Icon name={getNotificationIconName(n.type)} size={20} color={getNotificationIconColor(n.type)} />
                    </View>
                    <View style={tw`flex-1`}>
                      <View style={tw`flex-row justify-between items-start`}>
                        <Text style={tw`font-semibold text-gray-900`}>{n.type || 'Notification'}</Text>
                        <Text style={tw`text-xs text-gray-500 ml-2`}>{new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
                      </View>
                      <Text style={tw`text-gray-700 mt-1`}>{n.message}</Text>
                      <Text style={tw`text-xs text-gray-500 mt-2`}>{new Date(n.created_at).toLocaleDateString()}</Text>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Floating Action Button for Quick Add */}
      <TouchableOpacity 
        style={tw`absolute bottom-8 right-8 w-16 h-16 bg-blue-600 rounded-full flex items-center justify-center shadow-lg`}
        onPress={() => setShowCreateRoute(true)}
      >
        <Icon name="plus" size={28} color="#fff" />
      </TouchableOpacity>

      {/* LOADING OVERLAY */}
      {(loading || modalLoading) && (
        <View style={tw`absolute inset-0 bg-black/20 justify-center items-center z-10`}>
          <View style={tw`bg-white rounded-2xl p-6 flex items-center`}>
            <ActivityIndicator size="large" color="#037f8c" />
            <Text style={tw`mt-4 text-gray-700 font-medium`}>
              {modalLoading ? 'Processing...' : 'Loading dashboard...'}
            </Text>
          </View>
        </View>
      )}

      {/* Create Route Modal */}
      <Modal visible={showCreateRoute} transparent animationType="slide" onRequestClose={() => setShowCreateRoute(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl p-6`}>
            <Text style={tw`text-2xl font-bold mb-6 text-center`}>Create New Route</Text>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Route Name *</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Enter route name"
                value={routeName}
                onChangeText={setRouteName}
                editable={!modalLoading}
              />
            </View>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Description</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Optional description"
                value={routeDesc}
                onChangeText={setRouteDesc}
                editable={!modalLoading}
                multiline
                numberOfLines={3}
              />
            </View>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Select Start Point *</Text>
              <MapPicker
                initialCoordinate={
                  routeStart
                    ? [routeStart.lng, routeStart.lat]
                    : null
                }
                onCoordinateSelected={(coords) => {
                  setRouteStart({
                    lat: coords.lat,
                    lng: coords.lng
                  });
                }}
              />
            </View>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Select End Point *</Text>
              <MapPicker
                initialCoordinate={
                  routeEnd
                    ? [routeEnd.lng, routeEnd.lat]
                    : null
                }
                onCoordinateSelected={(coords) => {
                  setRouteEnd({
                    lat: coords.lat,
                    lng: coords.lng
                  });
                }}
              />
            </View>
            
            <View style={tw`flex-row gap-3`}>
              <TouchableOpacity 
                style={tw`flex-1 bg-gray-200 rounded-xl py-3`}
                onPress={() => setShowCreateRoute(false)}
                disabled={modalLoading}
              >
                <Text style={tw`text-center font-medium text-gray-800`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={tw`flex-1 bg-blue-600 rounded-xl py-3`}
                onPress={handleCreateRoute}
                disabled={modalLoading || !routeName.trim() || !routeStart || !routeEnd}
              >
                <Text style={tw`text-white text-center font-medium`}>
                  {modalLoading ? 'Creating...' : 'Create Route'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Assign Bus Modal */}
      <Modal
        visible={showAssignBus}
        transparent
        animationType="slide"
        onRequestClose={closeAssignBusModal}
      >
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl p-6`}>
            <Text style={tw`text-2xl font-bold mb-6 text-center`}>Assign Bus to Route</Text>

            {/* Route Selection */}
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Select Route *</Text>
              <ScrollView style={tw`max-h-36 bg-gray-50 rounded-xl p-2`}>
                {routes.length === 0 ? (
                  <Text style={tw`text-gray-500 py-4 text-center`}>No routes available</Text>
                ) : (
                  routes.map((r) => (
                    <TouchableOpacity
                      key={r.id}
                      style={tw`py-3 px-4 rounded-lg ${
                        selectedRoute === r.id ? 'bg-blue-100 border-2 border-blue-300' : 'bg-white'
                      }`}
                      onPress={() => setSelectedRoute(r.id)}
                    >
                      <Text
                        style={tw`${
                          selectedRoute === r.id ? 'font-semibold text-blue-800' : 'text-gray-800'
                        }`}
                      >
                        {r.name}
                      </Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </View>

            {/* Bus Selection */}
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Select Bus *</Text>
              <ScrollView style={tw`max-h-36 bg-gray-50 rounded-xl p-2`}>
                {buses.length === 0 ? (
                  <Text style={tw`text-gray-500 py-4 text-center`}>No buses available</Text>
                ) : (
                  buses.map((b) => (
                    <TouchableOpacity
                      key={b.id}
                      style={tw`py-3 px-4 rounded-lg ${
                        selectedBus === b.id ? 'bg-green-100 border-2 border-green-300' : 'bg-white'
                      }`}
                      onPress={() => setSelectedBus(b.id)}
                    >
                      <Text
                        style={tw`${
                          selectedBus === b.id ? 'font-semibold text-green-800' : 'text-gray-800'
                        }`}
                      >
                        {b.number_plate}
                        {b.driver_name ? ` (${b.driver_name})` : ''}
                      </Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </View>

            {/* Action Buttons */}
            <View style={tw`flex-row gap-3`}>
              <TouchableOpacity
                style={tw`flex-1 bg-gray-200 rounded-xl py-3`}
                onPress={closeAssignBusModal}
                disabled={modalLoading}
              >
                <Text style={tw`text-center font-medium text-gray-800`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  tw`flex-1 rounded-xl py-3`,
                  modalLoading || !selectedRoute || !selectedBus
                    ? tw`bg-gray-300`
                    : tw`bg-blue-600`,
                ]}
                onPress={handleAssignBus}
                disabled={modalLoading || !selectedRoute || !selectedBus}
              >
                <Text
                  style={tw`text-center font-medium ${
                    modalLoading || !selectedRoute || !selectedBus ? 'text-gray-500' : 'text-white'
                  }`}
                >
                  {modalLoading ? 'Assigning...' : 'Assign Bus'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Add Bus Modal */}
      <Modal visible={showAddBus} transparent animationType="slide" onRequestClose={() => setShowAddBus(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-3xl p-6`}>
            <Text style={tw`text-2xl font-bold mb-6 text-center`}>Add New Bus</Text>
            
            <View style={tw`mb-4`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Number Plate *</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Enter bus number plate"
                value={busForm.number_plate}
                onChangeText={v => setBusForm(f => ({ ...f, number_plate: v }))}
                editable={!modalLoading}
              />
            </View>
            
            <View style={tw`mb-4`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Driver Name</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Enter driver's name"
                value={busForm.driver_name}
                onChangeText={v => setBusForm(f => ({ ...f, driver_name: v }))}
                editable={!modalLoading}
              />
            </View>
            
            <View style={tw`mb-4`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Driver Phone</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Enter driver's phone"
                value={busForm.driver_phone}
                onChangeText={v => setBusForm(f => ({ ...f, driver_phone: v }))}
                keyboardType="phone-pad"
                editable={!modalLoading}
              />
            </View>
            
            <View style={tw`mb-4`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Capacity</Text>
              <TextInput
                style={tw`border border-gray-300 rounded-xl px-4 py-3`}
                placeholder="Enter passenger capacity"
                value={busForm.capacity}
                onChangeText={v => setBusForm(f => ({ ...f, capacity: v.replace(/[^0-9]/g, '') }))}
                keyboardType="numeric"
                editable={!modalLoading}
              />
            </View>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-2`}>Bus Depot Location</Text>
              <MapPicker
                initialCoordinate={
                  busLocation
                    ? [busLocation.lng, busLocation.lat]
                    : null
                }
                onCoordinateSelected={(coords) => {
                  setBusLocation({
                    lat: coords.lat,
                    lng: coords.lng
                  });
                }}
              />
            </View>
            
            <View style={tw`mb-6`}>
              <Text style={tw`text-sm font-medium text-gray-700 mb-3`}>Status</Text>
              <View style={tw`flex-row flex-wrap gap-2`}>
                {['active', 'inactive', 'maintenance'].map(status => (
                  <TouchableOpacity
                    key={status}
                    style={tw`flex-1 py-3 rounded-xl ${busForm.status === status ? 'bg-blue-600' : 'bg-gray-200'}`}
                    onPress={() => !modalLoading && setBusForm(f => ({ ...f, status }))}
                    disabled={modalLoading}
                  >
                    <Text style={tw`text-center font-medium ${busForm.status === status ? 'text-white' : 'text-gray-800'}`}>
                      {status.charAt(0).toUpperCase() + status.slice(1)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            
            <View style={tw`flex-row gap-3`}>
              <TouchableOpacity 
                style={tw`flex-1 bg-gray-200 rounded-xl py-3`}
                onPress={() => setShowAddBus(false)}
                disabled={modalLoading}
              >
                <Text style={tw`text-center font-medium text-gray-800`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={tw`flex-1 bg-blue-600 rounded-xl py-3`}
                onPress={handleAddBus}
                disabled={modalLoading || !busForm.number_plate.trim()}
              >
                <Text style={tw`text-white text-center font-medium`}>
                  {modalLoading ? 'Adding...' : 'Add Bus'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

// Reusable Stat Card Component
const StatCard = ({ title, value, icon, color, loading }) => (
  <View style={tw`bg-white rounded-xl p-4 shadow-sm flex-1 mx-1`}>
    <View style={[tw`flex-row items-center mb-2`, { opacity: loading ? 0.5 : 1 }]}>
      <View style={[tw`w-8 h-8 rounded-lg flex items-center justify-center mr-2`, { backgroundColor: color + '20' }]}>
        <Icon name={icon} size={20} color={color} />
      </View>
      <Text style={tw`text-xs font-medium text-gray-500`}>{title}</Text>
    </View>
    <Text style={tw`text-2xl font-bold text-gray-900`}>{loading ? (
      <ActivityIndicator size="small" color={color} />
    ) : value}</Text>
  </View>
);

// Reusable Action Button Component
const ActionButton = ({ title, icon, color, onPress }) => (
  <TouchableOpacity 
    style={tw`${color} rounded-xl py-3 px-4 flex-1 min-w-[120px] items-center shadow-sm`}
    onPress={onPress}
  >
    <Icon name={icon} size={20} color="#fff" />
    <Text style={tw`text-white font-medium text-sm mt-1 text-center`}>{title}</Text>
  </TouchableOpacity>
);

export default TransportDashboard;