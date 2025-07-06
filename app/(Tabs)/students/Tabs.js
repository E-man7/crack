import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createStackNavigator } from '@react-navigation/stack';
import { Ionicons } from '@expo/vector-icons';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Home from './Home';
import Progress from './Progress';
import Assignments from './Assignments';
import Fee from './Fee';
import Others from './Others';
import Notifications from './Notifications';
import TripMonitorScreen from './TripMonitorScreen';
import Profile from '../../Profile'; // Adjust path if needed
import { useTheme } from '../../ThemeContext';

const Tab = createBottomTabNavigator();
const Stack = createStackNavigator();

const TabNavigator = ({ navigation }) => {
  const { isDarkMode, toggleTheme } = useTheme();

  // Hamburger menu state and animation
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const hamburgerTimerRef = useRef(null);

  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1);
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

  // Hamburger and modal styles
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
                closeModal();
                navigation.navigate('Profile');
              }}
            />
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          tabBarIcon: ({ focused, color, size }) => {
            let iconName;
            if (route.name === 'Home') iconName = focused ? 'home' : 'home-outline';
            if (route.name === 'Progress') iconName = focused ? 'trending-up' : 'trending-up-outline';
            if (route.name === 'Assignments') iconName = focused ? 'book' : 'book-outline';
            if (route.name === 'Fee') iconName = focused ? 'wallet' : 'wallet-outline';
            if (route.name === 'Notifications') iconName = focused ? 'notifications' : 'notifications-outline';
            if (route.name === 'Others') iconName = focused ? 'ellipsis-horizontal' : 'ellipsis-horizontal-outline';
            return <Ionicons name={iconName} size={size} color={color} />;
          },
          tabBarActiveTintColor: isDarkMode ? '#0984e3' : '#037f8c',
          tabBarInactiveTintColor: isDarkMode ? '#BBB' : 'gray',
          tabBarLabelStyle: {
            fontSize: 14,
            fontWeight: 'bold',
          },
          tabBarStyle: {
            height: 60,
            justifyContent: 'center',
            backgroundColor: isDarkMode ? '#23262F' : '#fff',
            borderTopColor: isDarkMode ? '#181A20' : '#eee',
          },
          tabBarLabelPosition: 'below-icon',
          headerShown: false,
        })}
        screenListeners={{
          tabPress: handleTabPress,
        }}
      >
        <Tab.Screen name="Home" component={Home} />
        <Tab.Screen name="Progress" component={Progress} />
        <Tab.Screen name="Assignments" component={Assignments} />
        <Tab.Screen name="Fee" component={Fee} />
        <Tab.Screen name="Notifications" component={Notifications} />
        <Tab.Screen name="Others" component={Others} />
      </Tab.Navigator>
    </>
  );
};

const Tabs = ({ navigation }) => {
  return (
    <Stack.Navigator>
      <Stack.Screen
        name="Main"
        options={{ headerShown: false }}
      >
        {props => <TabNavigator {...props} />}
      </Stack.Screen>
      <Stack.Screen 
        name="TripMonitor" 
        component={TripMonitorScreen} 
        options={{ 
          title: 'Trip Monitor',
          headerTitleAlign: 'center',
          headerBackTitle: 'Back',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      />
      <Stack.Screen
        name="Profile"
        component={Profile}
        options={{
          title: 'Profile',
          headerTitleAlign: 'center',
          headerBackTitle: 'Back',
          headerTitleStyle: {
            fontWeight: 'bold',
          },
        }}
      />
    </Stack.Navigator>
  );
};

export default Tabs;