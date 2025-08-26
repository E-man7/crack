import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import CheckBox from '@react-native-community/checkbox';
import supabase from '../../supabase';
// Add this to access env variables if needed elsewhere
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
import tw from 'twrnc';

const TransportRoutes = () => {
  const [routes, setRoutes] = useState([]);
  const [buses, setBuses] = useState([]);
  const [showCreateRoute, setShowCreateRoute] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [routeDesc, setRouteDesc] = useState('');
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [stops, setStops] = useState([]);
  const [showAddStop, setShowAddStop] = useState(false);
  const [stopName, setStopName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [students, setStudents] = useState([]);
  const [routeStudents, setRouteStudents] = useState([]);
  const [showAddStudent, setShowAddStudent] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [teachers, setTeachers] = useState([]);
  const [assignedTeacher, setAssignedTeacher] = useState(null);
  const [routeAssignments, setRouteAssignments] = useState([]);
  const [showAddBus, setShowAddBus] = useState(false);
  const [busForm, setBusForm] = useState({
    number_plate: '',
    driver_name: '',
    driver_phone: '',
    capacity: '40',
    status: 'active',
  });
  const [showSetSchool, setShowSetSchool] = useState(false);
  const [schoolLocation, setSchoolLocation] = useState({ latitude: '', longitude: '' });
  const [selectedStudents, setSelectedStudents] = useState([]);

  const fetchBuses = async () => {
    const { data } = await supabase.from('busses').select('*');
    setBuses(data || []);
  };

  useEffect(() => {
    fetchRoutes();
    fetchBuses();
    fetchStudents();
    fetchTeachers();
    fetchRouteAssignments();
  }, []);

  const fetchRoutes = async () => {
    setLoading(true);
    const { data } = await supabase.from('routes').select('*');
    setRoutes(data || []);
    setLoading(false);
  };

  const fetchRouteAssignments = async () => {
    if (!selectedRoute) return;
    const { data } = await supabase
      .from('route_assignments')
      .select('*,teachers(*),busses(*)')
      .eq('route_id', selectedRoute);
    setRouteAssignments(data || []);
  };

  const fetchStops = async (routeId) => {
    const { data } = await supabase.from('stops').select('*').eq('route_id', routeId).order('order_number');
    setStops(data || []);
  };

  const fetchStudents = async () => {
    const { data } = await supabase.from('students').select('*');
    setStudents(data || []);
  };

  const fetchRouteStudents = async (routeId) => {
    const { data } = await supabase
      .from('student_route_status')
      .select('*,students(*)')
      .eq('route_id', routeId);
    setRouteStudents(data || []);
  };

  const fetchTeachers = async () => {
    const { data } = await supabase.from('teachers').select('*');
    setTeachers(data || []);
  };

  const handleCreateRoute = async () => {
    if (!routeName) return Alert.alert('Error', 'Route name required');
    const { error } = await supabase.from('routes').insert([{ name: routeName, description: routeDesc }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowCreateRoute(false);
      setRouteName('');
      setRouteDesc('');
      fetchRoutes();
      Alert.alert('Success', 'Route created');
    }
  };

  const handleAddStop = async () => {
    if (!stopName || !latitude || !longitude || !selectedRoute) return;
    const { error } = await supabase.from('stops').insert([{
      route_id: selectedRoute,
      stop_name: stopName,
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      order_number: stops.length + 1,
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
  };

  const handleRemoveStop = async (stopId) => {
    const { error } = await supabase.from('stops').delete().eq('id', stopId);
    if (error) Alert.alert('Error', error.message);
    else {
      fetchStops(selectedRoute);
      Alert.alert('Success', 'Stop removed');
    }
  };

  const handleAddStudent = async () => {
    if (!selectedStudent || !selectedRoute) return;
    const { error } = await supabase.from('student_route_status').insert([{
      student_adm_no: selectedStudent,
      route_id: selectedRoute,
      status: 'pending'
    }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowAddStudent(false);
      setSelectedStudent(null);
      fetchRouteStudents(selectedRoute);
      Alert.alert('Success', 'Student added to route');
    }
  };

  const handleRemoveStudent = async (id) => {
    const { error } = await supabase.from('student_route_status').delete().eq('id', id);
    if (error) Alert.alert('Error', error.message);
    else {
      fetchRouteStudents(selectedRoute);
      Alert.alert('Success', 'Student removed from route');
    }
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

  // Add or update school location
  const handleSetSchoolLocation = async () => {
    if (!schoolLocation.latitude || !schoolLocation.longitude) {
      Alert.alert('Error', 'Latitude and longitude required');
      return;
    }
    // Save to a 'schools' table, or update as needed
    // Example assumes single school, adjust as needed
    const { error } = await supabase
      .from('schools')
      .upsert([{ id: 'school-uuid', latitude: parseFloat(schoolLocation.latitude), longitude: parseFloat(schoolLocation.longitude) }]);
    if (error) Alert.alert('Error', error.message);
    else {
      setShowSetSchool(false);
      Alert.alert('Success', 'School location set');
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
          <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-2 mb-2 flex-row items-center justify-center`} onPress={() => setShowSetSchool(true)}>
            <Icon name="map-marker" size={18} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Set School Location</Text>
          </TouchableOpacity>
        </View>
        {/* Route Management */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-3 flex-row items-center justify-center mb-2`} onPress={() => setShowCreateRoute(true)}>
            <Icon name="plus" size={20} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Create New Route</Text>
          </TouchableOpacity>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Routes</Text>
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
              <Icon name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Stop</Text>
            </TouchableOpacity>
            {stops.map(s => (
              <View key={s.id} style={tw`flex-row items-center bg-white rounded-lg p-2 mb-1`}>
                <Text style={tw`flex-1`}>{s.stop_name} ({s.latitude},{s.longitude})</Text>
                <TouchableOpacity onPress={() => handleRemoveStop(s.id)}>
                  <Icon name="delete" size={18} color="#ef4444" />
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
              <Icon name="plus" size={18} color="white" />
              <Text style={tw`text-white font-medium ml-2`}>Add Student</Text>
            </TouchableOpacity>
            {routeStudents.map(s => (
              <View key={s.id} style={tw`flex-row items-center bg-white rounded-lg p-2 mb-1`}>
                <Text style={tw`flex-1`}>{s.students?.full_name || s.student_adm_no}</Text>
                <TouchableOpacity onPress={() => handleMarkBoarded(s.id)} disabled={s.boarded}>
      <Text style={{ color: s.boarded ? '#16a34a' : '#2563eb' }}>{s.boarded ? 'Boarded' : 'Mark Boarded'}</Text>
    </TouchableOpacity>
    <TouchableOpacity onPress={() => handleMarkAlighted(s.id)} disabled={!s.boarded || s.alighted}>
      <Text style={{ color: s.alighted ? '#16a34a' : '#eab308' }}>{s.alighted ? 'Alighted' : 'Mark Alighted'}</Text>
    </TouchableOpacity>
                <TouchableOpacity onPress={() => handleRemoveStudent(s.id)}>
                  <Icon name="delete" size={18} color="#ef4444" />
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
                <Icon name="school" size={18} color="white" />
                <Text style={tw`text-white font-medium ml-2`}>Set School as Start</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-1 bg-yellow-600 rounded-lg py-2 flex-row items-center justify-center`}
                onPress={() => {/* set school as end point logic */}}
              >
                <Icon name="school" size={18} color="white" />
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
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Latitude"
              value={latitude}
              onChangeText={setLatitude}
              keyboardType="numeric"
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Longitude"
              value={longitude}
              onChangeText={setLongitude}
              keyboardType="numeric"
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAddStop(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleAddStop}>
                <Text style={tw`text-white text-center font-medium`}>Add</Text>
              </TouchableOpacity>
            </View>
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
                  <CheckBox
                    value={selectedStudents.includes(s.adm_no)}
                    onValueChange={() => handleToggleStudent(s.adm_no)}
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
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Latitude"
              value={schoolLocation.latitude}
              onChangeText={v => setSchoolLocation(l => ({ ...l, latitude: v }))}
              keyboardType="numeric"
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Longitude"
              value={schoolLocation.longitude}
              onChangeText={v => setSchoolLocation(l => ({ ...l, longitude: v }))}
              keyboardType="numeric"
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowSetSchool(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-3`} onPress={handleSetSchoolLocation}>
                <Text style={tw`text-white text-center font-medium`}>Set Location</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {loading && <ActivityIndicator style={tw`absolute top-1/2 left-1/2`} />}
    </View>
  );
};

export default TransportRoutes;
