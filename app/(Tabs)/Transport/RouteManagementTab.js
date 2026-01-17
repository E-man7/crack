import React, { useEffect, useState, useRef } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Checkbox from 'expo-checkbox';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import supabase from '../../supabase';
import MapPicker from '../../MapPicker';
import MapMarker from '../../MapMarker';
import LocationSelector from './LocationSelector';
import { WebView } from 'react-native-webview';
import { calculateDistance, formatDistance } from '../../utils/distance';
import { getCurrentUserSchoolId } from '../../utils/schoolFilter';
import tw from 'twrnc';

const RouteManagementTab = () => {
  const [routes, setRoutes] = useState([]);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [stops, setStops] = useState([]);
  const [showAddStop, setShowAddStop] = useState(false);
  const [stopName, setStopName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [students, setStudents] = useState([]);
  const [routeStudents, setRouteStudents] = useState([]);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [assignedTeacher, setAssignedTeacher] = useState(null);
  const [routeAssignments, setRouteAssignments] = useState([]);
  const [showCreateRoute, setShowCreateRoute] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [routeDesc, setRouteDesc] = useState('');
  const [creatingRoute, setCreatingRoute] = useState(false);
  const [routeStartLocation, setRouteStartLocation] = useState({ lat: '', lng: '' });
  const [routeEndLocation, setRouteEndLocation] = useState({ lat: '', lng: '' });
  const [schoolLocation, setSchoolLocation] = useState({ id: null, latitude: '', longitude: '', school_name: '' });
  const [geofenceRadius, setGeofenceRadius] = useState('100');
  const [showSetSchool, setShowSetSchool] = useState(false);
  const [previewLocation, setPreviewLocation] = useState(null);
  const [showPreviewMap, setShowPreviewMap] = useState(false);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [addingStop, setAddingStop] = useState(false);
  const [removingStopId, setRemovingStopId] = useState(null);
  const [removingStudentId, setRemovingStudentId] = useState(null);
  const [webViewLoading, setWebViewLoading] = useState(false);
  const [webViewError, setWebViewError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deletingRouteId, setDeletingRouteId] = useState(null);
  const currentRouteIdRef = useRef(null);
  const [teachers, setTeachers] = useState([]);
  const [routeDistanceKm, setRouteDistanceKm] = useState(null);
  const [schoolMapMode, setSchoolMapMode] = useState('compact'); // 'compact' | 'fullscreen'
  const [createRouteMapMode, setCreateRouteMapMode] = useState('compact');
  const [addStopMapMode, setAddStopMapMode] = useState('compact');
  // ✅ Add user context state
  const [userSchoolId, setUserSchoolId] = useState(null);
  const [tscNumber, setTscNumber] = useState(null);
  const [userType, setUserType] = useState('teacher');
  const [routeStatus, setRouteStatus] = useState('pending');
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [showAddStudentFullscreen, setShowAddStudentFullscreen] = useState(false);
  const [buses, setBuses] = useState([]);
  const [assignedBus, setAssignedBus] = useState(null);

  const fetchRoutes = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase.from('routes').select('*');
      if (error) throw error;
      setRoutes(data || []);
    } catch (err) {
      console.error('Failed to fetch routes:', err);
      Alert.alert('Error', 'Could not load routes. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ✅ NEW: Fetch user session to get TSC number and user type
  const fetchUserSession = async () => {
    try {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error || !user) throw error;
      
      setTscNumber(user.user_metadata?.tsc_number);
      setUserType(user.user_metadata?.user_type || 'teacher');
    } catch (err) {
      console.error('Failed to fetch user session:', err);
    }
  };

  // ✅ NEW: Fetch user's school ID using the utility function
  const fetchUserSchoolId = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setUserSchoolId(null);
        return;
      }

      const tsc = user.user_metadata?.tsc_number;
      const schoolId = await getCurrentUserSchoolId({ adm_no: null, tsc_number: tsc });
      setUserSchoolId(schoolId);
    } catch (err) {
      console.error('Failed to fetch user school ID:', err);
      setUserSchoolId(null);
    }
  };

  // ✅ UPDATED: Secure fetchSchoolLocation - only fetch user's school
  const fetchSchoolLocation = async () => {
    try {
      setLoading(true);

      // If no user school ID, cannot fetch
      if (!userSchoolId) {
        setSchoolLocation({ id: null, latitude: '', longitude: '', school_name: '' });
        return;
      }

      // Fetch only the school tied to this user
      const { data: school, error } = await supabase
        .from('schools')
        .select('id, school_name, latitude, longitude')
        .eq('id', userSchoolId)
        .single();

      if (error || !school) throw error;

      setSchoolLocation({
        id: school.id,
        latitude: school.latitude != null ? school.latitude.toString() : '',
        longitude: school.longitude != null ? school.longitude.toString() : '',
        school_name: school.school_name || 'My School',
      });
    } catch (err) {
      console.error('Failed to fetch school location:', err);
      Alert.alert('Error', 'Could not load your school location.');
      setSchoolLocation({ id: null, latitude: '', longitude: '', school_name: '' });
    } finally {
      setLoading(false);
    }
  };

  const fetchStops = async (routeId) => {
    currentRouteIdRef.current = routeId;
    try {
      const { data, error } = await supabase.from('stops').select('*').eq('route_id', routeId).order('order_number');
      if (error) throw error;
      if (currentRouteIdRef.current === routeId) {
        setStops(data || []);
      }
    } catch (err) {
      if (currentRouteIdRef.current === routeId) {
        console.error('Failed to fetch stops:', err);
        Alert.alert('Error', 'Could not load stops.');
      }
    }
  };

  const fetchStudents = async () => {
    try {
      setLoading(true);
      let query = supabase.from('students').select('*');
      
      // Only show students from user's school
      if (userSchoolId) {
        query = query.eq('school_id', userSchoolId);
      }

      const { data, error } = await query;
      if (error) throw error;
      setStudents(data || []);
    } catch (err) {
      console.error('Failed to fetch students:', err);
      Alert.alert('Error', 'Could not load students.');
    } finally {
      setLoading(false);
    }
  };

  const fetchRouteStudents = async (routeId) => {
    currentRouteIdRef.current = routeId;
    try {
      const { data, error } = await supabase
        .from('student_route_status')
        .select('*,students(*)')
        .eq('route_id', routeId);
      if (error) throw error;
      if (currentRouteIdRef.current === routeId) {
        setRouteStudents(data || []);
      }
    } catch (err) {
      if (currentRouteIdRef.current === routeId) {
        console.error('Failed to fetch route students:', err);
        Alert.alert('Error', 'Could not load route students.');
      }
    }
  };

  const fetchTeachers = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase.from('teachers').select('*');
      if (error) throw error;
      setTeachers(data || []);
    } catch (err) {
      console.error('Failed to fetch teachers:', err);
      Alert.alert('Error', 'Could not load teachers.');
    } finally {
      setLoading(false);
    }
  };

  const fetchBuses = async () => {
    try {
      const { data, error } = await supabase.from('busses').select('*');
      if (error) throw error;
      setBuses(data || []);
    } catch (err) {
      console.error('Failed to fetch buses:', err);
    }
  };

  const fetchRouteAssignments = async (routeId) => {
    currentRouteIdRef.current = routeId;
    try {
      if (!routeId) return;
      const { data, error } = await supabase
        .from('route_assignments')
        .select('*,teachers(*)')
        .eq('route_id', routeId);
      if (error) throw error;
      if (currentRouteIdRef.current === routeId) {
        setRouteAssignments(data || []);
      }
    } catch (err) {
      if (currentRouteIdRef.current === routeId) {
        console.error('Failed to fetch route assignments:', err);
        Alert.alert('Error', 'Could not load route assignments.');
      }
    }
  };

  const isValidCoord = (str, type) => {
    const num = parseFloat(str);
    if (isNaN(num) || str.trim() === '' || !/^\s*-?\d+(\.\d+)?\s*$/.test(str)) return false;
    if (type === 'lat') return num >= -90 && num <= 90;
    if (type === 'lng') return num >= -180 && num <= 180;
    return false;
  };

  const closeCreateRouteModal = () => {
    setShowCreateRoute(false);
    setCreateRouteMapMode('compact');
    setRouteName('');
    setRouteDesc('');
    setRouteEndLocation({ lat: '', lng: '' });
    setRouteDistanceKm(null);
  };

  const closeSchoolModal = () => {
    setShowSetSchool(false);
    setSchoolMapMode('compact');
  };

  const closeAddStopModal = () => {
    setShowAddStop(false);
    setAddStopMapMode('compact');
  };

  // ✅ UPDATED: Call user session fetch first, then school ID, then school location
  useEffect(() => {
    fetchUserSession();
  }, []);

  useEffect(() => {
    fetchUserSchoolId();
  }, [tscNumber]);

  useEffect(() => {
    fetchSchoolLocation();
  }, [userSchoolId]);

  useEffect(() => {
    fetchRoutes();
    fetchStudents();
    fetchTeachers();
    fetchBuses();
  }, []);

  useEffect(() => {
    currentRouteIdRef.current = selectedRoute;
    if (selectedRoute) {
      fetchStops(selectedRoute);
      fetchRouteStudents(selectedRoute);
      fetchRouteAssignments(selectedRoute);
    } else {
      setStops([]);
      setRouteStudents([]);
      setRouteAssignments([]);
    }
  }, [selectedRoute]);

  // ✅ UPDATED: Track route status and bus assignment when selected
  useEffect(() => {
    currentRouteIdRef.current = selectedRoute;
    if (selectedRoute) {
      const route = routes.find(r => r.id === selectedRoute);
      // ✅ Ensure routeStatus is set from the selected route
      const status = route?.status || 'pending';
      setRouteStatus(status);
      setAssignedBus(route?.bus_id || null);
      fetchStops(selectedRoute);
      fetchRouteStudents(selectedRoute);
      fetchRouteAssignments(selectedRoute);
    } else {
      setStops([]);
      setRouteStudents([]);
      setRouteAssignments([]);
      setRouteStatus('pending');
      setAssignedBus(null);
    }
  }, [selectedRoute, routes]);

  // ✅ UPDATED: Fetch students when userSchoolId changes
  useEffect(() => {
    fetchStudents();
  }, [userSchoolId]);

  const handleCreateRoute = async () => {
    // Validation
    if (!routeName.trim()) {
      Alert.alert('Error', 'Route name is required');
      return;
    }

    // ✅ Use userSchoolId instead of schoolLocation.id
    if (!userSchoolId || !schoolLocation.latitude || !schoolLocation.longitude) {
      Alert.alert('Error', 'Your school must be assigned and its location set before creating a route.');
      return;
    }

    if (!routeEndLocation.lat || !routeEndLocation.lng) {
      Alert.alert('Error', 'Please select an end location.');
      return;
    }

    const startLat = parseFloat(schoolLocation.latitude);
    const startLng = parseFloat(schoolLocation.longitude);
    const endLat = parseFloat(routeEndLocation.lat);
    const endLng = parseFloat(routeEndLocation.lng);

    if (isNaN(startLat) || isNaN(startLng) || isNaN(endLat) || isNaN(endLng)) {
      Alert.alert('Error', 'Invalid coordinates');
      return;
    }

    setCreatingRoute(true);
    try {
      // 1. Create route WITH userSchoolId
      const { data: routeData, error: routeError } = await supabase
        .from('routes')
        .insert([
          {
            name: routeName,
            description: routeDesc || null,
            school_id: userSchoolId, // ✅ Use userSchoolId instead of schoolLocation.id
            status: 'pending'
          }
        ])
        .select();

      if (routeError) throw routeError;
      const routeId = routeData[0].id;

      // 2. Insert STOP #1: School
      const { error: schoolStopError } = await supabase
        .from('stops')
        .insert({
          route_id: routeId,
          stop_name: schoolLocation.school_name || 'School',
          latitude: startLat,
          longitude: startLng,
          order_number: 1,
          is_school: true,
          geofence_radius: 100
        });

      // 3. Insert STOP #2: End Point
      const { error: endStopError } = await supabase
        .from('stops')
        .insert({
          route_id: routeId,
          stop_name: 'End Point',
          latitude: endLat,
          longitude: endLng,
          order_number: 2,
          is_school: false,
          geofence_radius: 100
        });

      if (schoolStopError || endStopError) {
        // Rollback: delete route if stops fail
        await supabase.from('routes').delete().eq('id', routeId);
        throw new Error('Failed to create route stops');
      }

      Alert.alert('Success', 'Route created successfully!');
      closeCreateRouteModal();
      fetchRoutes();
    } catch (err) {
      console.error('Create route failed:', err);
      Alert.alert('Error', err.message || 'Could not create route.');
    } finally {
      setCreatingRoute(false);
    }
  };

  const handleAddStop = async () => {
    if (!stopName || !latitude || !longitude || !selectedRoute) {
      Alert.alert('Error', 'All fields are required');
      return;
    }

    if (!isValidCoord(latitude, 'lat') || !isValidCoord(longitude, 'lng')) {
      Alert.alert('Error', 'Invalid coordinates');
      return;
    }

    const parsed = parseInt(geofenceRadius, 10);
    const radius = isNaN(parsed) || parsed < 10 || parsed > 500 ? 100 : parsed;

    setAddingStop(true);
    try {
      const { data: maxOrderData } = await supabase
        .from('stops')
        .select('order_number')
        .eq('route_id', selectedRoute)
        .order('order_number', { ascending: false })
        .limit(1);

      let nextOrder = 1;
      if (maxOrderData && maxOrderData.length > 0 && maxOrderData[0].order_number != null) {
        nextOrder = maxOrderData[0].order_number + 1;
      }

      const lat = parseFloat(latitude);
      const lng = parseFloat(longitude);

      const { error } = await supabase.from('stops').insert([{
        route_id: selectedRoute,
        stop_name: stopName,
        latitude: lat,
        longitude: lng,
        order_number: nextOrder,
        geofence_radius: radius
      }]);
      if (error) Alert.alert('Error', error.message);
      else {
        closeAddStopModal();
        setStopName('');
        setLatitude('');
        setLongitude('');
        fetchStops(selectedRoute);
        Alert.alert('Success', 'Stop added');
      }
    } catch (err) {
      console.error('Failed to add stop:', err);
      Alert.alert('Error', 'Could not add stop.');
    } finally {
      setAddingStop(false);
    }
  };

  const handleRemoveStop = async (stopId) => {
    setRemovingStopId(stopId);
    const { error } = await supabase.from('stops').delete().eq('id', stopId);
    if (error) Alert.alert('Error', error.message);
    else {
      fetchStops(selectedRoute);
      Alert.alert('Success', 'Stop removed');
    }
    setRemovingStopId(null);
  };

  const handleDeleteRoute = async (routeId) => {
    Alert.alert(
      'Delete Route?',
      'This will delete the route and all associated stops. This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingRouteId(routeId);
            try {
              // Delete stops first
              await supabase.from('stops').delete().eq('route_id', routeId);
              // Delete route assignments
              await supabase.from('route_assignments').delete().eq('route_id', routeId);
              // Delete student route status
              await supabase.from('student_route_status').delete().eq('route_id', routeId);
              // Delete route
              const { error } = await supabase.from('routes').delete().eq('id', routeId);
              if (error) throw error;
              
              Alert.alert('Success', 'Route deleted');
              setSelectedRoute(null);
              fetchRoutes();
            } catch (err) {
              console.error('Failed to delete route:', err);
              Alert.alert('Error', 'Could not delete route.');
            } finally {
              setDeletingRouteId(null);
            }
          }
        }
      ]
    );
  };

  const handleRemoveStudent = async (id) => {
    setRemovingStudentId(id);
    const { error } = await supabase.from('student_route_status').delete().eq('id', id);
    if (error) Alert.alert('Error', error.message);
    else {
      fetchRouteStudents(selectedRoute);
      Alert.alert('Success', 'Student removed from route');
    }
    setRemovingStudentId(null);
  };

  const handleAssignTeacher = async () => {
    if (!selectedRoute || !assignedTeacher) return;
    
    try {
      const { error } = await supabase
        .from('route_assignments')
        .upsert(
          {
            route_id: selectedRoute,
            staff_id: assignedTeacher,
            status: 'active'
          },
          { onConflict: ['route_id', 'staff_id'] }
        );
      
      if (error) throw error;
      
      Alert.alert('Success', 'Teacher assigned to route');
      fetchRouteAssignments(selectedRoute);
    } catch (err) {
      console.error('Failed to assign teacher:', err);
      Alert.alert('Error', err.message || 'Could not assign teacher');
    }
  };

  const handleMarkBoarded = async (studentRouteStatusId) => {
    const { error } = await supabase
      .from('student_route_status')
      .update({ boarded: true, boarded_at: new Date().toISOString(), status: 'onboard' })
      .eq('id', studentRouteStatusId);
    if (error) Alert.alert('Error', error.message);
    else fetchRouteStudents(selectedRoute);
  };

  const handleMarkAlighted = async (studentRouteStatusId) => {
    const { error } = await supabase
      .from('student_route_status')
      .update({ alighted: true, alighted_at: new Date().toISOString(), status: 'completed' })
      .eq('id', studentRouteStatusId);
    if (error) Alert.alert('Error', error.message);
    else fetchRouteStudents(selectedRoute);
  };

  const handleCompleteRoute = async () => {
    if (routeStudents.some(s => !s.alighted)) {
      Alert.alert(
        'Confirm',
        'Some students have not alighted. Complete route anyway?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Complete',
            style: 'destructive',
            onPress: async () => {
              const { error } = await supabase.from('routes').update({ status: 'completed' }).eq('id', selectedRoute);
              if (error) Alert.alert('Error', error.message);
              else {
                Alert.alert('Success', 'Route marked as completed');
                fetchRoutes();
                setSelectedRoute(null);
                setRouteStudents([]);
                setStops([]);
              }
            }
          }
        ]
      );
    } else {
      const { error } = await supabase.from('routes').update({ status: 'completed' }).eq('id', selectedRoute);
      if (error) Alert.alert('Error', error.message);
      else {
        Alert.alert('Success', 'Route marked as completed');
        fetchRoutes();
        setSelectedRoute(null);
        setRouteStudents([]);
        setStops([]);
      }
    }
  };

  const handleToggleStudent = (adm_no) => {
    setSelectedStudents(prev =>
      prev.includes(adm_no)
        ? prev.filter(s => s !== adm_no)
        : [...prev, adm_no]
    );
  };

  const handleAddSelectedStudents = async () => {
    if (!selectedRoute || selectedStudents.length === 0) return;
    const inserts = selectedStudents.map(adm_no => ({
      student_adm_no: adm_no,
      route_id: selectedRoute,
      status: 'pending'
    }));
    const { error } = await supabase.from('student_route_status').insert(inserts);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowAddStudent(false);
      setSelectedStudents([]);
      fetchRouteStudents(selectedRoute);
      Alert.alert('Success', 'Students added to route');
    }
  };

  // ✅ UPDATED: Secure handleSetSchoolLocation with ownership validation
  const handleSetSchoolLocation = async () => {
    // 🔒 CRITICAL: Verify user is assigned to a school
    if (!userSchoolId) {
      Alert.alert('Error', 'You are not assigned to a school. Contact your administrator.');
      return;
    }

    if (
      !schoolLocation.latitude ||
      !schoolLocation.longitude ||
      !isValidCoord(schoolLocation.latitude, 'lat') ||
      !isValidCoord(schoolLocation.longitude, 'lng')
    ) {
      Alert.alert('Error', 'Please select a valid location on the map.');
      return;
    }

    try {
      const updateData = {
        latitude: parseFloat(schoolLocation.latitude),
        longitude: parseFloat(schoolLocation.longitude),
        school_name: schoolLocation.school_name && schoolLocation.school_name !== 'My School'
          ? schoolLocation.school_name
          : 'My School',
      };

      // 🔒 CRITICAL: Only update if school_id matches user's school
      const { error: updateError } = await supabase
        .from('schools')
        .update(updateData)
        .eq('id', userSchoolId);

      if (updateError) throw updateError;

      // ✅ Re-fetch the updated school location to display latest data
      await fetchSchoolLocation();

      Alert.alert(
        '✅ School Location Set!',
        'This will be the default starting point for all new routes.',
        [{ text: 'OK' }]
      );

      closeSchoolModal();
    } catch (err) {
      console.error('Set school failed:', err);
      Alert.alert('Error', err.message || 'Failed to save school location.');
    }
  };

  // ✅ Helper: Ensure school location has valid fallback
  const getSchoolLocationWithFallback = () => {
    if (schoolLocation?.latitude && schoolLocation?.longitude) {
      return schoolLocation;
    }
    return {
      ...schoolLocation,
      latitude: '-1.286389',
      longitude: '36.817223',
    };
  };

  const handleStartRoute = async () => {
    if (!selectedRoute) return;
    
    try {
      const { error } = await supabase
        .from('routes')
        .update({ status: 'active' })
        .eq('id', selectedRoute);
      
      if (error) throw error;
      
      setRouteStatus('active');
      fetchRoutes(); // ✅ Refresh to update UI
      Alert.alert('✅ Route Started', 'Bus is now en route!');
    } catch (err) {
      console.error('Failed to start route:', err);
      Alert.alert('Error', 'Failed to start route');
    }
  };

  // ✅ NEW: Assign bus to route
  const handleAssignBus = async () => {
    if (!selectedRoute || !assignedBus) return;

    try {
      const { error } = await supabase
        .from('routes')
        .update({ bus_id: assignedBus })
        .eq('id', selectedRoute);

      if (error) throw error;

      Alert.alert('Success', 'Bus assigned to route');
      fetchRoutes();
    } catch (err) {
      console.error('Failed to assign bus:', err);
      Alert.alert('Error', 'Could not assign bus');
    }
  };

  // ✅ NEW: End route (don't delete data, just change status)
  const handleEndRoute = async () => {
    if (!selectedRoute) return;

    Alert.alert(
      'End Route?',
      'This will mark the route as ended. All student data will be retained for reuse tomorrow.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End Route',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('routes')
                .update({ status: 'ended' })
                .eq('id', selectedRoute);

              if (error) throw error;

              setRouteStatus('ended');
              fetchRoutes();
              Alert.alert('✅ Route Ended', 'Route is now inactive. Data retained for reuse.');
            } catch (err) {
              console.error('Failed to end route:', err);
              Alert.alert('Error', 'Could not end route');
            }
          }
        }
      ]
    );
  };

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-8`}>
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Routes Management</Text>
          <Text style={tw`text-gray-500 text-base`}>Manage routes, stops, and students</Text>
        </View>

        {/* 🏫 School Location Card */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>🏫 School Location</Text>
          
          {schoolLocation.latitude && schoolLocation.longitude ? (
            <View style={tw`bg-blue-50 border-2 border-blue-200 rounded-lg p-4`}>
              <View style={tw`flex-row items-start`}>
                <MaterialIcons name="location-on" size={20} color="#2563eb" />
                <View style={tw`flex-1 ml-2`}>
                  <Text style={tw`font-semibold text-blue-900 text-base`}>
                    {schoolLocation.school_name || 'My School'}
                  </Text>
                  <Text style={tw`text-blue-700 text-sm mt-1`}>
                    {parseFloat(schoolLocation.latitude).toFixed(5)}, {parseFloat(schoolLocation.longitude).toFixed(5)}
                  </Text>
                  {userSchoolId && (
                    <TouchableOpacity
                      style={tw`mt-2 flex-row items-center`}
                      onPress={() => setShowSetSchool(true)}
                    >
                      <MaterialIcons name="edit-location" size={16} color="#2563eb" />
                      <Text style={tw`ml-1 text-blue-600 text-sm font-medium`}>Change Location</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <View style={tw`bg-green-100 rounded-full p-1`}>
                  <MaterialIcons name="check-circle" size={20} color="#059669" />
                </View>
              </View>
            </View>
          ) : !userSchoolId ? (
            <View style={tw`bg-yellow-50 border-2 border-yellow-200 rounded-lg p-4 flex-row items-center`}>
              <MaterialIcons name="info" size={20} color="#d97706" />
              <View style={tw`flex-1 ml-2`}>
                <Text style={tw`text-yellow-900 font-semibold`}>Not assigned to a school</Text>
                <Text style={tw`text-yellow-700 text-sm mt-1`}>Contact your administrator to link your account to a school</Text>
              </View>
            </View>
          ) : (
            <TouchableOpacity
              style={tw`bg-red-50 border-2 border-red-200 rounded-lg p-4 flex-row items-center`}
              onPress={() => setShowSetSchool(true)}
            >
              <MaterialIcons name="warning" size={20} color="#dc2626" />
              <View style={tw`flex-1 ml-2`}>
                <Text style={tw`text-red-900 font-semibold`}>School location not set</Text>
                <Text style={tw`text-red-700 text-sm mt-1`}>Tap to set the starting point for routes</Text>
              </View>
              <MaterialIcons name="chevron-right" size={24} color="#dc2626" />
            </TouchableOpacity>
          )}
        </View>

        {/* Route Management */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity 
            style={tw`${!schoolLocation.latitude || !userSchoolId ? 'bg-gray-400' : 'bg-blue-600'} rounded-lg py-3 flex-row items-center justify-center mb-2`} 
            onPress={() => setShowCreateRoute(true)}
            disabled={!schoolLocation.latitude || !userSchoolId}
          >
            <MaterialCommunityIcons name="plus" size={20} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Create New Route</Text>
          </TouchableOpacity>
          {!schoolLocation.latitude && (
            <Text style={tw`text-gray-500 text-xs text-center mb-2`}>Set school location first</Text>
          )}
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Routes</Text>
          {routes.length === 0 && (
            <Text style={tw`text-gray-400 text-center mb-2`}>No routes yet.</Text>
          )}
          
          {/* Collapsible Route Cards */}
          {routes.map(r => (
            <View key={r.id} style={tw`bg-white rounded-lg mb-2 overflow-hidden`}>
              {/* Header */}
              <TouchableOpacity
                style={tw`flex-row items-center p-3`}
                onPress={() => {
                  setSelectedRoute(selectedRoute === r.id ? null : r.id);
                }}
              >
                <MaterialIcons
                  name={selectedRoute === r.id ? 'expand-less' : 'expand-more'}
                  size={20}
                  color="#6b7280"
                />
                <View style={tw`flex-1 ml-2`}>
                  <Text style={tw`font-semibold text-gray-900`}>{r.name}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    {r.status === 'ended' ? '⏹️ Ended' : r.status === 'active' ? '🟢 Active' : '⏳ Pending'}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => handleDeleteRoute(r.id)}
                  disabled={deletingRouteId === r.id}
                >
                  {deletingRouteId === r.id ? (
                    <ActivityIndicator size="small" color="#ef4444" />
                  ) : (
                    <MaterialIcons name="delete" size={20} color="#ef4444" />
                  )}
                </TouchableOpacity>
              </TouchableOpacity>

              {/* Collapsible Content */}
              {selectedRoute === r.id && (
                <View style={tw`px-3 pb-3 border-t border-gray-100`}>
                  <Text style={tw`text-sm text-gray-600 mb-2`}>{r.description}</Text>
                  {/* Bus Assignment */}
                  {r.bus_id && (
                    <View style={tw`mb-2 p-2 bg-blue-50 rounded border border-blue-200`}>
                      <Text style={tw`text-xs text-blue-700 font-semibold`}>Assigned Bus</Text>
                      <Text style={tw`text-sm text-blue-900`}>
                        {buses.find(b => b.id === r.bus_id)?.number_plate || 'Unknown'}
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          ))}
        </View>

        {/* Stops Management */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Stops</Text>
            <TouchableOpacity 
              style={tw`bg-green-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`} 
              onPress={() => setShowAddStop(true)}
              disabled={routeStatus === 'active'}
            >
              <MaterialCommunityIcons name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Stop</Text>
            </TouchableOpacity>
            {routeStatus === 'active' && (
              <Text style={tw`text-xs text-gray-500 text-center mb-2`}>Cannot edit stops while route is active</Text>
            )}
            {stops.length === 0 ? (
              <Text style={tw`text-gray-400 text-center mb-2`}>No stops added to this route.</Text>
            ) : stops.map(s => (
              <View key={s.id} style={tw`flex-row items-center bg-white rounded-lg p-2 mb-1`}>
                <View style={tw`flex-1`}>
                  <Text>{s.stop_name}</Text>
                  <Text style={tw`text-xs text-gray-500`}>
                    ({s.latitude}, {s.longitude}) • {s.geofence_radius}m
                  </Text>
                </View>
                <TouchableOpacity onPress={() => handleRemoveStop(s.id)} disabled={removingStopId === s.id}>
                  {removingStopId === s.id ? (
                    <ActivityIndicator size="small" color="#ef4444" />
                  ) : (
                    <MaterialIcons name="delete" size={18} color="#ef4444" />
                  )}
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        {/* Students Management */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Assign Teacher</Text>
            <ScrollView horizontal style={tw`mb-2`}>
              {teachers.length === 0 && (
                <Text style={tw`text-gray-400 text-center mb-2`}>No teachers found.</Text>
              )}
              {teachers.map(t => (
                <TouchableOpacity 
                  key={t.tsc_number}
                  style={tw`mr-2 px-3 py-2 rounded-lg ${assignedTeacher === t.tsc_number ? 'bg-blue-600' : 'bg-gray-200'}`} 
                  onPress={() => setAssignedTeacher(t.tsc_number)}
                  disabled={routeStatus === 'active'}
                >
                  <Text style={tw`${assignedTeacher === t.tsc_number ? 'text-white' : 'text-gray-900'} text-sm`}>
                    {t.full_name || t.name}
                  </Text>
                  <Text style={tw`${assignedTeacher === t.tsc_number ? 'text-blue-100' : 'text-gray-500'} text-xs`}>
                    {t.tsc_number}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity 
                style={tw`bg-green-600 px-3 py-2 rounded-lg`} 
                onPress={handleAssignTeacher}
                disabled={routeStatus === 'active' || !assignedTeacher}
              >
                <Text style={tw`text-white`}>Assign</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* ✅ NEW: Assign Bus Section */}
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Assign Bus</Text>
            <ScrollView horizontal style={tw`mb-2`}>
              {buses.length === 0 && (
                <Text style={tw`text-gray-400`}>No buses available.</Text>
              )}
              {buses.map(b => (
                <TouchableOpacity
                  key={b.id}
                  style={tw`mr-2 px-3 py-2 rounded-lg ${assignedBus === b.id ? 'bg-blue-600' : 'bg-gray-200'}`}
                  onPress={() => setAssignedBus(b.id)}
                  disabled={routeStatus === 'active'}
                >
                  <Text style={tw`${assignedBus === b.id ? 'text-white' : 'text-gray-900'} font-medium`}>
                    {b.number_plate}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                style={tw`bg-green-600 px-3 py-2 rounded-lg`}
                onPress={handleAssignBus}
                disabled={routeStatus === 'active' || !assignedBus}
              >
                <Text style={tw`text-white`}>Assign</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* ✅ UPDATED: Start/End Route Controls — Always show if status allows */}
            <View style={tw`flex-row gap-2 mb-4`}>
              {routeStatus === 'pending' && (
                <TouchableOpacity
                  style={tw`flex-1 bg-green-600 rounded-lg py-2 flex-row items-center justify-center`}
                  onPress={handleStartRoute}
                >
                  <MaterialIcons name="play-arrow" size={20} color="white" />
                  <Text style={tw`text-white font-medium ml-2`}>▶️ Start Route</Text>
                </TouchableOpacity>
              )}
              {routeStatus === 'active' && (
                <TouchableOpacity
                  style={tw`flex-1 bg-orange-600 rounded-lg py-2 flex-row items-center justify-center`}
                  onPress={handleEndRoute}
                >
                  <MaterialIcons name="stop-circle" size={20} color="white" />
                  <Text style={tw`text-white font-medium ml-2`}>⏹️ End Route</Text>
                </TouchableOpacity>
              )}
            </View>

            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Students on Route</Text>
            <TouchableOpacity 
              style={tw`bg-blue-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`} 
              onPress={() => setShowAddStudentFullscreen(true)}
              disabled={routeStatus === 'active'}
            >
              <MaterialCommunityIcons name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Student</Text>
            </TouchableOpacity>
            {routeStatus === 'active' && (
              <Text style={tw`text-xs text-gray-500 text-center mb-2`}>Cannot edit students while route is active</Text>
            )}
            {routeStudents.length === 0 ? (
              <Text style={tw`text-gray-400 text-center mb-2`}>No students assigned to this route.</Text>
            ) : routeStudents.map(s => (
              <View key={s.id} style={tw`flex-row items-center bg-white rounded-lg p-2 mb-1`}>
                <Text style={tw`flex-1`}>{s.students?.full_name || s.student_adm_no}</Text>
                <TouchableOpacity onPress={() => handleMarkBoarded(s.id)} disabled={s.boarded} style={tw`${s.boarded ? 'opacity-50' : ''}`}>
                  <Text style={{ color: s.boarded ? '#16a34a' : '#2563eb' }}>{s.boarded ? 'Boarded' : 'Mark Boarded'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleMarkAlighted(s.id)} disabled={!s.boarded || s.alighted} style={tw`${(!s.boarded || s.alighted) ? 'opacity-50' : ''}`}>
                  <Text style={{ color: s.alighted ? '#16a34a' : '#eab308' }}>{s.alighted ? 'Alighted' : 'Mark Alighted'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleRemoveStudent(s.id)} disabled={removingStudentId === s.id}>
                  {removingStudentId === s.id ? (
                    <ActivityIndicator size="small" color="#ef4444" />
                  ) : (
                    <MaterialIcons name="delete" size={18} color="#ef4444" />
                  )}
                </TouchableOpacity>
              </View>
            ))}
            <View style={tw`flex-row mt-2`}>
              <Text style={tw`flex-1 text-green-700`}>Dropped off: {routeStudents.filter(s => s.alighted).length}</Text>
              <Text style={tw`flex-1 text-yellow-700`}>Pending: {routeStudents.filter(s => !s.alighted).length}</Text>
            </View>
          </View>
        )}

        {/* Statistics Section */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Statistics</Text>
            <Text style={tw`text-gray-700`}>Students dropped off: {routeStudents.filter(s => s.alighted).length}</Text>
            <Text style={tw`text-gray-700`}>Pending students: {routeStudents.filter(s => !s.boarded).length}</Text>
            <Text style={tw`text-gray-700`}>Status: {routeStatus}</Text>
          </View>
        )}

        {/* Live Map & Geofencing Section */}
        {selectedRoute && routeStatus === 'active' && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>🗺️ Live Tracking Active</Text>
            <View style={tw`bg-green-50 rounded-lg p-3 border border-green-200`}>
              <Text style={tw`text-green-800 font-medium`}>Route is live</Text>
              <Text style={tw`text-green-700 text-sm mt-1`}>Bus location and geofence alerts are being tracked in real-time.</Text>
            </View>
          </View>
        )}
      </ScrollView>

      {/* Full-Screen Add Student Modal */}
      <Modal
        visible={showAddStudentFullscreen}
        transparent={false}
        animationType="slide"
        onRequestClose={() => setShowAddStudentFullscreen(false)}
      >
        <View style={tw`flex-1 bg-gray-50`}>
          {/* Header */}
          <View style={tw`bg-white p-4 shadow-sm`}>
            <View style={tw`flex-row items-center justify-between mb-3`}>
              <Text style={tw`text-xl font-bold`}>Add Students</Text>
              <TouchableOpacity onPress={() => setShowAddStudentFullscreen(false)}>
                <MaterialIcons name="close" size={28} color="#6b7280" />
              </TouchableOpacity>
            </View>
            
            {/* Search */}
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3`}
              placeholder="Search by name or ADM no..."
              value={studentSearchQuery}
              onChangeText={setStudentSearchQuery}
              autoCapitalize="words"
              placeholderTextColor="#9ca3af"
            />
          </View>

          {/* Student List */}
          <ScrollView style={tw`flex-1 p-4`}>
            {students
              .filter(s =>
                s.adm_no.toLowerCase().includes(studentSearchQuery.toLowerCase()) ||
                (s.full_name || s.name || '').toLowerCase().includes(studentSearchQuery.toLowerCase())
              )
              .map(s => (
                <View key={s.adm_no} style={tw`flex-row items-center bg-white rounded-lg p-3 mb-2`}>
                  <Checkbox
                    value={selectedStudents.includes(s.adm_no)}
                    onValueChange={() => handleToggleStudent(s.adm_no)}
                  />
                  <View style={tw`ml-3 flex-1`}>
                    <Text style={tw`font-medium text-gray-900`}>
                      {s.full_name || s.name || s.adm_no}
                    </Text>
                    <Text style={tw`text-sm text-gray-600`}>ADM: {s.adm_no}</Text>
                  </View>
                </View>
              ))}
            {students.filter(s =>
              s.adm_no.toLowerCase().includes(studentSearchQuery.toLowerCase()) ||
              (s.full_name || s.name || '').toLowerCase().includes(studentSearchQuery.toLowerCase())
            ).length === 0 && (
              <Text style={tw`text-center text-gray-500 mt-4`}>No students found</Text>
            )}
          </ScrollView>

          {/* Footer */}
          <View style={tw`bg-white p-4 border-t border-gray-200`}>
            <TouchableOpacity
              style={tw`${selectedStudents.length === 0 ? 'bg-gray-400' : 'bg-blue-600'} rounded-lg py-3`}
              onPress={() => {
                handleAddSelectedStudents();
                setStudentSearchQuery('');
                setShowAddStudentFullscreen(false);
              }}
              disabled={selectedStudents.length === 0}
            >
              <Text style={tw`text-white text-center font-medium`}>
                Add {selectedStudents.length} Selected
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Set School Location Modal */}
      <Modal visible={showSetSchool && !!userSchoolId} transparent animationType="slide" onRequestClose={closeSchoolModal}>
        <View style={tw`flex-1 bg-black/50`}>
          {schoolMapMode === 'fullscreen' ? (
            /* Fullscreen Mode */
            <View style={tw`flex-1 bg-white`}>
              <View style={tw`absolute top-12 left-4 z-10`}>
                <TouchableOpacity onPress={closeSchoolModal}>
                  <MaterialIcons name="close" size={28} color="#1e40af" />
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={tw`absolute top-12 right-4 z-10 bg-white rounded-full p-2 shadow`}
                onPress={() => setSchoolMapMode('compact')}
              >
                <MaterialIcons name="close-fullscreen" size={20} color="#1e40af" />
              </TouchableOpacity>
              <View style={tw`flex-1 pt-20 pb-20 px-2`}>
                <LocationSelector
                  label=""
                  onCoordinateSelected={(coords) => {
                    if (coords.lat && coords.lng) {
                      setSchoolLocation({
                        ...schoolLocation,
                        latitude: coords.lat.toString(),
                        longitude: coords.lng.toString(),
                      });
                    }
                  }}
                  placeholder="Search for school location..."
                  schoolLocation={getSchoolLocationWithFallback()}
                  style={tw`flex-1`}
                />
              </View>
              <View style={tw`absolute bottom-0 left-0 right-0 p-4 bg-white border-t border-gray-200`}>
                <TouchableOpacity
                  style={tw`bg-blue-600 rounded-lg py-3`}
                  onPress={handleSetSchoolLocation}
                >
                  <Text style={tw`text-white text-center font-medium`}>✅ Set as School Location</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            /* Compact (Bottom Sheet) Mode */
            <View style={tw`justify-end flex-1`}>
              <View style={tw`bg-white rounded-t-xl p-6 h-3/5`}>
                <View style={tw`self-center mb-3 bg-gray-300 rounded-full w-10 h-1.5`} />
                <TouchableOpacity
                  style={tw`absolute top-4 right-4 z-10 bg-white rounded-full p-1.5 shadow`}
                  onPress={() => setSchoolMapMode('fullscreen')}
                >
                  <MaterialIcons name="open-in-full" size={20} color="#1e40af" />
                </TouchableOpacity>
                <ScrollView>
                  <Text style={tw`text-xl font-bold mb-2 text-center`}>Set School Location</Text>
                  <Text style={tw`text-gray-600 mb-3 text-center text-sm`}>
                    🏫 Pick your school on the map below. This will be the starting point for all bus routes.
                  </Text>
                  <LocationSelector
                    label=""
                    onCoordinateSelected={(coords) => {
                      if (coords.lat && coords.lng) {
                        setSchoolLocation({
                          ...schoolLocation,
                          latitude: coords.lat.toString(),
                          longitude: coords.lng.toString(),
                        });
                      }
                    }}
                    placeholder="Search for school location..."
                    schoolLocation={getSchoolLocationWithFallback()}
                  />
                  <View style={tw`flex-row mt-4 gap-2`}>
                    <TouchableOpacity
                      style={tw`flex-1 bg-gray-300 rounded-lg py-3`}
                      onPress={closeSchoolModal}
                    >
                      <Text style={tw`text-center font-medium`}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={tw`flex-1 ${schoolLocation.latitude ? 'bg-blue-600' : 'bg-gray-400'} rounded-lg py-3`}
                      onPress={handleSetSchoolLocation}
                      disabled={!schoolLocation.latitude}
                    >
                      <Text style={tw`text-white text-center font-medium`}>Set Location</Text>
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Create Route Modal */}
      <Modal visible={showCreateRoute} transparent animationType="slide" onRequestClose={closeCreateRouteModal}>
        <View style={tw`flex-1 bg-black/50`}>
          {createRouteMapMode === 'fullscreen' ? (
            /* ✅ Fullscreen Mode — No ScrollView, Map Takes Full Space */
            <View style={tw`flex-1 bg-white`}>
              <View style={tw`absolute top-12 left-4 z-10`}>
                <TouchableOpacity onPress={closeCreateRouteModal}>
                  <MaterialIcons name="close" size={28} color="#1e40af" />
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={tw`absolute top-12 right-4 z-10 bg-white rounded-full p-2 shadow`}
                onPress={() => setCreateRouteMapMode('compact')}
              >
                <MaterialIcons name="close-fullscreen" size={20} color="#1e40af" />
              </TouchableOpacity>

              {/* Main Content Area */}
              <View style={tw`flex-1 pt-20 pb-24 px-4`}>
                <Text style={tw`text-2xl font-bold mb-4 text-gray-900`}>Create New Route</Text>
                <TextInput
                  style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-4`}
                  placeholder="Enter route name"
                  value={routeName}
                  onChangeText={setRouteName}
                  autoCapitalize="words"
                />
                <Text style={tw`text-base font-semibold mb-2 text-gray-900`}>From: School Location</Text>
                {schoolLocation.latitude && schoolLocation.longitude ? (
                  <View style={tw`bg-green-50 rounded-lg p-3 border border-green-200 mb-4`}>
                    <View style={tw`flex-row items-center`}>
                      <MaterialIcons name="check-circle" size={18} color="#059669" />
                      <Text style={tw`text-green-900 font-semibold ml-2`}>{schoolLocation.school_name || 'My School'}</Text>
                    </View>
                    <Text style={tw`text-green-700 text-xs mt-1`}>
                      {schoolLocation.latitude}, {schoolLocation.longitude}
                    </Text>
                  </View>
                ) : null}

                <Text style={tw`text-base font-semibold mb-2 text-gray-900`}>To: End Point of Route</Text>

                {/* ✅ Map Takes Remaining Space */}
                <View style={tw`flex-1 rounded-lg overflow-hidden border border-gray-300 mb-4`}>
                  <LocationSelector
                    label=""
                    onCoordinateSelected={(coords) => {
                      if (coords.lat && coords.lng) {
                        const endLat = parseFloat(coords.lat);
                        const endLng = parseFloat(coords.lng);
                        setRouteEndLocation({
                          lat: endLat.toString(),
                          lng: endLng.toString()
                        });
                        if (schoolLocation.latitude && schoolLocation.longitude) {
                          const startLat = parseFloat(schoolLocation.latitude);
                          const startLng = parseFloat(schoolLocation.longitude);
                          const dist = calculateDistance(startLat, startLng, endLat, endLng);
                          setRouteDistanceKm(dist);
                        }
                      } else if (coords.search) {
                        setPreviewLocation({ ...coords, lat: 0, lng: 0 });
                        setRouteDistanceKm(null);
                      }
                    }}
                    placeholder="Search for end location..."
                    schoolLocation={getSchoolLocationWithFallback()}
                    style={tw`flex-1`}
                  />
                </View>

                {routeDistanceKm !== null && (
                  <View style={tw`p-3 bg-green-50 rounded-lg border border-green-200`}>
                    <View style={tw`flex-row items-center justify-center`}>
                      <MaterialIcons name="straighten" size={18} color="#16a34a" />
                      <Text style={tw`text-green-800 font-medium ml-2`}>
                        {formatDistance(routeDistanceKm)}
                      </Text>
                    </View>
                    <Text style={tw`text-green-700 text-xs text-center mt-1`}>
                      Straight-line distance from school
                    </Text>
                  </View>
                )}
              </View>

              {/* Footer Button */}
              <View style={tw`absolute bottom-0 left-0 right-0 p-4 bg-white border-t border-gray-200 flex-row gap-2`}>
                <TouchableOpacity
                  style={tw`flex-1 bg-gray-300 rounded-lg py-3`}
                  onPress={closeCreateRouteModal}
                >
                  <Text style={tw`text-center font-medium`}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={tw`flex-1 ${creatingRoute ? 'bg-blue-400' : 'bg-blue-600'} rounded-lg py-3`}
                  onPress={handleCreateRoute}
                  disabled={!routeName || !userSchoolId || !routeEndLocation.lat || creatingRoute}
                >
                  {creatingRoute ? (
                    <ActivityIndicator color="white" />
                  ) : (
                    <Text style={tw`text-white text-center font-medium`}>Create Route</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            /* Compact (Bottom Sheet) Mode */
            <View style={tw`justify-end flex-1`}>
              <View style={tw`bg-white rounded-t-xl p-6 max-h-5/6`}>
                <View style={tw`self-center mb-3 bg-gray-300 rounded-full w-10 h-1.5`} />
                <TouchableOpacity
                  style={tw`absolute top-4 right-4 z-10 bg-white rounded-full p-1.5 shadow`}
                  onPress={() => setCreateRouteMapMode('fullscreen')}
                >
                  <MaterialIcons name="open-in-full" size={20} color="#1e40af" />
                </TouchableOpacity>
                <ScrollView>
                  <Text style={tw`text-xl font-bold mb-4 text-center`}>Create New Route</Text>
                  <TextInput
                    style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-4`}
                    placeholder="Enter route name"
                    value={routeName}
                    onChangeText={setRouteName}
                    autoCapitalize="words"
                  />
                  <View style={tw`mb-4`}>
                    <Text style={tw`text-base font-semibold mb-2 text-gray-900`}>From: School Location</Text>
                    {schoolLocation.latitude && schoolLocation.longitude ? (
                      <View style={tw`bg-green-50 rounded-lg p-3 border border-green-200`}>
                        <View style={tw`flex-row items-center`}>
                          <MaterialIcons name="check-circle" size={18} color="#059669" />
                          <Text style={tw`text-green-900 font-semibold ml-2`}>{schoolLocation.school_name || 'My School'}</Text>
                        </View>
                        <Text style={tw`text-green-700 text-xs mt-1`}>
                          {schoolLocation.latitude}, {schoolLocation.longitude}
                        </Text>
                      </View>
                    ) : (
                      <View style={tw`bg-red-50 rounded-lg p-3 border border-red-200`}>
                        <Text style={tw`text-red-800`}>⚠️ School location not set!</Text>
                      </View>
                    )}
                  </View>
                  <View style={tw`mb-4`}>
                    <Text style={tw`text-base font-semibold mb-2 text-gray-900`}>To: End Point of Route</Text>
                    <LocationSelector
                      label=""
                      onCoordinateSelected={(coords) => {
                        if (coords.lat && coords.lng) {
                          const endLat = parseFloat(coords.lat);
                          const endLng = parseFloat(coords.lng);
                          setRouteEndLocation({
                            lat: endLat.toString(),
                            lng: endLng.toString()
                          });
                          if (schoolLocation.latitude && schoolLocation.longitude) {
                            const startLat = parseFloat(schoolLocation.latitude);
                            const startLng = parseFloat(schoolLocation.longitude);
                            const dist = calculateDistance(startLat, startLng, endLat, endLng);
                            setRouteDistanceKm(dist);
                          }
                        } else if (coords.search) {
                          setPreviewLocation({ ...coords, lat: 0, lng: 0 });
                          setRouteDistanceKm(null);
                        }
                      }}
                      placeholder="Search for end location..."
                      schoolLocation={getSchoolLocationWithFallback()}
                    />
                  </View>
                  {routeDistanceKm !== null && (
                    <View style={tw`mb-4 p-3 bg-green-50 rounded-lg border border-green-200`}>
                      <View style={tw`flex-row items-center justify-center`}>
                        <MaterialIcons name="straighten" size={18} color="#16a34a" />
                        <Text style={tw`text-green-800 font-medium ml-2`}>
                          {formatDistance(routeDistanceKm)}
                        </Text>
                      </View>
                      <Text style={tw`text-green-700 text-xs text-center mt-1`}>
                        Straight-line distance from school
                      </Text>
                    </View>
                  )}
                  <View style={tw`flex-row mt-6 gap-2`}>
                    <TouchableOpacity
                      style={tw`flex-1 bg-gray-300 rounded-lg py-3`}
                      onPress={closeCreateRouteModal}
                    >
                      <Text style={tw`text-center font-medium`}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={tw`flex-1 ${creatingRoute ? 'bg-blue-400' : 'bg-blue-600'} rounded-lg py-3`}
                      onPress={handleCreateRoute}
                      disabled={!routeName || !userSchoolId || !routeEndLocation.lat || creatingRoute}
                    >
                      {creatingRoute ? (
                        <ActivityIndicator color="white" />
                      ) : (
                        <Text style={tw`text-white text-center font-medium`}>Create Route</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Add Stop Modal */}
      <Modal visible={showAddStop} transparent animationType="slide" onRequestClose={closeAddStopModal}>
        <View style={tw`flex-1 bg-black/50`}>
          {addStopMapMode === 'fullscreen' ? (
            /* Fullscreen Mode */
            <View style={tw`flex-1 bg-white`}>
              <View style={tw`absolute top-12 left-4 z-10`}>
                <TouchableOpacity onPress={closeAddStopModal}>
                  <MaterialIcons name="close" size={28} color="#1e40af" />
                </TouchableOpacity>
              </View>
              <TouchableOpacity
                style={tw`absolute top-12 right-4 z-10 bg-white rounded-full p-2 shadow`}
                onPress={() => setAddStopMapMode('compact')}
              >
                <MaterialIcons name="close-fullscreen" size={20} color="#1e40af" />
              </TouchableOpacity>
              <ScrollView style={tw`flex-1 pt-20 pb-20`}>
                <View style={tw`px-4`}>
                  <Text style={tw`text-2xl font-bold mb-4 text-gray-900`}>Add Stop</Text>
                  <TextInput
                    style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
                    placeholder="Stop Name"
                    value={stopName}
                    onChangeText={setStopName}
                  />
                  <View style={tw`h-80 rounded-lg overflow-hidden border border-gray-300 mb-3`}>
                    <LocationSelector
                      label=""
                      onCoordinateSelected={(coords) => {
                        setLatitude(coords.lat.toString());
                        setLongitude(coords.lng.toString());
                      }}
                      placeholder="Search for stop location..."
                      schoolLocation={getSchoolLocationWithFallback()}
                    />
                  </View>
                  <View>
                    <Text style={tw`text-gray-700 mb-1`}>Geofence Radius (meters)</Text>
                    <TextInput
                      style={tw`border border-gray-300 rounded-lg px-4 py-2 mb-2`}
                      value={geofenceRadius}
                      onChangeText={setGeofenceRadius}
                      keyboardType="numeric"
                    />
                    <Text style={tw`text-xs text-gray-500`}>
                      Students must be within {geofenceRadius}m of this stop to board.
                    </Text>
                  </View>
                </View>
              </ScrollView>
              <View style={tw`absolute bottom-0 left-0 right-0 p-4 bg-white border-t border-gray-200 flex-row gap-2`}>
                <TouchableOpacity
                  style={tw`flex-1 bg-gray-300 rounded-lg py-3`}
                  onPress={closeAddStopModal}
                >
                  <Text style={tw`text-center font-medium`}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={tw`flex-1 bg-blue-600 rounded-lg py-3`}
                  onPress={handleAddStop}
                >
                  <Text style={tw`text-white text-center font-medium`}>Add</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            /* Compact Mode */
            <View style={tw`justify-end flex-1`}>
              <View style={tw`bg-white rounded-t-xl p-6 max-h-5/6`}>
                <View style={tw`self-center mb-3 bg-gray-300 rounded-full w-10 h-1.5`} />
                <TouchableOpacity
                  style={tw`absolute top-4 right-4 z-10 bg-white rounded-full p-1.5 shadow`}
                  onPress={() => setAddStopMapMode('fullscreen')}
                >
                  <MaterialIcons name="open-in-full" size={20} color="#1e40af" />
                </TouchableOpacity>
                <ScrollView>
                  <Text style={tw`text-xl font-bold mb-4`}>Add Stop</Text>
                  <TextInput
                    style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
                    placeholder="Stop Name"
                    value={stopName}
                    onChangeText={setStopName}
                  />
                  <LocationSelector
                    label=""
                    onCoordinateSelected={(coords) => {
                      setLatitude(coords.lat.toString());
                      setLongitude(coords.lng.toString());
                    }}
                    placeholder="Search for stop location..."
                    schoolLocation={getSchoolLocationWithFallback()}
                  />
                  <View style={tw`mt-3`}>
                    <Text style={tw`text-gray-700 mb-1`}>Geofence Radius (meters)</Text>
                    <TextInput
                      style={tw`border border-gray-300 rounded-lg px-4 py-2`}
                      value={geofenceRadius}
                      onChangeText={setGeofenceRadius}
                      keyboardType="numeric"
                    />
                    <Text style={tw`text-xs text-gray-500 mt-1`}>
                      Students must be within {geofenceRadius}m of this stop to board.
                    </Text>
                  </View>
                  <View style={tw`flex-row mt-4 gap-2`}>
                    <TouchableOpacity
                      style={tw`flex-1 bg-gray-300 rounded-lg py-3`}
                      onPress={closeAddStopModal}
                    >
                      <Text style={tw`text-center font-medium`}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={tw`flex-1 bg-blue-600 rounded-lg py-3`}
                      onPress={handleAddStop}
                    >
                      <Text style={tw`text-white text-center font-medium`}>Add</Text>
                    </TouchableOpacity>
                  </View>
                  {addingStop && <ActivityIndicator style={tw`mt-2`} />}
                </ScrollView>
              </View>
            </View>
          )}
        </View>
      </Modal>

      {/* Preview Map Modal */}
      <Modal visible={showPreviewMap} transparent animationType="slide" onRequestClose={() => setShowPreviewMap(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-0 h-2/3`}>
            <Text style={tw`text-xl font-bold m-4`}>Location Preview</Text>
            {previewLocation ? (
              <WebView
                source={{
                  uri: previewLocation.search
                    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(previewLocation.search)}`
                    : `https://www.google.com/maps?q=${previewLocation.lat},${previewLocation.lng}`
                }}
                style={{ flex: 1, borderRadius: 12 }}
                onLoadStart={() => { setWebViewLoading(true); setWebViewError(false); }}
                onLoadEnd={() => setWebViewLoading(false)}
                onError={() => { setWebViewLoading(false); setWebViewError(true); }}
              />
            ) : (
              <View style={tw`flex-1 items-center justify-center`}>
                <Text style={tw`text-red-600`}>No location selected.</Text>
              </View>
            )}
            {webViewLoading && (
              <View style={tw`absolute inset-0 items-center justify-center`}>
                <ActivityIndicator size="large" color="#2563eb" />
              </View>
            )}
            {webViewError && (
              <View style={tw`absolute inset-0 items-center justify-center`}>
                <Text style={tw`text-red-600`}>Failed to load map.</Text>
              </View>
            )}
            <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-3 m-4`} onPress={() => setShowPreviewMap(false)}>
              <Text style={tw`text-white text-center font-medium`}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {loading && <ActivityIndicator style={tw`absolute top-1/2 left-1/2`} />}
    </View>
  );
};

export default RouteManagementTab;