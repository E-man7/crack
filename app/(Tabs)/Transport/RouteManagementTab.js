import React, { useEffect, useState, useRef } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Checkbox from 'expo-checkbox';
import { MaterialIcons, MaterialCommunityIcons } from '@expo/vector-icons';
import supabase from '../../supabase';
import MapPicker from '../../MapPicker';
import MapMarker from '../../MapMarker'; // <-- Unified marker import
import { WebView } from 'react-native-webview';
import tw from 'twrnc';

// LocationPicker moved outside RouteManagementTab
const LocationPicker = ({
  onLocationSelect,
  initialLat = '',
  initialLng = '',
  label = "Select Location"
}) => {
  const [lat, setLat] = useState(initialLat);
  const [lng, setLng] = useState(initialLng);
  const [mode, setMode] = useState('map');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    setLat(initialLat);
    setLng(initialLng);
  }, [initialLat, initialLng]);

  const handleMapSelect = (coords) => {
    const [lng, lat] = coords;
    setLat(lat.toString());
    setLng(lng.toString());
    onLocationSelect({ lat, lng });
  };

  const handleGoogleSelect = () => {
    if (!searchQuery.trim()) return;
    setPreviewLocation({
      lat: 0,
      lng: 0,
      search: searchQuery
    });
    setShowPreviewMap(true);
  };

  return (
    <View style={tw`mb-4`}>
      <Text style={tw`text-gray-700 mb-2`}>{label}</Text>
      <View style={tw`flex-row mb-2`}>
        <TouchableOpacity
          style={tw`flex-1 py-2 rounded-lg mr-1 ${mode === 'map' ? 'bg-blue-600' : 'bg-gray-200'}`}
          onPress={() => setMode('map')}
        >
          <Text style={tw`${mode === 'map' ? 'text-white' : 'text-gray-900'} text-center`}>Pick on Map</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={tw`flex-1 py-2 rounded-lg ml-1 ${mode === 'google' ? 'bg-blue-600' : 'bg-gray-200'}`}
          onPress={() => setMode('google')}
        >
          <Text style={tw`${mode === 'google' ? 'text-white' : 'text-gray-900'} text-center`}>Search Address</Text>
        </TouchableOpacity>
      </View>
      {mode === 'map' ? (
        <View>
          <MapPicker
            onCoordinateSelected={handleMapSelect}
            initialRegion={
              lat && lng
                ? { latitude: parseFloat(lat), longitude: parseFloat(lng), latitudeDelta: 0.01, longitudeDelta: 0.01 }
                : undefined
            }
          >
            {(lat && lng) && (
              <MapMarker coordinate={{ latitude: parseFloat(lat), longitude: parseFloat(lng) }} />
            )}
          </MapPicker>
        </View>
      ) : (
        <View>
          <TextInput
            style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-2`}
            placeholder="Enter address, school, or landmark"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          <TouchableOpacity
            style={tw`bg-green-600 rounded-lg py-2 mb-2`}
            onPress={handleGoogleSelect}
          >
            <Text style={tw`text-white text-center`}>Search on Google Maps</Text>
          </TouchableOpacity>
        </View>
      )}
      {(lat || lng) && (
        <View style={tw`mt-2 p-2 bg-blue-50 rounded`}>
          <Text style={tw`text-blue-800`}>Selected: {lat}, {lng}</Text>
          <TouchableOpacity
            style={tw`mt-1 bg-green-100 p-1 rounded`}
            onPress={() => setShowPreviewMap(true)}
          >
            <Text style={tw`text-green-800 text-center`}>Preview on Map</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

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
  const [terminalLocation, setTerminalLocation] = useState({ lat: '', lng: '' });
  const [schoolLocation, setSchoolLocation] = useState({ latitude: '', longitude: '' });
  const [geofenceRadius, setGeofenceRadius] = useState('100'); // meters
  const [locationPickerMode, setLocationPickerMode] = useState('map'); // 'map' or 'google'
  const [googleMapsSearch, setGoogleMapsSearch] = useState('');
  const [showSetSchool, setShowSetSchool] = useState(false);
  const [previewLocation, setPreviewLocation] = useState(null);
  const [showPreviewMap, setShowPreviewMap] = useState(false);
  const [selectedStudents, setSelectedStudents] = useState([]);
  const [showSchoolMapModal, setShowSchoolMapModal] = useState(false);
  const [addingStop, setAddingStop] = useState(false);
  const [removingStopId, setRemovingStopId] = useState(null);
  const [removingStudentId, setRemovingStudentId] = useState(null);
  const [webViewLoading, setWebViewLoading] = useState(false);
  const [webViewError, setWebViewError] = useState(false);
  const [loading, setLoading] = useState(true);
  const currentRouteIdRef = useRef(null);
  const [teachers, setTeachers] = useState([]);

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

  const fetchSchoolLocation = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('schools')
        .select('id, school_name, latitude, longitude')
        .limit(1); // <-- use limit(1) instead of single()
      if (error) throw error;
      if (data && data[0]) {
        setSchoolLocation({
          id: data[0].id,
          latitude: data[0].latitude != null ? data[0].latitude.toString() : '',
          longitude: data[0].longitude != null ? data[0].longitude.toString() : '',
          school_name: data[0].school_name || '',
        });
      } else {
        // No school row found, set default empty values
        setSchoolLocation({ id: '', latitude: '', longitude: '', school_name: '' });
      }
    } catch (err) {
      console.error('Failed to fetch school location:', err);
      Alert.alert('Error', 'Could not load school location.');
    } finally {
      setLoading(false);
    }
  };

  const fetchStops = async (routeId) => {
    currentRouteIdRef.current = routeId;
    try {
      const { data, error } = await supabase.from('stops').select('*').eq('route_id', routeId).order('order_number');
      if (error) throw error;
      // Only update if routeId matches currentRouteIdRef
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
      const { data, error } = await supabase.from('students').select('*');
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

  const fetchRouteAssignments = async (routeId) => {
    currentRouteIdRef.current = routeId;
    try {
      if (!routeId) return;
      const { data, error } = await supabase
        .from('route_assignments')
        .select('*,teachers(*),busses(*)')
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
    // type: 'lat' or 'lng'
    const num = parseFloat(str);
    if (isNaN(num) || str.trim() === '' || !/^\s*-?\d+(\.\d+)?\s*$/.test(str)) return false;
    if (type === 'lat') return num >= -90 && num <= 90;
    if (type === 'lng') return num >= -180 && num <= 180;
    return false;
  };

  useEffect(() => {
    fetchRoutes();
    fetchStudents();
    fetchTeachers();
    fetchSchoolLocation();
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

  const handleCreateRoute = async () => {
    if (!routeName || !terminalLocation.lat || !schoolLocation.latitude) {
      Alert.alert('Error', 'Route name, school, and terminal stop are required');
      return;
    }

    if (
      !isValidCoord(schoolLocation.latitude, 'lat') ||
      !isValidCoord(schoolLocation.longitude, 'lng') ||
      !isValidCoord(terminalLocation.lat, 'lat') ||
      !isValidCoord(terminalLocation.lng, 'lng')
    ) {
      Alert.alert('Error', 'Invalid coordinates provided');
      return;
    }

    const schoolLat = parseFloat(schoolLocation.latitude);
    const schoolLng = parseFloat(schoolLocation.longitude);
    const terminalLat = parseFloat(terminalLocation.lat);
    const terminalLng = parseFloat(terminalLocation.lng);

    setCreatingRoute(true);
    try {
      const { data: routeData, error: routeError } = await supabase
        .from('routes')
        .insert([{ name: routeName, description: routeDesc }])
        .select();

      if (routeError) {
        Alert.alert('Error', routeError.message);
        return;
      }

      const routeId = routeData[0].id;

      const { error: schoolStopError } = await supabase.from('stops').insert([{
        route_id: routeId,
        stop_name: 'School',
        latitude: schoolLat,
        longitude: schoolLng,
        order_number: 1,
        is_school: true,
      }]);

      const { error: terminalStopError } = await supabase.from('stops').insert([{
        route_id: routeId,
        stop_name: 'Terminal Stop',
        latitude: terminalLat,
        longitude: terminalLng,
        order_number: 2,
        is_school: false,
        geofence_radius: 100 // Default for terminal
      }]);

      if (schoolStopError || terminalStopError) {
        // Clean up: delete the route
        await supabase.from('routes').delete().eq('id', routeId);
        Alert.alert('Error', 'Failed to add stops');
        return;
      }

      setShowCreateRoute(false);
      setRouteName('');
      setRouteDesc('');
      setTerminalLocation({ lat: '', lng: '' });
      fetchRoutes();
      Alert.alert('Success', 'Route created with school and terminal stop');
    } catch (err) {
      console.error('Failed to create route:', err);
      Alert.alert('Error', 'Could not create route.');
    } finally {
      setCreatingRoute(false);
    }
  };

  const handleAddStop = async () => {
    if (!stopName || !latitude || !longitude || !selectedRoute) {
      Alert.alert('Error', 'All fields are required');
      return;
    }

    if (
      !isValidCoord(latitude, 'lat') ||
      !isValidCoord(longitude, 'lng')
    ) {
      Alert.alert('Error', 'Invalid coordinates');
      return;
    }

    const parsed = parseInt(geofenceRadius, 10);
    const radius = isNaN(parsed) || parsed < 10 || parsed > 500 ? 100 : parsed;

    setAddingStop(true);
    try {
      // Get max order_number from DB
      const { data: maxOrderData, error: maxOrderError } = await supabase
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
        setShowAddStop(false);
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
    // Assign teacher to route using route_assignments
    const { error } = await supabase.from('route_assignments').upsert([{
      route_id: selectedRoute,
      bus_id: null, // or set if assigning bus at same time
      staff_id: assignedTeacher,
      status: 'active'
    }], { onConflict: ['route_id', 'staff_id'] });
    if (error) Alert.alert('Error', error.message);
    else {
      Alert.alert('Success', 'Teacher assigned to route');
      fetchRouteAssignments();
    }
  };

  const handleAssignBus = async (busId) => {
    if (!selectedRoute || !busId) return;
    // Assign bus to route using route_assignments
    const { error } = await supabase.from('route_assignments').upsert([{
      route_id: selectedRoute,
      bus_id: busId,
      staff_id: assignedTeacher || null,
      status: 'active'
    }], { onConflict: ['route_id', 'bus_id'] });
    if (error) Alert.alert('Error', error.message);
    else {
      Alert.alert('Success', 'Bus assigned to route');
      fetchRouteAssignments();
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
              await completeRouteAction();
            }
          }
        ]
      );
    } else {
      await completeRouteAction();
    }
  };

  const completeRouteAction = async () => {
    const { error } = await supabase.from('routes').update({ status: 'completed' }).eq('id', selectedRoute);
    if (error) Alert.alert('Error', error.message);
    else {
      Alert.alert('Success', 'Route marked as completed');
      fetchRoutes();
      setSelectedRoute(null);
      setRouteStudents([]);
      setStops([]);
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

  // LocationPicker component
  const LocationPicker = ({
    onLocationSelect,
    initialLat = '',
    initialLng = '',
    label = "Select Location"
  }) => {
    const [lat, setLat] = useState(initialLat);
    const [lng, setLng] = useState(initialLng);
    const [mode, setMode] = useState('map');
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
      setLat(initialLat);
      setLng(initialLng);
    }, [initialLat, initialLng]);

    const handleMapSelect = (coords) => {
      const [lng, lat] = coords;
      setLat(lat.toString());
      setLng(lng.toString());
      onLocationSelect({ lat, lng });
    };

    const handleGoogleSelect = () => {
      if (!searchQuery.trim()) return;
      setPreviewLocation({
        lat: 0,
        lng: 0,
        search: searchQuery
      });
      setShowPreviewMap(true);
    };

    return (
      <View style={tw`mb-4`}>
        <Text style={tw`text-gray-700 mb-2`}>{label}</Text>
        <View style={tw`flex-row mb-2`}>
          <TouchableOpacity
            style={tw`flex-1 py-2 rounded-lg mr-1 ${mode === 'map' ? 'bg-blue-600' : 'bg-gray-200'}`}
            onPress={() => setMode('map')}
          >
            <Text style={tw`${mode === 'map' ? 'text-white' : 'text-gray-900'} text-center`}>Pick on Map</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={tw`flex-1 py-2 rounded-lg ml-1 ${mode === 'google' ? 'bg-blue-600' : 'bg-gray-200'}`}
            onPress={() => setMode('google')}
          >
            <Text style={tw`${mode === 'google' ? 'text-white' : 'text-gray-900'} text-center`}>Search Address</Text>
          </TouchableOpacity>
        </View>
        {mode === 'map' ? (
          <View>
            <MapPicker
              onCoordinateSelected={handleMapSelect}
              initialRegion={
                lat && lng
                  ? { latitude: parseFloat(lat), longitude: parseFloat(lng), latitudeDelta: 0.01, longitudeDelta: 0.01 }
                  : undefined
              }
            >
              {(lat && lng) && (
                <MapMarker coordinate={{ latitude: parseFloat(lat), longitude: parseFloat(lng) }} />
              )}
            </MapPicker>
          </View>
        ) : (
          <View>
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-2`}
              placeholder="Enter address, school, or landmark"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            <TouchableOpacity
              style={tw`bg-green-600 rounded-lg py-2 mb-2`}
              onPress={handleGoogleSelect}
            >
              <Text style={tw`text-white text-center`}>Search on Google Maps</Text>
            </TouchableOpacity>
          </View>
        )}
        {(lat || lng) && (
          <View style={tw`mt-2 p-2 bg-blue-50 rounded`}>
            <Text style={tw`text-blue-800`}>Selected: {lat}, {lng}</Text>
            <TouchableOpacity
              style={tw`mt-1 bg-green-100 p-1 rounded`}
              onPress={() => setShowPreviewMap(true)}
            >
              <Text style={tw`text-green-800 text-center`}>Preview on Map</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  const handleSetSchoolLocation = async () => {
    if (
      !schoolLocation.latitude ||
      !schoolLocation.longitude ||
      !schoolLocation.id ||
      !isValidCoord(schoolLocation.latitude, 'lat') ||
      !isValidCoord(schoolLocation.longitude, 'lng')
    ) {
      Alert.alert('Error', 'Please select a valid location.');
      return;
    }
    try {
      const { error } = await supabase
        .from('schools')
        .update({
          latitude: parseFloat(schoolLocation.latitude),
          longitude: parseFloat(schoolLocation.longitude),
          school_name: schoolLocation.school_name || 'My School'
        })
        .eq('id', schoolLocation.id); // <-- use correct school id

      if (error) {
        Alert.alert('Error', error.message);
      } else {
        Alert.alert('Success', 'School location updated.');
        setShowSetSchool(false);
        fetchSchoolLocation();
      }
    } catch (err) {
      console.error('Failed to set school location:', err);
      Alert.alert('Error', 'Could not set school location.');
    }
  };

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-8`}>
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Routes Management</Text>
          <Text style={tw`text-gray-500 text-base`}>Manage routes, stops, and students</Text>
        </View>
        {/* School Location Section */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>School Location</Text>
          <TouchableOpacity
            style={tw`bg-blue-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`}
            onPress={() => {
              setShowSetSchool(true);
              // Remove setShowSchoolMapModal(true) here
            }}
          >
            <MaterialIcons name="map-marker" size={18} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Set School Location</Text>
          </TouchableOpacity>
        </View>
        {/* Route Management */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-3 flex-row items-center justify-center mb-2`} onPress={() => setShowCreateRoute(true)}>
            <MaterialCommunityIcons name="plus" size={20} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Create New Route</Text>
          </TouchableOpacity>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Routes</Text>
          {routes.length === 0 && (
            <Text style={tw`text-gray-400 text-center mb-2`}>No routes yet.</Text>
          )}
          {routes.map(r => (
            <TouchableOpacity key={r.id} style={tw`bg-white rounded-lg p-3 mb-2`} onPress={() => {
              setSelectedRoute(r.id);
              fetchStops(r.id);
              fetchRouteStudents(r.id);
            }}>
              <Text style={tw`font-semibold text-gray-900`}>{r.name}</Text>
              <Text style={tw`text-xs text-gray-500`}>{r.description}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {/* Stops Management */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Stops</Text>
            <TouchableOpacity style={tw`bg-green-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`} onPress={() => setShowAddStop(true)}>
              <MaterialCommunityIcons name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Stop</Text>
            </TouchableOpacity>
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
                <TouchableOpacity key={t.id} style={tw`mr-2 px-3 py-2 rounded-lg ${assignedTeacher === t.id ? 'bg-blue-600' : 'bg-gray-200'}`} onPress={() => setAssignedTeacher(t.id)}>
                  <Text style={tw`${assignedTeacher === t.id ? 'text-white' : 'text-gray-900'}`}>{t.full_name || t.name}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity style={tw`bg-green-600 px-3 py-2 rounded-lg`} onPress={handleAssignTeacher}>
                <Text style={tw`text-white`}>Assign</Text>
              </TouchableOpacity>
            </ScrollView>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Students on Route</Text>
            <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`} onPress={() => setShowAddStudent(true)}>
              <MaterialCommunityIcons name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Student</Text>
            </TouchableOpacity>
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
            <TouchableOpacity style={tw`bg-green-700 rounded-lg py-2 mt-2`} onPress={handleCompleteRoute} disabled={routeStudents.some(s => !s.alighted)}>
              <Text style={tw`text-white text-center font-medium`}>Mark Route as Completed</Text>
            </TouchableOpacity>
          </View>
        )}
        {/* Statistics Section */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Statistics</Text>
            {/* Example: Students dropped off, pending, etc. */}
            <Text style={tw`text-gray-700`}>Students dropped off: {routeStudents.filter(s => s.alighted).length}</Text>
            <Text style={tw`text-gray-700`}>Pending students: {routeStudents.filter(s => !s.boarded).length}</Text>
          </View>
        )}
        {/* Live Map & Geofencing Section */}
        {selectedRoute && (
          <View style={tw`px-5 mb-4`}>
            <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Live Map & Geofencing</Text>
            <View style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`text-gray-700`}>Live bus location and geofencing alerts will appear here.</Text>
              <Text style={tw`text-xs text-gray-400`}>Feature coming soon.</Text>
            </View>
          </View>
        )}
        {/* Live Map Placeholder when adding a route */}
        {showCreateRoute && (
          <View style={tw`mb-4`}>
            <Text style={tw`text-base font-semibold mb-2 text-gray-900`}>Select Start/End Point on Map</Text>
            <View style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`text-gray-700`}>Live map integration for picking route start/end coming soon.</Text>
            </View>
            <View style={tw`flex-row mb-2`}>
              <TouchableOpacity
                style={tw`flex-1 bg-green-600 rounded-lg py-2 mr-2 flex-row items-center justify-center`}
                onPress={() => {/* set school as start point logic */}}
              >
                <MaterialIcons name="school" size={18} color="white" />
                <Text style={tw`text-white font-medium ml-2`}>Set School as Start</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-1 bg-yellow-600 rounded-lg py-2 flex-row items-center justify-center`}
                onPress={() => {/* set school as end point logic */}}
              >
                <MaterialIcons name="school" size={18} color="white" />
                <Text style={tw`text-white font-medium ml-2`}>Set School as End</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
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
            {/* School is auto-included — show it */}
            {schoolLocation.latitude && (
              <View style={tw`mb-3 p-2 bg-blue-50 rounded`}>
                <Text style={tw`text-blue-800 font-medium`}>School (Fixed)</Text>
                <Text style={tw`text-xs text-gray-600`}>
                  {schoolLocation.latitude}, {schoolLocation.longitude}
                </Text>
              </View>
            )}
            {/* Select Terminal Stop */}
            <LocationPicker
              label="Select Terminal Stop"
              onLocationSelect={(coords) => {
                setTerminalLocation({
                  lat: coords.lat.toString(),
                  lng: coords.lng.toString()
                });
                setPreviewLocation(coords);
              }}
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowCreateRoute(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-1 ${creatingRoute ? 'bg-blue-400' : 'bg-blue-600'} rounded-lg py-3`}
                onPress={handleCreateRoute}
                disabled={!routeName || !terminalLocation.lat || creatingRoute}
              >
                {creatingRoute ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <Text style={tw`text-white text-center font-medium`}>Create Route</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Add Stop Modal */}
      <Modal visible={showAddStop} transparent animationType="slide" onRequestClose={() => setShowAddStop(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Add Stop</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Stop Name"
              value={stopName}
              onChangeText={setStopName}
            />
            {/* MAP REPLACES LAT/LNG INPUTS */}
            <LocationPicker
              label="Select Stop Location"
              onLocationSelect={(coords) => {
                setLatitude(coords.lat.toString());
                setLongitude(coords.lng.toString());
                setPreviewLocation(coords);
              }}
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
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAddStop(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleAddStop}>
                <Text style={tw`text-white text-center font-medium`}>Add</Text>
              </TouchableOpacity>
            </View>
            {addingStop && <ActivityIndicator style={tw`mt-2`} />}
          </View>
        </View>
      </Modal>
      {/* Add Student Modal with checkboxes */}
      <Modal visible={showAddStudent} transparent animationType="slide" onRequestClose={() => setShowAddStudent(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Add Students to Route</Text>
            <ScrollView style={tw`max-h-48 mb-2`}>
              {students.map(s => (
                <View key={s.adm_no} style={tw`flex-row items-center mb-2`}>
                  <Checkbox
                    value={selectedStudents.includes(s.adm_no)}
                    onValueChange={() => handleToggleStudent(s.adm_no)}
                    accessibilityLabel={`Select student ${s.full_name || s.name || s.adm_no}`}
                  />
                  <Text style={tw`ml-2`}>{s.full_name || s.name || s.adm_no}</Text>
                </View>
              ))}
            </ScrollView>
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAddStudent(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleAddSelectedStudents}>
                <Text style={tw`text-white text-center font-medium`}>Add Selected</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {/* Set School Location Modal */}
      <Modal visible={showSetSchool} transparent animationType="slide" onRequestClose={() => setShowSetSchool(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Set School Location</Text>
            {/* MAP REPLACES LAT/LNG INPUTS */}
            <LocationPicker
              label="Select School Location"
              onLocationSelect={(coords) => {
                setSchoolLocation({
                  latitude: coords.lat.toString(),
                  longitude: coords.lng.toString(),
                  school_name: schoolLocation.school_name || 'My School',
                });
                setPreviewLocation(coords);
                setShowPreviewMap(true);
              }}
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowSetSchool(false)}>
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
          </View>
        </View>
      </Modal>
      {/* School Location Google Maps Modal */}
      <Modal visible={showSchoolMapModal} transparent animationType="slide" onRequestClose={() => setShowSchoolMapModal(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-0 h-2/3`}>
            <Text style={tw`text-xl font-bold m-4`}>School Location on Google Maps</Text>
            {(schoolLocation.latitude && schoolLocation.longitude) ? (
              <WebView
                source={{
                  uri: `https://www.google.com/maps/search/?api=1&query=${schoolLocation.latitude},${schoolLocation.longitude}`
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
            <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-3 m-4`} onPress={() => setShowSchoolMapModal(false)}>
              <Text style={tw`text-white text-center font-medium`}>Close</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      {/* Generic Google Maps Preview Modal */}
      <Modal visible={showPreviewMap} transparent animationType="slide" onRequestClose={() => setShowPreviewMap(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-0 h-2/3`}>
            <Text style={tw`text-xl font-bold m-4`}>Location Preview on Google Maps</Text>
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