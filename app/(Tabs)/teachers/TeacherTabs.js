import React, { useState, useRef, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Modal, StyleSheet, Animated } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import Dashboard from './Dashboard';
import Assignments from './Assignments';
import Notifications from './Notifications';
import Classes from './Classes';
import ChatScreen from './ChatScreen';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import MaterialIcons from 'react-native-vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const MainTabs = ({ navigation }) => {
  const [modalVisible, setModalVisible] = useState(false);
  const [showHamburger, setShowHamburger] = useState(true);
  const [showChatIcon, setShowChatIcon] = useState(true);
  const hamburgerTimerRef = useRef(null);
  const chatIconTimerRef = useRef(null);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const chatIconFadeAnim = useRef(new Animated.Value(1)).current;

  const { isDarkMode, toggleTheme } = useTheme();

  // Hamburger icon timeout effect
  useEffect(() => {
    if (showHamburger && !modalVisible) {
      fadeAnim.setValue(1);
      clearTimeout(hamburgerTimerRef.current);
      hamburgerTimerRef.current = setTimeout(() => {
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 500,
          useNativeDriver: true,
        }).start(() => setShowHamburger(false));
      }, 3000);
    }
    return () => clearTimeout(hamburgerTimerRef.current);
  }, [showHamburger, modalVisible]);

  // Chat icon timeout effect
  useEffect(() => {
    if (showChatIcon) {
      chatIconFadeAnim.setValue(1);
      clearTimeout(chatIconTimerRef.current);
      chatIconTimerRef.current = setTimeout(() => {
        Animated.timing(chatIconFadeAnim, {
          toValue: 0.3,
          duration: 500,
          useNativeDriver: true,
        }).start();
      }, 3000);
    }
    return () => clearTimeout(chatIconTimerRef.current);
  }, [showChatIcon]);

  const handleTabPress = () => {
    setShowHamburger(true);
    setShowChatIcon(true);
    setModalVisible(false);
  };

  const handleChatPress = () => {
    setShowChatIcon(true);
    navigation.navigate('ChatScreen');
  };

  const styles = StyleSheet.create({
    hamburger: {
      position: 'absolute',
      top: 0, // Move to the very top
      right: 0, // Move to the very right
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 20,
      padding: 8,
      elevation: 5,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    chatIcon: {
      position: 'absolute',
      bottom: 80,
      right: 20,
      zIndex: 100,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 25,
      width: 50,
      height: 50,
      justifyContent: 'center',
      alignItems: 'center',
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
      marginTop: StatusBar.currentHeight + 20,
      marginRight: 20,
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderRadius: 10,
      padding: 16,
      elevation: 10,
      borderWidth: isDarkMode ? 1 : 0,
      borderColor: isDarkMode ? '#444' : 'transparent',
    },
    modalIcon: {
      marginVertical: 12,
    },
  });

  return (
    <>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={isDarkMode ? '#181A20' : '#ffffff'}
      />

      {/* Floating Hamburger Menu */}
      {showHamburger && (
        <Animated.View style={[styles.hamburger, { opacity: fadeAnim }]}>
          <TouchableOpacity onPress={() => setModalVisible(true)}>
            <Icon name="menu" size={28} color={isDarkMode ? "#0984e3" : "#037f8c"} />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* Floating Chat Icon */}
      <Animated.View style={[styles.chatIcon, { opacity: chatIconFadeAnim }]}>
        <TouchableOpacity onPress={handleChatPress}>
          <Icon name="robot" size={26} color={isDarkMode ? "#0984e3" : "#037f8c"} />
        </TouchableOpacity>
      </Animated.View>

      {/* Settings Modal */}
      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity 
          style={styles.modalOverlay} 
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <View style={styles.modalContent}>
            <TouchableOpacity onPress={toggleTheme}>
              <Icon
                name="theme-light-dark"
                size={26}
                color={isDarkMode ? "#0984e3" : "#037f8c"}
                style={styles.modalIcon}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => alert('Settings coming soon')}>
              <Icon
                name="cog"
                size={26}
                color={isDarkMode ? "#0984e3" : "#037f8c"}
                style={styles.modalIcon}
              />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => alert('Profile coming soon')}>
              <Icon
                name="account"
                size={26}
                color={isDarkMode ? "#0984e3" : "#037f8c"}
                style={styles.modalIcon}
              />
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: isDarkMode ? '#23262F' : '#fff',
            borderTopColor: isDarkMode ? '#181A20' : '#eee',
            height: 60,
            paddingBottom: 5,
          },
          tabBarIcon: ({ focused, color, size }) => {
            const icons = {
              Home: focused ? 'view-dashboard' : 'view-dashboard-outline',
              Assignments: focused ? 'book-edit' : 'book-edit-outline',
              Classes: focused ? 'account-group' : 'account-group-outline',
              Notifications: focused ? 'bell' : 'bell-outline',
            };
            return (
              <Icon name={icons[route.name]} size={size} color={color} />
            );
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

const TeacherTabs = () => {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }}>
      <Stack.Screen name="Main" component={MainTabs} />
      <Stack.Screen name="ChatScreen" component={ChatScreen} />
    </Stack.Navigator>
  );
};

export default TeacherTabs;