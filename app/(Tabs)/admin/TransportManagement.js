import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, FlatList, Modal, TextInput, ActivityIndicator, Alert } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';

// Add this to access env variables if needed elsewhere
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

const TransportManagement = () => {
  const [selectedTab, setSelectedTab] = useState('routes');

  // Route management state and logic (from RouteManagement.js)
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
      // Update
      const { error } = await supabase
        .from('routes')
        .update({ name: form.name, bus_id: form.bus_id, description: form.description })
        .eq('id', editingRoute.id);
      if (error) Alert.alert('Error', error.message);
    } else {
      // Create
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
    // Fetch students assigned to this route
    const { data: assigned, error: assignedError } = await supabase
      .from('students')
      .select('id, name, adm_no, class, drop_off_point')
      .eq('route_id', route.id);
    // Fetch students not assigned to any route
    const { data: unassigned, error: unassignedError } = await supabase
      .from('students')
      .select('id, name, adm_no, class')
      .is('route_id', null);
    if (assignedError || unassignedError) {
      Alert.alert('Error', assignedError?.message || unassignedError?.message);
    } else {
      setRouteStudents(assigned || []);
      setUnassignedStudents(unassigned || []);
      // Map drop-off points
      const dropPoints = {};
      (assigned || []).forEach(s => { dropPoints[s.id] = s.drop_off_point || ''; });
      setStudentDropPoints(dropPoints);
    }
    setStudentLoading(false);
  };

  const closeStudentModal = () => {
    setStudentModalVisible(false);
    setSelectedRoute(null);
    setRouteStudents([]);
    setUnassignedStudents([]);
    setStudentDropPoints({});
  };

  const handleAssignStudent = async (student) => {
    const { error } = await supabase
      .from('student_route_status')
      .insert([{ student_adm_no: student.adm_no, route_id: selectedRoute.id, status: 'pending' }]);
    if (error) Alert.alert('Error', error.message);
    else openStudentModal(selectedRoute); // Refresh
  };

  const handleRemoveStudent = async (student) => {
    // Remove from student_route_status
    const { error } = await supabase
      .from('student_route_status')
      .delete()
      .eq('student_adm_no', student.adm_no)
      .eq('route_id', selectedRoute.id);
    if (error) Alert.alert('Error', error.message);
    else openStudentModal(selectedRoute); // Refresh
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
    else openStudentModal(selectedRoute);
  };

  const handleMarkAlighted = async (student) => {
    const { error } = await supabase
      .from('student_route_status')
      .update({ alighted: true, alighted_at: new Date().toISOString(), status: 'completed' })
      .eq('student_adm_no', student.adm_no)
      .eq('route_id', selectedRoute.id);
    if (error) Alert.alert('Error', error.message);
    else openStudentModal(selectedRoute);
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

  const renderRoute = ({ item }) => (
    <View style={styles.routeItem}>
      <View style={{ flex: 1 }}>
        <Text style={styles.routeName}>{item.name}</Text>
        <Text style={styles.routeBus}>Bus: {item.busses?.number_plate || 'N/A'}</Text>
        {item.busses?.driver_name && <Text style={styles.routeBus}>Driver: {item.busses.driver_name} ({item.busses.driver_phone || 'N/A'})</Text>}
        <Text style={styles.routeBus}>Students: {item.students?.length || 0}</Text>
        {item.description ? <Text style={styles.routeDesc}>{item.description}</Text> : null}
      </View>
      <TouchableOpacity style={styles.editBtn} onPress={() => openModal(item)}>
        <Text style={{ color: '#037f8c' }}>Edit</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.deleteBtn} onPress={() => handleDelete(item.id)}>
        <Text style={{ color: 'red' }}>Delete</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.editBtn} onPress={() => openStudentModal(item)}>
        <Text style={{ color: '#037f8c' }}>Students</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.tabBar}>
        <TouchableOpacity style={[styles.tab, selectedTab === 'routes' && styles.tabActive]} onPress={() => setSelectedTab('routes')}>
          <Icon name="bus" size={20} color={selectedTab === 'routes' ? '#fff' : '#037f8c'} />
          <Text style={[styles.tabText, selectedTab === 'routes' && styles.tabTextActive]}>Routes</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, selectedTab === 'livemap' && styles.tabActive]} onPress={() => setSelectedTab('livemap')}>
          <Icon name="map" size={20} color={selectedTab === 'livemap' ? '#fff' : '#037f8c'} />
          <Text style={[styles.tabText, selectedTab === 'livemap' && styles.tabTextActive]}>Live Map</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.tab, selectedTab === 'geofencing' && styles.tabActive]} onPress={() => setSelectedTab('geofencing')}>
          <Icon name="map-marker-radius" size={20} color={selectedTab === 'geofencing' ? '#fff' : '#037f8c'} />
          <Text style={[styles.tabText, selectedTab === 'geofencing' && styles.tabTextActive]}>Geofencing</Text>
        </TouchableOpacity>
      </View>
      <View style={{ flex: 1 }}>
        {selectedTab === 'routes' && (
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>Route Management</Text>
            <TextInput
              style={styles.input}
              placeholder="Search routes..."
              value={routeSearch}
              onChangeText={setRouteSearch}
            />
            {loading ? <ActivityIndicator size="large" color="#037f8c" /> : (
              <FlatList
                data={filteredRoutes}
                keyExtractor={item => item.id}
                renderItem={renderRoute}
                ListEmptyComponent={<Text style={{ textAlign: 'center', marginTop: 32 }}>No routes found.</Text>}
              />
            )}
            <TouchableOpacity style={styles.addBtn} onPress={() => openModal()}>
              <Text style={styles.addBtnText}>+ Add Route</Text>
            </TouchableOpacity>
            <Modal visible={modalVisible} animationType="slide" transparent>
              <View style={styles.modalOverlay}>
                <View style={styles.modalContent}>
                  <Text style={styles.modalTitle}>{editingRoute ? 'Edit Route' : 'Add Route'}</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Route Name"
                    value={form.name}
                    onChangeText={name => setForm(f => ({ ...f, name }))}
                  />
                  <TextInput
                    style={styles.input}
                    placeholder="Description (optional)"
                    value={form.description}
                    onChangeText={description => setForm(f => ({ ...f, description }))}
                  />
                  <Text style={{ marginTop: 8, marginBottom: 4 }}>Bus</Text>
                  <View style={styles.pickerWrapper}>
                    <select
                      style={styles.picker}
                      value={form.bus_id}
                      onChange={e => setForm(f => ({ ...f, bus_id: e.target.value }))}
                    >
                      <option value="">Select Bus</option>
                      {busses.map(bus => (
                        <option key={bus.id} value={bus.id}>{bus.number_plate} {bus.driver_name ? `- ${bus.driver_name}` : ''}</option>
                      ))}
                    </select>
                  </View>
                  <View style={styles.modalActions}>
                    <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={saving}>
                      <Text style={{ color: '#fff' }}>{saving ? 'Saving...' : 'Save'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.cancelBtn} onPress={closeModal} disabled={saving}>
                      <Text style={{ color: '#037f8c' }}>Cancel</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </Modal>
            <Modal visible={studentModalVisible} animationType="slide" transparent>
              <View style={styles.modalOverlay}>
                <View style={[styles.modalContent, { maxHeight: '90%' }]}> 
                  <Text style={styles.modalTitle}>Manage Students for {selectedRoute?.name}</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="Search students..."
                    value={studentSearch}
                    onChangeText={setStudentSearch}
                  />
                  {studentLoading ? <ActivityIndicator size="large" color="#037f8c" /> : (
                    <ScrollView style={{ maxHeight: 350 }}>
                      <Text style={{ fontWeight: 'bold', marginBottom: 8 }}>Assigned Students</Text>
                      {filteredAssigned.length === 0 && <Text style={{ color: '#888' }}>No students assigned.</Text>}
                      {filteredAssigned.map(student => (
                        <View key={student.id} style={{ marginBottom: 12, backgroundColor: '#f0f0f0', borderRadius: 6, padding: 8, borderLeftWidth: studentDropPoints[student.id] ? 0 : 4, borderLeftColor: studentDropPoints[student.id] ? 'transparent' : 'orange' }}>
                          <Text>{student.name} ({student.adm_no}) - {student.class}</Text>
                          <TextInput
                            style={styles.input}
                            placeholder="Drop-off Point"
                            value={studentDropPoints[student.id] || ''}
                            onChangeText={v => handleDropPointChange(student.id, v)}
                          />
                          {!studentDropPoints[student.id] && <Text style={{ color: 'orange', fontSize: 12 }}>Missing drop-off point</Text>}
                          <TouchableOpacity onPress={() => handleRemoveStudent(student)}>
                            <Text style={{ color: 'red' }}>Remove</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      <TouchableOpacity style={styles.saveBtn} onPress={handleSaveDropPoints}>
                        <Text style={{ color: '#fff' }}>Save Drop-off Points</Text>
                      </TouchableOpacity>
                      <Text style={{ fontWeight: 'bold', marginVertical: 8 }}>Unassigned Students</Text>
                      {filteredUnassigned.length === 0 && <Text style={{ color: '#888' }}>No unassigned students.</Text>}
                      {filteredUnassigned.map(student => (
                        <View key={student.id} style={{ marginBottom: 8, backgroundColor: '#f9f9f9', borderRadius: 6, padding: 8 }}>
                          <Text>{student.name} ({student.adm_no}) - {student.class}</Text>
                          <TouchableOpacity onPress={() => handleAssignStudent(student)}>
                            <Text style={{ color: '#037f8c' }}>Assign to Route</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      <Text style={{ fontWeight: 'bold', marginVertical: 8 }}>Boarding/Alighting</Text>
                      {filteredAssigned.map(student => (
                        <View key={student.id} style={{ marginBottom: 12, backgroundColor: '#f0f0f0', borderRadius: 6, padding: 8 }}>
                          <Text>{student.name} ({student.adm_no}) - {student.class}</Text>
                          <TouchableOpacity onPress={() => handleMarkBoarded(student)}>
                            <Text style={{ color: 'green' }}>Mark Boarded</Text>
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => handleMarkAlighted(student)}>
                            <Text style={{ color: 'orange' }}>Mark Alighted</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginVertical: 8 }}>
                        <Text style={{ color: 'green' }}>Dropped off: {filteredAssigned.filter(s => studentAlighted[s.id]).length}</Text>
                        <Text style={{ color: 'orange' }}>Pending: {filteredAssigned.filter(s => !studentAlighted[s.id]).length}</Text>
                      </View>
                      <TouchableOpacity style={styles.saveBtn} onPress={handleCompleteRoute} disabled={filteredAssigned.some(s => !studentAlighted[s.id])}>
                        <Text style={{ color: '#fff' }}>Mark Route as Completed</Text>
                      </TouchableOpacity>
                    </ScrollView>
                  )}
                  <TouchableOpacity style={styles.cancelBtn} onPress={closeStudentModal}>
                    <Text style={{ color: '#037f8c' }}>Close</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>
          </View>
        )}
        {selectedTab === 'livemap' && (
          <ScrollView contentContainerStyle={styles.centered}>
            <Icon name="map" size={48} color="#3b82f6" />
            <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Live Map</Text>
            <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>Real-time GPS tracking (see full version in future update)</Text>
          </ScrollView>
        )}
        {selectedTab === 'geofencing' && (
          <ScrollView contentContainerStyle={styles.centered}>
            <Icon name="map-marker-radius" size={48} color="#3b82f6" />
            <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Geofencing</Text>
            <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>Manage safe zones & rules (see full version in future update)</Text>
          </ScrollView>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#e6f7fa',
    borderBottomWidth: 1,
    borderBottomColor: '#eee',
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRightWidth: 1,
    borderRightColor: '#eee',
    backgroundColor: '#e6f7fa',
  },
  tabActive: {
    backgroundColor: '#037f8c',
  },
  tabText: {
    marginLeft: 8,
    color: '#037f8c',
    fontWeight: 'bold',
    fontSize: 16,
  },
  tabTextActive: {
    color: '#fff',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  // Route management styles (copied from previous RouteManagement.js)
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 16,
    textAlign: 'center',
  },
  addBtn: {
    backgroundColor: '#037f8c',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 16,
  },
  addBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: 'bold',
  },
  routeItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  routeName: {
    fontSize: 18,
    fontWeight: 'bold',
  },
  routeBus: {
    fontSize: 14,
    color: '#555',
  },
  routeDesc: {
    fontSize: 13,
    color: '#888',
    marginTop: 2,
  },
  editBtn: {
    marginLeft: 12,
    padding: 6,
  },
  deleteBtn: {
    marginLeft: 6,
    padding: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    width: '90%',
    maxWidth: 400,
    elevation: 5,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 16,
    textAlign: 'center',
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 6,
    padding: 10,
    marginBottom: 12,
    fontSize: 16,
  },
  pickerWrapper: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 6,
    marginBottom: 12,
    backgroundColor: '#fafafa',
  },
  picker: {
    width: '100%',
    padding: 10,
    fontSize: 16,
    backgroundColor: 'transparent',
    border: 'none',
    outline: 'none',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  saveBtn: {
    backgroundColor: '#037f8c',
    padding: 10,
    borderRadius: 6,
    minWidth: 80,
    alignItems: 'center',
  },
  cancelBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#037f8c',
    padding: 10,
    borderRadius: 6,
    minWidth: 80,
    alignItems: 'center',
  },
});

export default TransportManagement;