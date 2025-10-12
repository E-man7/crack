import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, FlatList, Modal, TextInput, ActivityIndicator, Alert, Platform, StatusBar, ScrollView } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import MapPicker from '../../MapPicker';
import MapMarker from '../../MapMarker';

const TransportManagement = () => {
  const [selectedTab, setSelectedTab] = useState('routes');

  // ... All your existing state and logic remains unchanged ...
  const [routes, setRoutes] = useState([]);
  const [busses, setBusses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingRoute, setEditingRoute] = useState(null);
  const [form, setForm] = useState({ name: '', bus_id: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [studentModalVisible, setStudentModalVisible] = useState(false);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [routeStudents, setRouteStudents] = useState([]);
  const [unassignedStudents, setUnassignedStudents] = useState([]);
  const [studentDropPoints, setStudentDropPoints] = useState({});
  const [studentLoading, setStudentLoading] = useState(false);
  const [routeSearch, setRouteSearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentBoarded, setStudentBoarded] = useState({});
  const [studentAlighted, setStudentAlighted] = useState({});
  const [routeCompleted, setRouteCompleted] = useState(false);

  // For demo: region for MapPicker
  const region = {
    latitude: 37.78825,
    longitude: -122.4324,
    latitudeDelta: 0.01,
    longitudeDelta: 0.01,
  };

  // ... All your existing useEffect and functions remain unchanged ...
  useEffect(() => {
    if (selectedTab === 'routes') fetchData();
    // eslint-disable-next-line
  }, [selectedTab]);

  const fetchData = async () => {
    setLoading(true);
    const { data: routeData, error: routeError } = await supabase
      .from('routes')
      .select('id, name, description, bus_id, busses(number_plate, driver_name, driver_phone), students(id)')
      .order('created_at', { ascending: false });
    const { data: busData, error: busError } = await supabase
      .from('busses')
      .select('id, number_plate, driver_name, driver_phone');
    if (routeError || busError) {
      Alert.alert('Error', routeError?.message || busError?.message);
    } else {
      setRoutes(routeData || []);
      setBusses(busData || []);
    }
    setLoading(false);
  };

  const openModal = (route = null) => {
    setEditingRoute(route);
    setForm(route ? {
      name: route.name,
      bus_id: route.bus_id,
      description: route.description || '',
    } : { name: '', bus_id: '', description: '' });
    setModalVisible(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setEditingRoute(null);
    setForm({ name: '', bus_id: '', description: '' });
  };

  const handleSave = async () => {
    if (!form.name || !form.bus_id) {
      Alert.alert('Validation', 'Route name and bus are required.');
      return;
    }
    setSaving(true);
    if (editingRoute) {
      const { error } = await supabase
        .from('routes')
        .update({ name: form.name, bus_id: form.bus_id, description: form.description })
        .eq('id', editingRoute.id);
      if (error) Alert.alert('Error', error.message);
    } else {
      const { error } = await supabase
        .from('routes')
        .insert([{ name: form.name, bus_id: form.bus_id, description: form.description }]);
      if (error) Alert.alert('Error', error.message);
    }
    setSaving(false);
    closeModal();
    fetchData();
  };

  const handleDelete = async (routeId) => {
    Alert.alert('Delete Route', 'Are you sure you want to delete this route?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        const { error } = await supabase.from('routes').delete().eq('id', routeId);
        if (error) Alert.alert('Error', error.message);
        fetchData();
      }},
    ]);
  };

  const openStudentModal = async (route) => {
    setSelectedRoute(route);
    setStudentModalVisible(true);
    setStudentLoading(true);
    const { data: assigned, error: assignedError } = await supabase
      .from('students')
      .select('id, name, adm_no, class, drop_off_point')
      .eq('route_id', route.id);
    const { data: statusData, error: statusError } = await supabase
      .from('student_route_status')
      .select('student_adm_no, boarded, alighted')
      .eq('route_id', route.id);
    const { data: unassigned, error: unassignedError } = await supabase
      .from('students')
      .select('id, name, adm_no, class')
      .is('route_id', null);
    if (assignedError || unassignedError || statusError) {
      Alert.alert('Error', assignedError?.message || unassignedError?.message || statusError?.message);
    } else {
      setRouteStudents(assigned || []);
      setUnassignedStudents(unassigned || []);
      const dropPoints = {};
      (assigned || []).forEach(s => { dropPoints[s.id] = s.drop_off_point || ''; });
      setStudentDropPoints(dropPoints);
      const boardedState = {};
      const alightedState = {};
      if (statusData) {
        statusData.forEach(status => {
          const student = assigned?.find(s => s.adm_no === status.student_adm_no);
          if (student) {
            boardedState[student.id] = status.boarded || false;
            alightedState[student.id] = status.alighted || false;
          }
        });
      }
      setStudentBoarded(boardedState);
      setStudentAlighted(alightedState);
    }
    setStudentLoading(false);
  };

  const closeStudentModal = () => {
    setStudentModalVisible(false);
    setSelectedRoute(null);
    setRouteStudents([]);
    setUnassignedStudents([]);
    setStudentDropPoints({});
    setStudentBoarded({});
    setStudentAlighted({});
  };

  const handleAssignStudent = async (student) => {
    const { error } = await supabase
      .from('students')
      .update({ route_id: selectedRoute.id })
      .eq('id', student.id);
    if (error) Alert.alert('Error', error.message);
    else {
      await supabase
        .from('student_route_status')
        .insert([{ student_adm_no: student.adm_no, route_id: selectedRoute.id, status: 'pending' }]);
      openStudentModal(selectedRoute);
    }
  };

  const handleRemoveStudent = async (student) => {
    const { error } = await supabase
      .from('students')
      .update({ route_id: null })
      .eq('id', student.id);
    if (!error) {
      await supabase
        .from('student_route_status')
        .delete()
        .eq('student_adm_no', student.adm_no)
        .eq('route_id', selectedRoute.id);
    }
    if (error) Alert.alert('Error', error.message);
    else openStudentModal(selectedRoute);
  };

  const handleDropPointChange = (studentId, value) => {
    setStudentDropPoints(dp => ({ ...dp, [studentId]: value }));
  };

  const handleSaveDropPoints = async () => {
    setStudentLoading(true);
    for (const student of routeStudents) {
      const dropPoint = studentDropPoints[student.id] || '';
      await supabase
        .from('students')
        .update({ drop_off_point: dropPoint })
        .eq('id', student.id);
    }
    setStudentLoading(false);
    Alert.alert('Saved', 'Drop-off points updated.');
  };

  const handleMarkBoarded = async (student) => {
    const { error } = await supabase
      .from('student_route_status')
      .update({ boarded: true, boarded_at: new Date().toISOString(), status: 'onboard' })
      .eq('student_adm_no', student.adm_no)
      .eq('route_id', selectedRoute.id);
    if (error) Alert.alert('Error', error.message);
    else {
      setStudentBoarded(prev => ({ ...prev, [student.id]: true }));
      openStudentModal(selectedRoute);
    }
  };

  const handleMarkAlighted = async (student) => {
    const { error } = await supabase
      .from('student_route_status')
      .update({ alighted: true, alighted_at: new Date().toISOString(), status: 'completed' })
      .eq('student_adm_no', student.adm_no)
      .eq('route_id', selectedRoute.id);
    if (error) Alert.alert('Error', error.message);
    else {
      setStudentAlighted(prev => ({ ...prev, [student.id]: true }));
      openStudentModal(selectedRoute);
    }
  };

  const handleCompleteRoute = async () => {
    const { error } = await supabase
      .from('routes')
      .update({ status: 'completed' })
      .eq('id', selectedRoute.id);
    if (error) Alert.alert('Error', error.message);
    else {
      setRouteCompleted(true);
      Alert.alert('Success', 'Route marked as completed');
      closeStudentModal();
      fetchData();
    }
  };

  const filteredRoutes = routes.filter(r => r.name.toLowerCase().includes(routeSearch.toLowerCase()));
  const filteredAssigned = routeStudents.filter(s =>
    s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
    s.adm_no.toLowerCase().includes(studentSearch.toLowerCase())
  );
  const filteredUnassigned = unassignedStudents.filter(s =>
    s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
    s.adm_no.toLowerCase().includes(studentSearch.toLowerCase())
  );

  // 🚨🚨🚨 EXTREME VISUAL MAKEOVER 🚨🚨🚨
  // If you don't see PURPLE, NEON, and RADICAL changes — something is wrong with your setup.

  const renderRoute = ({ item }) => (
    <TouchableOpacity 
      style={{
        backgroundColor: '#7c4dff', // PURPLE! You can't miss this.
        margin: 8,
        padding: 20,
        borderRadius: 20,
        borderWidth: 3,
        borderColor: '#ff4081', // PINK BORDER!
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 5 },
        shadowOpacity: 0.5,
        shadowRadius: 10,
        elevation: 10,
      }}
      onPress={() => openStudentModal(item)}
    >
      <Text style={{ 
        color: '#fff', 
        fontSize: 24, 
        fontWeight: 'bold',
        textShadowColor: 'rgba(0, 0, 0, 0.3)',
        textShadowOffset: { width: -1, height: 1 },
        textShadowRadius: 5,
      }}>
        🚌 {item.name}
      </Text>
      <Text style={{ color: '#ffeb3b', fontSize: 16, marginTop: 8 }}>  {/* YELLOW TEXT */}
        Bus: {item.busses?.number_plate || 'N/A'}
      </Text>
      {item.busses?.driver_name && (
        <Text style={{ color: '#ffeb3b', fontSize: 14 }}>
          Driver: {item.busses.driver_name}
        </Text>
      )}
      <Text style={{ color: '#69f0ae', fontSize: 18, marginTop: 10 }}>  {/* NEON GREEN */}
        👥 Students: {item.students?.length || 0}
      </Text>
      
      <View style={{ flexDirection: 'row', marginTop: 15, justifyContent: 'space-between' }}>
        <TouchableOpacity 
          style={{
            backgroundColor: '#ff4081',
            padding: 10,
            borderRadius: 10,
            flex: 1,
            marginRight: 5,
            alignItems: 'center',
          }}
          onPress={(e) => {
            e.stopPropagation();
            openModal(item);
          }}
        >
          <Icon name="pencil" size={20} color="#fff" />
          <Text style={{ color: '#fff', fontWeight: 'bold', marginTop: 3 }}>EDIT</Text>
        </TouchableOpacity>
        <TouchableOpacity 
          style={{
            backgroundColor: '#ff1744',
            padding: 10,
            borderRadius: 10,
            flex: 1,
            marginLeft: 5,
            alignItems: 'center',
          }}
          onPress={(e) => {
            e.stopPropagation();
            handleDelete(item.id);
          }}
        >
          <Icon name="delete" size={20} color="#fff" />
          <Text style={{ color: '#fff', fontWeight: 'bold', marginTop: 3 }}>DELETE</Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#121212' }}>  {/* DARK BACKGROUND — IMPOSSIBLE TO MISS */}
      <StatusBar barStyle="light-content" backgroundColor="#7c4dff" />
      
      {/* TAB BAR — NOW WITH GRADIENT LOOK */}
      <View style={{
        flexDirection: 'row',
        backgroundColor: '#212121',
        padding: 10,
        borderBottomWidth: 2,
        borderBottomColor: '#7c4dff',
      }}>
        {['routes', 'livemap', 'geofencing'].map(tab => (
          <TouchableOpacity
            key={tab}
            style={{
              flex: 1,
              padding: 15,
              backgroundColor: selectedTab === tab ? '#7c4dff' : 'transparent',
              borderRadius: 10,
              margin: 5,
              alignItems: 'center',
            }}
            onPress={() => setSelectedTab(tab)}
          >
            <Icon 
              name={tab === 'routes' ? 'bus' : tab === 'livemap' ? 'map' : 'map-marker-radius'} 
              size={24} 
              color={selectedTab === tab ? '#fff' : '#7c4dff'} 
            />
            <Text style={{
              color: selectedTab === tab ? '#fff' : '#7c4dff',
              fontWeight: 'bold',
              marginTop: 5,
              textTransform: 'uppercase',
              fontSize: 12,
            }}>
              {tab}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={{ flex: 1, padding: 15 }}>
        {selectedTab === 'routes' && (
          <>
            <Text style={{
              color: '#ff4081',
              fontSize: 32,
              fontWeight: '900',
              textAlign: 'center',
              textTransform: 'uppercase',
              marginBottom: 20,
              textShadowColor: '#7c4dff',
              textShadowOffset: { width: 2, height: 2 },
              textShadowRadius: 5,
            }}>
              🔥 ROUTE MANAGEMENT 🔥
            </Text>

            <TextInput
              style={{
                backgroundColor: '#1e1e1e',
                color: '#fff',
                padding: 15,
                borderRadius: 12,
                marginBottom: 20,
                fontSize: 16,
                borderWidth: 2,
                borderColor: '#7c4dff',
              }}
              placeholder="Search routes..."
              placeholderTextColor="#aaa"
              value={routeSearch}
              onChangeText={setRouteSearch}
            />

            {loading ? (
              <View style={{ alignItems: 'center', marginTop: 50 }}>
                <ActivityIndicator size="large" color="#7c4dff" />
                <Text style={{ color: '#fff', marginTop: 10, fontSize: 18 }}>Loading... Hold tight!</Text>
              </View>
            ) : (
              <FlatList
                data={filteredRoutes}
                keyExtractor={item => item.id.toString()}
                renderItem={renderRoute}
                ListEmptyComponent={
                  <View style={{ alignItems: 'center', marginTop: 50 }}>
                    <Icon name="bus-alert" size={60} color="#ff4081" />
                    <Text style={{ color: '#ff4081', fontSize: 20, fontWeight: 'bold', marginTop: 10 }}>
                      No routes found!
                    </Text>
                    <TouchableOpacity
                      style={{
                        backgroundColor: '#7c4dff',
                        padding: 15,
                        borderRadius: 12,
                        marginTop: 20,
                      }}
                      onPress={() => openModal()}
                    >
                      <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 16 }}>
                        ➕ CREATE YOUR FIRST ROUTE
                      </Text>
                    </TouchableOpacity>
                  </View>
                }
              />
            )}

            <TouchableOpacity
              style={{
                backgroundColor: '#00e676',
                padding: 20,
                borderRadius: 15,
                alignItems: 'center',
                marginTop: 20,
                elevation: 5,
                shadowColor: '#00e676',
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.3,
                shadowRadius: 5,
              }}
              onPress={() => openModal()}
            >
              <Text style={{ color: '#121212', fontSize: 20, fontWeight: 'bold' }}>
                ✨ ADD NEW ROUTE ✨
              </Text>
            </TouchableOpacity>
          </>
        )}

        {selectedTab === 'livemap' && (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            {/* Example MapPicker with MapMarker */}
            <View style={{ width: '100%', height: 300, marginBottom: 30 }}>
              <MapPicker initialRegion={region}>
                <MapMarker coordinate={{ latitude: 37.78825, longitude: -122.4324 }} />
              </MapPicker>
            </View>
            <Text style={{ color: '#fff', fontSize: 28, fontWeight: 'bold', textAlign: 'center' }}>
              Live Map
            </Text>
            <Text style={{ color: '#aaa', fontSize: 16, textAlign: 'center', marginTop: 20 }}>
              Coming soon with real-time GPS tracking!
            </Text>
          </View>
        )}

        {selectedTab === 'geofencing' && (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <View style={{
              width: 200,
              height: 200,
              borderRadius: 100,
              backgroundColor: '#f59e0b',
              justifyContent: 'center',
              alignItems: 'center',
              marginBottom: 30,
            }}>
              <Icon name="map-marker-radius" size={80} color="#fff" />
            </View>
            <Text style={{ color: '#fff', fontSize: 28, fontWeight: 'bold', textAlign: 'center' }}>
              Geofencing
            </Text>
            <Text style={{ color: '#aaa', fontSize: 16, textAlign: 'center', marginTop: 20 }}>
              Define safe zones and get alerts!
            </Text>
          </View>
        )}
      </View>

      {/* MODALS — Also redesigned with extreme colors */}
      <Modal visible={modalVisible} animationType="slide" transparent>
        <View style={{ 
          flex: 1, 
          backgroundColor: 'rgba(0,0,0,0.9)', 
          justifyContent: 'center', 
          alignItems: 'center' 
        }}>
          <View style={{ 
            backgroundColor: '#212121', 
            borderRadius: 20, 
            padding: 30, 
            width: '90%',
            borderWidth: 3,
            borderColor: '#ff4081',
          }}>
            <Text style={{ 
              color: '#7c4dff', 
              fontSize: 24, 
              fontWeight: 'bold', 
              textAlign: 'center',
              marginBottom: 20,
            }}>
              {editingRoute ? '✏️ EDIT ROUTE' : '➕ ADD ROUTE'}
            </Text>
            <TextInput
              style={{
                backgroundColor: '#333',
                color: '#fff',
                padding: 15,
                borderRadius: 10,
                marginBottom: 15,
                fontSize: 16,
              }}
              placeholder="Route Name"
              placeholderTextColor="#aaa"
              value={form.name}
              onChangeText={name => setForm(f => ({ ...f, name }))}
            />
            <TextInput
              style={{
                backgroundColor: '#333',
                color: '#fff',
                padding: 15,
                borderRadius: 10,
                marginBottom: 15,
                fontSize: 16,
              }}
              placeholder="Description"
              placeholderTextColor="#aaa"
              value={form.description}
              onChangeText={description => setForm(f => ({ ...f, description }))}
            />
            <Text style={{ color: '#fff', marginBottom: 10 }}>Bus</Text>
            <View style={{
              backgroundColor: '#333',
              borderRadius: 10,
              marginBottom: 20,
            }}>
              {busses.map(bus => (
                <TouchableOpacity
                  key={bus.id}
                  style={{
                    padding: 15,
                    backgroundColor: form.bus_id === bus.id ? '#7c4dff' : 'transparent',
                  }}
                  onPress={() => setForm(f => ({ ...f, bus_id: bus.id }))}
                >
                  <Text style={{ 
                    color: form.bus_id === bus.id ? '#fff' : '#aaa',
                    fontWeight: form.bus_id === bus.id ? 'bold' : 'normal',
                  }}>
                    {bus.number_plate} {bus.driver_name ? `- ${bus.driver_name}` : ''}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#555',
                  borderRadius: 10,
                  alignItems: 'center',
                }}
                onPress={closeModal}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>CANCEL</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#00e676',
                  borderRadius: 10,
                  alignItems: 'center',
                }}
                onPress={handleSave}
                disabled={saving}
              >
                <Text style={{ color: '#121212', fontWeight: 'bold' }}>
                  {saving ? 'SAVING...' : 'SAVE'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={studentModalVisible} animationType="slide" transparent>
        <View style={{ 
          flex: 1, 
          backgroundColor: 'rgba(0,0,0,0.95)', 
          justifyContent: 'center', 
          alignItems: 'center' 
        }}>
          <View style={{ 
            backgroundColor: '#1e1e1e', 
            borderRadius: 20, 
            padding: 20, 
            width: '95%',
            maxHeight: '90%',
            borderWidth: 3,
            borderColor: '#00e676',
          }}>
            <Text style={{ 
              color: '#00e676', 
              fontSize: 22, 
              fontWeight: 'bold', 
              textAlign: 'center',
              marginBottom: 15,
            }}>
              👩‍🎓 Students for {selectedRoute?.name}
            </Text>
            
            <TextInput
              style={{
                backgroundColor: '#333',
                color: '#fff',
                padding: 15,
                borderRadius: 10,
                marginBottom: 20,
                fontSize: 16,
              }}
              placeholder="Search students..."
              placeholderTextColor="#aaa"
              value={studentSearch}
              onChangeText={setStudentSearch}
            />
            
            {studentLoading ? (
              <ActivityIndicator size="large" color="#00e676" />
            ) : (
              <ScrollView>
                <Text style={{ color: '#ff4081', fontSize: 18, fontWeight: 'bold', marginBottom: 10 }}>
                  ASSIGNED STUDENTS
                </Text>
                {filteredAssigned.map(student => (
                  <View key={student.id} style={{
                    backgroundColor: '#2a2a2a',
                    padding: 15,
                    borderRadius: 10,
                    marginBottom: 10,
                    borderWidth: 1,
                    borderColor: studentDropPoints[student.id] ? '#00e676' : '#ff4081',
                  }}>
                    <Text style={{ color: '#fff', fontSize: 16, fontWeight: 'bold' }}>
                      {student.name}
                    </Text>
                    <Text style={{ color: '#aaa', fontSize: 14 }}>
                      {student.adm_no} • {student.class}
                    </Text>
                    <TextInput
                      style={{
                        backgroundColor: '#3a3a3a',
                        color: '#fff',
                        padding: 10,
                        borderRadius: 5,
                        marginTop: 10,
                        fontSize: 14,
                      }}
                      placeholder="Drop-off point"
                      placeholderTextColor="#888"
                      value={studentDropPoints[student.id] || ''}
                      onChangeText={v => handleDropPointChange(student.id, v)}
                    />
                    <View style={{ flexDirection: 'row', marginTop: 10, gap: 5 }}>
                      <TouchableOpacity
                        style={{
                          flex: 1,
                          padding: 10,
                          backgroundColor: studentBoarded[student.id] ? '#333' : '#00e676',
                          borderRadius: 5,
                          alignItems: 'center',
                        }}
                        onPress={() => handleMarkBoarded(student)}
                        disabled={studentBoarded[student.id]}
                      >
                        <Text style={{ color: studentBoarded[student.id] ? '#888' : '#121212', fontWeight: 'bold' }}>
                          {studentBoarded[student.id] ? '✅ BOARDED' : 'BOARD STUDENT'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={{
                          flex: 1,
                          padding: 10,
                          backgroundColor: studentAlighted[student.id] ? '#333' : '#ffab00',
                          borderRadius: 5,
                          alignItems: 'center',
                        }}
                        onPress={() => handleMarkAlighted(student)}
                        disabled={studentAlighted[student.id]}
                      >
                        <Text style={{ color: studentAlighted[student.id] ? '#888' : '#121212', fontWeight: 'bold' }}>
                          {studentAlighted[student.id] ? '✅ ALIGHTED' : 'MARK ALIGHTED'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity
                      style={{
                        marginTop: 10,
                        padding: 10,
                        backgroundColor: '#ff4081',
                        borderRadius: 5,
                        alignItems: 'center',
                      }}
                      onPress={() => handleRemoveStudent(student)}
                    >
                      <Text style={{ color: '#fff', fontWeight: 'bold' }}>REMOVE FROM ROUTE</Text>
                    </TouchableOpacity>
                  </View>
                ))}
                
                <TouchableOpacity
                  style={{
                    backgroundColor: '#00e676',
                    padding: 15,
                    borderRadius: 10,
                    alignItems: 'center',
                    marginTop: 10,
                    marginBottom: 20,
                  }}
                  onPress={handleSaveDropPoints}
                >
                  <Text style={{ color: '#121212', fontWeight: 'bold' }}>💾 SAVE DROP POINTS</Text>
                </TouchableOpacity>
                
                <Text style={{ color: '#ff4081', fontSize: 18, fontWeight: 'bold', marginBottom: 10 }}>
                  UNASSIGNED STUDENTS
                </Text>
                {filteredUnassigned.map(student => (
                  <TouchableOpacity
                    key={student.id}
                    style={{
                      backgroundColor: '#2a2a2a',
                      padding: 15,
                      borderRadius: 10,
                      marginBottom: 10,
                      alignItems: 'center',
                    }}
                    onPress={() => handleAssignStudent(student)}
                  >
                    <Text style={{ color: '#fff', fontSize: 16, fontWeight: 'bold' }}>
                      {student.name}
                    </Text>
                    <Text style={{ color: '#aaa', fontSize: 14 }}>
                      {student.adm_no} • {student.class}
                    </Text>
                    <View style={{
                      marginTop: 10,
                      padding: 10,
                      backgroundColor: '#7c4dff',
                      borderRadius: 5,
                      width: '100%',
                      alignItems: 'center',
                    }}>
                      <Text style={{ color: '#fff', fontWeight: 'bold' }}>➕ ASSIGN TO ROUTE</Text>
                    </View>
                  </TouchableOpacity>
                ))}
                
                <TouchableOpacity
                  style={{
                    backgroundColor: '#ff4081',
                    padding: 20,
                    borderRadius: 15,
                    alignItems: 'center',
                    marginTop: 20,
                  }}
                  onPress={closeStudentModal}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 16 }}>CLOSE</Text>
                </TouchableOpacity>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
};

export default TransportManagement;