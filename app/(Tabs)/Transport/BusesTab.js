import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal, TextInput, Alert, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import tw from 'twrnc';

const BusesTab = () => {
  const [buses, setBuses] = useState([]);
  const [showAddBus, setShowAddBus] = useState(false);
  const [busForm, setBusForm] = useState({
    number_plate: '',
    driver_name: '',
    driver_phone: '',
    capacity: '40',
    status: 'active',
  });
  const [loading, setLoading] = useState(true);

  const fetchBuses = async () => {
    try {
      setLoading(true);
      const { data, error } = await supabase.from('busses').select('*');
      if (error) throw error;
      setBuses(data || []);
    } catch (err) {
      console.error('Failed to fetch buses:', err);
      Alert.alert('Error', 'Could not load buses.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuses();
  }, []);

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

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-8`}>
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Buses Management</Text>
          <Text style={tw`text-gray-500 text-base`}>Manage buses and assignments</Text>
        </View>
        {/* Buses Management */}
        <View style={tw`px-5 mb-4`}>
          <TouchableOpacity style={tw`bg-blue-600 rounded-lg py-3 flex-row items-center justify-center mb-2`} onPress={() => setShowAddBus(true)}>
            <Icon name="plus" size={20} color="white" />
            <Text style={tw`text-white font-medium ml-2`}>Add New Bus</Text>
          </TouchableOpacity>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Buses</Text>
          {buses.map(b => (
            <View key={b.id} style={tw`flex-row items-center bg-white rounded-lg p-2 mb-1`}>
              <Text style={tw`flex-1`}>{b.number_plate}</Text>
              <Text style={tw`text-xs text-gray-500 mr-2`}>{b.driver_name}</Text>
              <Text style={tw`text-xs text-gray-500 mr-2`}>{b.driver_phone}</Text>
              <Text style={tw`text-xs text-gray-500 mr-2`}>{b.capacity} seats</Text>
              <TouchableOpacity onPress={() => handleRemoveBus(b.id)}>
                <Icon name="delete" size={18} color="#ef4444" />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      </ScrollView>
      {/* Add Bus Modal */}
      <Modal visible={showAddBus} transparent animationType="slide" onRequestClose={() => setShowAddBus(false)}>
        <View style={tw`flex-1 bg-black/50 justify-end`}>
          <View style={tw`bg-white rounded-t-xl p-6`}>
            <Text style={tw`text-xl font-bold mb-4`}>Add New Bus</Text>
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Number Plate"
              value={busForm.number_plate}
              onChangeText={val => setBusForm({ ...busForm, number_plate: val })}
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Driver Name"
              value={busForm.driver_name}
              onChangeText={val => setBusForm({ ...busForm, driver_name: val })}
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Driver Phone"
              value={busForm.driver_phone}
              onChangeText={val => setBusForm({ ...busForm, driver_phone: val })}
              keyboardType="phone-pad"
            />
            <TextInput
              style={tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`}
              placeholder="Capacity"
              value={busForm.capacity}
              onChangeText={val => setBusForm({ ...busForm, capacity: val })}
              keyboardType="numeric"
            />
            <View style={tw`flex-row mt-4`}>
              <TouchableOpacity style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`} onPress={() => setShowAddBus(false)}>
                <Text style={tw`text-center font-medium`}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={tw`flex-1 bg-blue-600 rounded-lg py-3`}
                onPress={handleAddBus}
              >
                <Text style={tw`text-white text-center font-medium`}>Add Bus</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {loading && <ActivityIndicator style={tw`absolute top-1/2 left-1/2`} />}
    </View>
  );
};

export default BusesTab;