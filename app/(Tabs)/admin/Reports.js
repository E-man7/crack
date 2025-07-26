import React from 'react';
import { View, Text } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

const Reports = () => (
  <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f5f5' }}>
    <Icon name="chart-line" size={48} color="#3b82f6" />
    <Text style={{ fontSize: 24, fontWeight: 'bold', marginTop: 16, color: '#333' }}>Reports</Text>
    <Text style={{ fontSize: 16, color: '#666', marginTop: 8 }}>View and export tracking data</Text>
  </View>
);

export default Reports; 