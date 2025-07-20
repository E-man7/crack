import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  StatusBar,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../ThemeContext';
import tw from 'twrnc';

const UserManagement = () => {
  const { isDarkMode } = useTheme();
  const [activeTab, setActiveTab] = useState('children');
  const [showAddModal, setShowAddModal] = useState(false);
  const [modalType, setModalType] = useState('child');

  const [children, setChildren] = useState([
    {
      id: 1,
      name: 'John Doe',
      age: 12,
      grade: '6th Grade',
      deviceId: 'GPS001',
      status: 'active',
      parent: 'Jane Doe',
      emergencyContact: '+254700123456',
      photo: null,
    },
    {
      id: 2,
      name: 'Sarah Wilson',
      age: 10,
      grade: '4th Grade',
      deviceId: 'GPS002',
      status: 'active',
      parent: 'Mike Wilson',
      emergencyContact: '+254700123457',
      photo: null,
    },
    {
      id: 3,
      name: 'Alex Johnson',
      age: 14,
      grade: '8th Grade',
      deviceId: 'GPS003',
      status: 'inactive',
      parent: 'Lisa Johnson',
      emergencyContact: '+254700123458',
      photo: null,
    },
  ]);

  const [parents, setParents] = useState([
    {
      id: 1,
      name: 'Jane Doe',
      email: 'jane.doe@email.com',
      phone: '+254700123456',
      children: ['John Doe'],
      status: 'active',
    },
    {
      id: 2,
      name: 'Mike Wilson',
      email: 'mike.wilson@email.com',
      phone: '+254700123457',
      children: ['Sarah Wilson'],
      status: 'active',
    },
    {
      id: 3,
      name: 'Lisa Johnson',
      email: 'lisa.johnson@email.com',
      phone: '+254700123458',
      children: ['Alex Johnson'],
      status: 'inactive',
    },
  ]);

  const [devices, setDevices] = useState([
    {
      id: 'GPS001',
      assignedTo: 'John Doe',
      status: 'online',
      battery: 85,
      lastSeen: '2 minutes ago',
      location: 'School Zone',
    },
    {
      id: 'GPS002',
      assignedTo: 'Sarah Wilson',
      status: 'online',
      battery: 92,
      lastSeen: '5 minutes ago',
      location: 'Home Zone',
    },
    {
      id: 'GPS003',
      assignedTo: 'Alex Johnson',
      status: 'offline',
      battery: 0,
      lastSeen: '2 hours ago',
      location: 'Unknown',
    },
  ]);

  const tabs = [
    { key: 'children', label: 'Children', icon: 'account-child' },
    { key: 'parents', label: 'Parents', icon: 'account-group' },
    { key: 'devices', label: 'Devices', icon: 'cellphone' },
  ];

  const TabButton = ({ tab, isActive, onPress }) => (
    <TouchableOpacity
      style={[
        tw`flex-1 py-3 px-4 rounded-lg mr-2`,
        isActive ? tw`bg-blue-600` : tw`bg-gray-200`,
        isDarkMode && !isActive && tw`bg-gray-700`,
      ]}
      onPress={onPress}
    >
      <View style={tw`items-center`}>
        <Icon 
          name={tab.icon} 
          size={20} 
          color={isActive ? 'white' : (isDarkMode ? '#9ca3af' : '#6b7280')} 
        />
        <Text style={[
          tw`text-xs font-medium mt-1`,
          isActive ? tw`text-white` : (isDarkMode ? tw`text-gray-300` : tw`text-gray-700`)
        ]}>
          {tab.label}
        </Text>
      </View>
    </TouchableOpacity>
  );

  const ChildCard = ({ child }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-12 h-12 rounded-full bg-blue-100 items-center justify-center`,
            isDarkMode && tw`bg-blue-900`,
          ]}>
            <Icon name="account-child" size={24} color="#3b82f6" />
          </View>
          <View style={tw`ml-3`}>
            <Text style={[
              tw`text-lg font-semibold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              {child.name}
            </Text>
            <Text style={tw`text-sm text-gray-600`}>
              {child.age} years • {child.grade}
            </Text>
          </View>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          child.status === 'active' ? tw`bg-green-100` : tw`bg-red-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            child.status === 'active' ? tw`text-green-800` : tw`text-red-800`
          ]}>
            {child.status}
          </Text>
        </View>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <Text style={tw`text-sm text-gray-600`}>Device: {child.deviceId}</Text>
        <Text style={tw`text-sm text-gray-600`}>Parent: {child.parent}</Text>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-3`}>
        Emergency: {child.emergencyContact}
      </Text>
      
      <View style={tw`flex-row`}>
        <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
          <Text style={tw`text-white text-center font-medium`}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-2`}>
          <Text style={tw`text-white text-center font-medium`}>Remove</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const ParentCard = ({ parent }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-12 h-12 rounded-full bg-green-100 items-center justify-center`,
            isDarkMode && tw`bg-green-900`,
          ]}>
            <Icon name="account" size={24} color="#10b981" />
          </View>
          <View style={tw`ml-3`}>
            <Text style={[
              tw`text-lg font-semibold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              {parent.name}
            </Text>
            <Text style={tw`text-sm text-gray-600`}>{parent.email}</Text>
          </View>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          parent.status === 'active' ? tw`bg-green-100` : tw`bg-red-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            parent.status === 'active' ? tw`text-green-800` : tw`text-red-800`
          ]}>
            {parent.status}
          </Text>
        </View>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-2`}>Phone: {parent.phone}</Text>
      <Text style={tw`text-sm text-gray-600 mb-3`}>
        Children: {parent.children.join(', ')}
      </Text>
      
      <View style={tw`flex-row`}>
        <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
          <Text style={tw`text-white text-center font-medium`}>Edit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-2`}>
          <Text style={tw`text-white text-center font-medium`}>Remove</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const DeviceCard = ({ device }) => (
    <View style={[
      tw`bg-white rounded-lg p-4 mb-3`,
      isDarkMode && tw`bg-gray-800`,
      styles.cardShadow,
    ]}>
      <View style={tw`flex-row items-center justify-between mb-3`}>
        <View style={tw`flex-row items-center`}>
          <View style={[
            tw`w-12 h-12 rounded-full bg-purple-100 items-center justify-center`,
            isDarkMode && tw`bg-purple-900`,
          ]}>
            <Icon name="cellphone" size={24} color="#8b5cf6" />
          </View>
          <View style={tw`ml-3`}>
            <Text style={[
              tw`text-lg font-semibold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              {device.id}
            </Text>
            <Text style={tw`text-sm text-gray-600`}>
              Assigned to: {device.assignedTo}
            </Text>
          </View>
        </View>
        <View style={[
          tw`px-2 py-1 rounded-full`,
          device.status === 'online' ? tw`bg-green-100` : tw`bg-red-100`,
        ]}>
          <Text style={[
            tw`text-xs font-medium`,
            device.status === 'online' ? tw`text-green-800` : tw`text-red-800`
          ]}>
            {device.status}
          </Text>
        </View>
      </View>
      
      <View style={tw`flex-row items-center justify-between mb-2`}>
        <View style={tw`flex-row items-center`}>
          <Icon name="battery" size={16} color="#6b7280" />
          <Text style={tw`text-sm text-gray-600 ml-1`}>{device.battery}%</Text>
        </View>
        <Text style={tw`text-sm text-gray-600`}>Last seen: {device.lastSeen}</Text>
      </View>
      
      <Text style={tw`text-sm text-gray-600 mb-3`}>Location: {device.location}</Text>
      
      <View style={tw`flex-row`}>
        <TouchableOpacity style={tw`flex-1 bg-blue-600 rounded-lg py-2 mr-2`}>
          <Text style={tw`text-white text-center font-medium`}>Configure</Text>
        </TouchableOpacity>
        <TouchableOpacity style={tw`flex-1 bg-red-600 rounded-lg py-2`}>
          <Text style={tw`text-white text-center font-medium`}>Deactivate</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const AddModal = () => (
    <Modal
      visible={showAddModal}
      transparent
      animationType="slide"
      onRequestClose={() => setShowAddModal(false)}
    >
      <View style={styles.modalOverlay}>
        <View style={[
          tw`bg-white rounded-t-xl p-6`,
          isDarkMode && tw`bg-gray-800`,
          styles.modalContent,
        ]}>
          <View style={tw`flex-row items-center justify-between mb-4`}>
            <Text style={[
              tw`text-xl font-bold`,
              isDarkMode ? tw`text-white` : tw`text-gray-900`
            ]}>
              Add {modalType === 'child' ? 'Child' : modalType === 'parent' ? 'Parent' : 'Device'}
            </Text>
            <TouchableOpacity onPress={() => setShowAddModal(false)}>
              <Icon name="close" size={24} color={isDarkMode ? '#9ca3af' : '#6b7280'} />
            </TouchableOpacity>
          </View>
          
          <ScrollView showsVerticalScrollIndicator={false}>
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Name"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Email"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            <TextInput
              style={[
                tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
              ]}
              placeholder="Phone"
              placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
            />
            {modalType === 'child' && (
              <>
                <TextInput
                  style={[
                    tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                    isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
                  ]}
                  placeholder="Age"
                  placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
                />
                <TextInput
                  style={[
                    tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                    isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
                  ]}
                  placeholder="Grade"
                  placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
                />
              </>
            )}
            {modalType === 'device' && (
              <TextInput
                style={[
                  tw`border border-gray-300 rounded-lg px-4 py-3 mb-3`,
                  isDarkMode && tw`bg-gray-700 border-gray-600 text-white`,
                ]}
                placeholder="Device ID"
                placeholderTextColor={isDarkMode ? '#9ca3af' : '#6b7280'}
              />
            )}
          </ScrollView>
          
          <View style={tw`flex-row mt-4`}>
            <TouchableOpacity 
              style={tw`flex-1 bg-gray-300 rounded-lg py-3 mr-2`}
              onPress={() => setShowAddModal(false)}
            >
              <Text style={tw`text-center font-medium`}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity 
              style={tw`flex-1 bg-blue-600 rounded-lg py-3`}
              onPress={() => {
                setShowAddModal(false);
                Alert.alert('Success', `${modalType === 'child' ? 'Child' : modalType === 'parent' ? 'Parent' : 'Device'} added successfully!`);
              }}
            >
              <Text style={tw`text-white text-center font-medium`}>Add</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const renderContent = () => {
    switch (activeTab) {
      case 'children':
        return children.map(child => <ChildCard key={child.id} child={child} />);
      case 'parents':
        return parents.map(parent => <ParentCard key={parent.id} parent={parent} />);
      case 'devices':
        return devices.map(device => <DeviceCard key={device.id} device={device} />);
      default:
        return null;
    }
  };

  return (
    <View style={[
      tw`flex-1`,
      isDarkMode ? tw`bg-gray-900` : tw`bg-gray-50`
    ]}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />

      {/* Header */}
      <View style={tw`px-5 pt-12 pb-4`}>
        <Text style={[
          tw`text-3xl font-bold mb-2`,
          isDarkMode ? tw`text-white` : tw`text-gray-900`
        ]}>
          User Management
        </Text>
        <Text style={tw`text-gray-500 text-base`}>
          Manage children, parents & devices
        </Text>
      </View>

      {/* Tabs */}
      <View style={tw`px-5 mb-4`}>
        <View style={tw`flex-row`}>
          {tabs.map((tab) => (
            <TabButton
              key={tab.key}
              tab={tab}
              isActive={activeTab === tab.key}
              onPress={() => setActiveTab(tab.key)}
            />
          ))}
        </View>
      </View>

      {/* Add Button */}
      <View style={tw`px-5 mb-4`}>
        <TouchableOpacity
          style={tw`bg-blue-600 rounded-lg py-3 flex-row items-center justify-center`}
          onPress={() => {
            setModalType(activeTab === 'children' ? 'child' : activeTab === 'parents' ? 'parent' : 'device');
            setShowAddModal(true);
          }}
        >
          <Icon name="plus" size={20} color="white" />
          <Text style={tw`text-white font-medium ml-2`}>
            Add {activeTab === 'children' ? 'Child' : activeTab === 'parents' ? 'Parent' : 'Device'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Content */}
      <ScrollView style={tw`flex-1 px-5`} showsVerticalScrollIndicator={false}>
        {renderContent()}
      </ScrollView>

      <AddModal />
    </View>
  );
};

const styles = StyleSheet.create({
  cardShadow: {
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 3.84,
    elevation: 5,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    maxHeight: '80%',
  },
});

export default UserManagement; 