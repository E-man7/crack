import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Dashboard from './Dashboard';
import Assignments from './Assignments';
import Notifications from './Notifications';
import Classes from './Classes';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme

const Tab = createBottomTabNavigator();

const TeacherTabs = ({ navigation, userId }) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const timerRef = useRef(null);
  const hamburgerTimerRef = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // Use theme from context
  const { isDarkMode, toggleTheme } = useTheme();

  // Only fade out hamburger when modal is NOT open
  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1); // Reset opacity
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
      hamburgerTimerRef.current = setTimeout(() => {
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }).start(() => setShowHamburger(false));
      }, 3000);
    }
    if (modalVisible) {
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
      fadeAnim.setValue(1);
    }
    return () => {
      if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
    };
  }, [showHamburger, fadeAnim, modalVisible]);

  const handleTabPress = () => {
    setShowHamburger(true);
    closeModal();
  };

  const openModal = () => {
    setModalVisible(true);
    if (hamburgerTimerRef.current) clearTimeout(hamburgerTimerRef.current);
    fadeAnim.setValue(1);
    setShowHamburger(true);
  };

  const closeModal = () => {
    setModalVisible(false);
    setShowHamburger(true);
  };

  // Dynamic styles based on theme
  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: 0,
      right: 0,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 4,
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: isDarkMode ? 'rgba(24,26,32,0.4)' : 'rgba(0,0,0,0.2)',
      justifyContent: 'flex-start',
      alignItems: 'flex-end',
    },
    modalContent: {
      marginTop: 60,
      marginRight: 20,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 10,
      padding: 16,
      flexDirection: 'column',
      elevation: 10,
      alignItems: 'center',
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    modalIcon: {
      marginVertical: 10,
    },
  });

  return (
    <>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />
      {/* Hamburger Icon with fade animation */}
      {showHamburger && (
        <Animated.View style={[styles.hamburger, { opacity: fadeAnim }]}>
          <TouchableOpacity onPress={openModal}>
            <Icon name="menu" size={32} color={isDarkMode ? "#49AAAE" : "#037f8c"} />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Modal for actions */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <TouchableOpacity style={styles.modalOverlay} onPress={closeModal}>
          <View style={styles.modalContent}>
            <Icon
              name="theme-light-dark"
              size={28}
              color={isDarkMode ? "#49AAAE" : "#037f8c"}
              style={styles.modalIcon}
              onPress={toggleTheme}
            />
            <Icon
              name="cog"
              size={28}
              color={isDarkMode ? "#49AAAE" : "#037f8c"}
              style={styles.modalIcon}
              onPress={() => {
                alert('Open Settings');
              }}
            />
            <Icon
              name="account"
              size={28}
              color={isDarkMode ? "#49AAAE" : "#037f8c"}
              style={styles.modalIcon}
              onPress={() => {
                alert('Profile');
              }}
            />
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: isDarkMode ? '#23262F' : '#fff',
            borderTopColor: isDarkMode ? '#181A20' : '#eee',
          },
          tabBarIcon: ({ focused, color, size }) => {
            if (route.name === 'Home') {
              return (
                <Icon
                  name={focused ? 'view-dashboard' : 'view-dashboard-outline'}
                  size={size}
                  color={color}
                />
              );
            } else if (route.name === 'Assignments') {
              return (
                <Icon
                  name={focused ? 'book-edit' : 'book-edit-outline'}
                  size={size}
                  color={color}
                />
              );
            } else if (route.name === 'Notifications') {
              return (
                <MaterialIcons
                  name={focused ? 'notifications' : 'notifications-none'}
                  size={size}
                  color={color}
                />
              );
            } else if (route.name === 'Classes') {
              return (
                <Icon
                  name={focused ? 'account-group' : 'account-group-outline'}
                  size={size}
                  color={color}
                />
              );
            }
          },
          tabBarActiveTintColor: isDarkMode ? '#0984e3' : '#037f8c',
          tabBarInactiveTintColor: isDarkMode ? '#BBB' : 'gray',
        })}
        screenListeners={{
          tabPress: handleTabPress,
        }}
      >
        <Tab.Screen name="Home" component={Dashboard} />
        <Tab.Screen name="Classes" component={Classes} />
        <Tab.Screen name="Assignments" component={Assignments} />
        <Tab.Screen name="Notifications" component={Notifications} />
      </Tab.Navigator>
    </>
  );
};

export default TeacherTabs;