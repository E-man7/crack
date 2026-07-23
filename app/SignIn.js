import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TextInput, TouchableOpacity, StatusBar, Alert, Platform, Image, ActivityIndicator, StyleSheet, ScrollView, Dimensions } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { useNavigation } from '@react-navigation/native';
import tw from 'twrnc';
import supabase from './supabase';
import * as Device from 'expo-device';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

const SignIn = () => {
  const [selectedSchool, setSelectedSchool] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [adm_no, setAdmNo] = useState('');
  const [tsc_number, setTscNumber] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [schools, setSchools] = useState([]);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [admid, setAdmid] = useState('');
  const [loadingSchools, setLoadingSchools] = useState(true);
  const navigation = useNavigation();

  const window = Dimensions.get('window');
  const contentRef = useRef(null);
  const [contentHeight, setContentHeight] = useState(0);

  useEffect(() => {
    const fetchSchools = async () => {
      try {
        const { data, error } = await supabase
          .from('schools')
          .select('id, school_name');
        if (error) throw error;

        const schoolList = Array.isArray(data) ? data : [];
        const sortedSchools = schoolList.sort((a, b) =>
          (a.school_name || '').localeCompare(b.school_name || '')
        );
        setSchools(sortedSchools);
      } catch (err) {
        console.error('Failed to fetch schools:', err);
      } finally {
        setLoadingSchools(false);
      }
    };
    fetchSchools();
  }, []);

  // Fetch available roles when school is selected
  useEffect(() => {
    const fetchRoles = async () => {
      if (!selectedSchool) {
        setAvailableRoles([]);
        setSelectedRole('');
        return;
      }


      // Only show Parent, Teacher, Admin (no admin name/role details)
      const roles = [
        { label: 'Parent', value: 'parent' },
        { label: 'Teacher', value: 'teacher' },
        { label: 'Admin', value: 'admin' }
      ];
      setAvailableRoles(roles);

      if (selectedRole && !roles.some(r => r.value === selectedRole)) {
        setSelectedRole('');
      }
    };

    fetchRoles();
  }, [selectedSchool]);

  // Measure content height after render
  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.measure((fx, fy, width, height, px, py) => {
        setContentHeight(height);
      });
    }
  }, []);

  // Auto-focus school picker on web
  useEffect(() => {
    if (Platform.OS === 'web') {
      const firstInput = document.querySelector('select[data-cy="school-select"]');
      if (firstInput) firstInput.focus();
    }
  }, []);

  const trackDeviceAndSession = async (userId, refreshToken) => {
    try {
      const deviceId = Device.osBuildId || `${Device.modelId}-${Math.random().toString(36).substring(2, 10)}`;
      const deviceName = Device.modelName || `${Device.brand} ${Device.model}`;
      const deviceType = Device.osName || Platform.OS;

      const { data: existingDevice, error: fetchError } = await supabase
        .from('user_devices')
        .select('*')
        .eq('user_id', userId)
        .eq('device_id', deviceId)
        .single();

      if (fetchError && fetchError.code !== 'PGRST116') {
        console.error('Error checking device:', fetchError);
        return;
      }

      if (existingDevice) {
        await supabase
          .from('user_devices')
          .update({
            refresh_token: refreshToken,
            last_login: new Date().toISOString(),
            device_name: deviceName,
            device_type: deviceType
          })
          .eq('id', existingDevice.id);
      } else {
        await enforceDeviceLimit(userId, async () => {
          await supabase
            .from('user_devices')
            .insert({
              user_id: userId,
              device_id: deviceId,
              device_name: deviceName,
              device_type: deviceType,
              refresh_token: refreshToken,
            });
        });
      }
    } catch (error) {
      console.error('Device tracking error:', error);
    }
  };

  const enforceDeviceLimit = async (userId, insertCallback) => {
    const { data: existingDevices, error } = await supabase
      .from('user_devices')
      .select('id, created_at')
      .eq('user_id', userId);

    if (error) {
      console.error('Error fetching devices:', error);
      return;
    }

    const MAX_DEVICES = 4;
    if (existingDevices && existingDevices.length >= MAX_DEVICES) {
      const sorted = [...existingDevices].sort((a, b) => 
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
      await supabase
        .from('user_devices')
        .delete()
        .eq('id', sorted[0].id);
    }

    await insertCallback();
  };

  const handleSignIn = async () => {
    if (!selectedSchool || !password || !selectedRole) {
      Alert.alert('Error', 'All fields are required');
      return;
    }

    // Handle admin role
    if (selectedRole === 'admin') {
      if (!admid) {
        Alert.alert('Error', 'Admin ID is required');
        return;
      }
      try {
        // Get school id
        const { data: schoolData } = await supabase
          .from('schools')
          .select('id')
          .eq('school_name', selectedSchool)
          .maybeSingle();

        if (!schoolData) {
          Alert.alert('Error', 'School not found.');
          return;
        }

        // Find admin_roles for this school and admid
        const { data: adminRole, error: adminError } = await supabase
          .from('admin_roles')
          .select('role')
          .eq('school_id', schoolData.id)
          .eq('admid', admid)
          .maybeSingle();

        if (adminError || !adminRole || !adminRole.role) {
          Alert.alert('Error', 'Admin role not found for this school and admid.');
          return;
        }

        // Redirect based on role
        if (adminRole.role.toLowerCase() === 'transport manager') {
          Alert.alert('Success', 'Transport Manager login!');
          navigation.replace('TransportTabs');
        } else {
          Alert.alert('Success', 'Admin login!');
          navigation.replace('AdminTabs');
        }
      } catch (err) {
        Alert.alert('Error', 'Failed to verify admin role.');
      }
      return;
    }

    if (selectedRole === 'parent' && !adm_no) {
      Alert.alert('Error', 'Admission number is required');
      return;
    }
    if (selectedRole === 'teacher' && !tsc_number) {
      Alert.alert('Error', 'TSC number is required');
      return;
    }
    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      let userData, userError, email;

      if (selectedRole === 'teacher') {
        // Find user by tsc_number, school, and role
        const { data: userRow, error: userRowError } = await supabase
          .from('users')
          .select('id, email')
          .eq('tsc_number', tsc_number)
          .eq('school', selectedSchool)
          .eq('role', selectedRole)
          .maybeSingle();

        if (userRowError && userRowError.code !== 'PGRST116') throw userRowError;
        if (!userRow) {
          Alert.alert('Error', 'Invalid credentials. Check your details and try again.');
          return;
        }

        userData = userRow;
      } else if (selectedRole === 'parent') {
        // Parent logic
        const { data: parentData, error: parentError } = await supabase
          .from('users')
          .select('id, email')
          .eq('adm_no', adm_no)
          .eq('school', selectedSchool)
          .eq('role', selectedRole)
          .maybeSingle();

        if (parentError && parentError.code !== 'PGRST116') throw parentError;
        if (!parentData) {
          Alert.alert('Error', 'Invalid credentials. Check your details and try again.');
          return;
        }

        userData = parentData;
      }

      // Sign in with email/password
      const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
        email: userData.email,
        password,
      });

      if (signInError) throw signInError;

      if (authData.session) {
        await trackDeviceAndSession(
          authData.user.id,
          authData.session.refresh_token
        );
      }

      Alert.alert('Success', 'Signed in successfully!');

      if (selectedRole === 'teacher') {
        navigation.replace('TeacherTabs');
      } else if (selectedRole.startsWith('admin:')) {
        navigation.replace('AdminTabs');
      } else {
        navigation.replace('Home', { userRole: selectedRole });
      }

    } catch (error) {
      Alert.alert('Error', error.message || 'Failed to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Calculate whether we need to center or top-align
  const shouldCenter = contentHeight < window.height - 80;

  // --- Web: native scroll container with animated gradient ---
  const webContainerStyle = {
    height: '100vh',
    overflowY: 'auto',
    WebkitOverflowScrolling: 'touch',
    padding: 20,
    boxSizing: 'border-box',
    background: 'linear-gradient(135deg, #111827 0%, #1f2937 50%, #111827 100%)',
    backgroundSize: '200% 200%',
  };

  const optionStyle = {
    backgroundColor: '#fff',
    color: '#111827',
  };

  return (
    Platform.OS === 'web' ? (
      <View style={webContainerStyle}>
        {/* Only show StatusBar on native platforms */}
        {Platform.OS !== 'web' && (
          <StatusBar backgroundColor="black" barStyle="light-content" />
        )}

        {/* Animated Logo */}
        <Animated.View
          entering={FadeIn.duration(800)}
          exiting={FadeOut}
          style={[
            tw`items-center`,
            Platform.OS === 'web' ? { marginBottom: 8, marginTop: 40 } : { marginBottom: 24, marginTop: 40 }
          ]}
        >
          <Image
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png' }}
            style={[
              styles.logo,
              Platform.OS === 'web' && { width: 180, height: 180, marginBottom: 12 }
            ]}
          />
        </Animated.View>

        {/* Title and Subtitle */}
        <Text
          style={[
            tw`text-4xl font-bold text-white mb-2 text-center`,
            Platform.OS === 'web' && { fontSize: 32, marginBottom: 4 }
          ]}
        >
          Sign In
        </Text>
        <Text
          style={[
            tw`text-lg text-gray-300 mb-6 text-center`,
            Platform.OS === 'web' && { fontSize: 18, marginBottom: 16 }
          ]}
        >
          Welcome back to L-Track
        </Text>

        <View style={{ height: 32 }} />

        {/* Floating Form Container */}
        <Animated.View
          ref={contentRef}
          entering={FadeIn.delay(200).duration(600)}
          style={[
            tw`rounded-2xl`,
            styles.shadow,
            styles.floatingForm,
            shouldCenter
              ? { alignSelf: 'center', justifyContent: 'center', marginTop: 'auto', marginBottom: 'auto' }
              : { alignSelf: 'stretch', marginTop: 0 },
            Platform.OS === 'web'
              ? [
                  styles.glassContainer,
                  {
                    maxWidth: 380,
                    width: '100%',
                    marginBottom: 0,
                    padding: 28,
                    alignItems: 'center',
                    boxSizing: 'border-box',
                    alignSelf: 'center',
                  }
                ]
              : [tw`w-full bg-white p-6 mb-4`]
          ]}
        >
          {/* School Picker */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            School
          </Text>
          {Platform.OS === 'web' ? (
            <select
              data-cy="school-select"
              value={selectedSchool}
              onChange={(e) => setSelectedSchool(e.target.value)}
              style={{
                ...styles.glassSelect,
                marginBottom: 16,
                width: '100%',
                maxWidth: 320,
                display: 'block',
                color: '#111827',
              }}
            >
              <option value="" style={optionStyle}>
                {loadingSchools ? 'Loading schools...' : 'Select School'}
              </option>
              {schools.map((school, idx) => (
                <option key={idx} value={school.school_name} style={optionStyle}>
                  {school.school_name}
                </option>
              ))}
            </select>
          ) : (
            <View style={tw`w-full border border-gray-300 rounded-full mb-5 bg-white overflow-hidden`}>
              <Picker
                selectedValue={selectedSchool}
                onValueChange={setSelectedSchool}
                style={tw`h-14 text-gray-900 text-base`}
                dropdownIconColor="#6b7280"
                dropdownIconRippleColor="#3b82f6"
                mode="dropdown"
                testID="school-select"
              >
                <Picker.Item label="Select School" value="" />
                {schools.map((school, idx) => (
                  <Picker.Item key={idx} label={school.school_name} value={school.school_name} />
                ))}
              </Picker>
            </View>
          )}

          {/* Role Picker - Updated to show dynamic roles */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            Select Role
          </Text>
          {Platform.OS === 'web' ? (
            <select
              data-cy="role-select"
              placeholder="Select Role"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
              style={{
                ...styles.glassSelect,
                marginBottom: 16,
                width: '100%',
                maxWidth: 320,
                display: 'block',
                color: '#111827',
              }}
              disabled={!selectedSchool}
            >
              <option value="" style={optionStyle}>Select Role</option>
              {availableRoles.map((role, idx) => (
                <option key={idx} value={role.value} style={optionStyle}>
                  {role.label}
                </option>
              ))}
            </select>
          ) : (
            <View style={tw`w-full border border-gray-300 rounded-full mb-5 bg-white overflow-hidden`}>
              <Picker
                selectedValue={selectedRole}
                onValueChange={setSelectedRole}
                style={tw`h-14 text-gray-900 text-base`}
                dropdownIconColor="#6b7280"
                dropdownIconRippleColor="#3b82f6"
                mode="dropdown"
                testID="role-select"
                enabled={!!selectedSchool}
              >
                <Picker.Item label="Select Role" value="" />
                {availableRoles.map((role, idx) => (
                  <Picker.Item key={idx} label={role.label} value={role.value} />
                ))}
              </Picker>
            </View>
          )}

          {/* Admission Number Input (for Parents) */}
          {selectedRole === 'parent' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                Admission Number
              </Text>
              <TextInput
                data-cy="adm-no-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter Admission Number"
                value={adm_no}
                onChangeText={setAdmNo}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* TSC Number Input (for Teachers) */}
          {selectedRole === 'teacher' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                TSC Number
              </Text>
              <TextInput
                data-cy="tsc-number-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter TSC Number"
                value={tsc_number}
                onChangeText={setTscNumber}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* Admin ID Input (for Admins) */}
          {selectedRole === 'admin' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                Admin ID
              </Text>
              <TextInput
                data-cy="admid-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter Admin ID"
                value={admid}
                onChangeText={setAdmid}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* Password Input */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            Password *
          </Text>
          <View
            style={[
              tw`w-full border border-gray-300 rounded-full flex-row items-center mb-2 bg-white`,
              Platform.OS === 'web' && {
                maxWidth: 320,
                marginBottom: 12,
                backgroundColor: 'rgba(255,255,255,0.85)',
              }
            ]}
          >
            <TextInput
              data-cy="password-input"
              style={[
                tw`flex-1 px-5 py-4 text-base text-gray-900`,
                Platform.OS === 'web' && { backgroundColor: 'transparent' }
              ]}
              placeholder={password ? '' : 'Enter Password *'}
              secureTextEntry={!passwordVisible}
              value={password}
              onChangeText={setPassword}
              placeholderTextColor="#9ca3af"
            />
            <TouchableOpacity
              onPress={() => setPasswordVisible(!passwordVisible)}
              style={{ paddingHorizontal: 16, paddingVertical: 8 }}
            >
              <Ionicons
                name={passwordVisible ? 'eye-off' : 'eye'}
                size={22}
                color="#2563eb"
              />
            </TouchableOpacity>
          </View>

          {/* Forgot Password Link */}
          <TouchableOpacity
            style={[
              tw`w-full items-end mb-6`,
              Platform.OS === 'web' && { maxWidth: 320, marginBottom: 18 }
            ]}
            onPress={() => navigation.navigate('ForgotPassword')}
          >
            <Text style={tw`text-blue-600 font-bold`}>Forgot Password?</Text>
          </TouchableOpacity>

          {/* Sign In Button */}
          <TouchableOpacity
            data-cy="sign-in-btn"
            style={[
              Platform.OS === 'web'
                ? [styles.glassButton, isSubmitting && styles.glassButtonDisabled, { maxWidth: 320, marginBottom: 0 }]
                : [tw`w-full bg-blue-600 rounded-full py-4 mb-4`, isSubmitting && tw`opacity-50`]
            ]}
            onPress={handleSignIn}
            disabled={isSubmitting || !selectedSchool}
          >
            {isSubmitting ? (
              <ActivityIndicator color="white" size="large" />
            ) : (
              <Text style={[
                tw`text-white text-center text-lg font-bold`,
                Platform.OS === 'web' && { userSelect: 'none' }
              ]}>
                Sign In
              </Text>
            )}
          </TouchableOpacity>
        </Animated.View>

        {/* Sign Up Link */}
        <Text
          accessibilityRole="link"
          href="#"
          style={[
            tw`text-base text-gray-300 mt-8 text-center`,
            { marginTop: 18 },
          ]}
        >
          Don't have an account?{' '}
          <Text
            accessibilityRole="link"
            href="#"
            onPress={() => {
              if (Platform.OS === 'web' && typeof window.scrollTo === 'function') {
                window.scrollTo(0, 0);
              }
              navigation.navigate('SignUp');
            }}
            style={tw`text-blue-400 font-bold`}
          >
            Sign Up
          </Text>
        </Text>
        <View style={{
          height: 40,
          backgroundColor: '#111827',
          width: '100%'
        }} />
      </View>
    ) : (
      <ScrollView
        contentContainerStyle={[
          tw`px-5 bg-gray-900`,
          Platform.OS === 'web' && {
            paddingHorizontal: 'auto',
            flexGrow: 1,
            minWidth: '100%',
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEnabled={true}
        bounces={true}
        alwaysBounceVertical={true}
      >
        {/* Only show StatusBar on native platforms */}
        {Platform.OS !== 'web' && (
          <StatusBar backgroundColor="black" barStyle="light-content" />
        )}

        {/* Animated Logo */}
        <Animated.View
          entering={FadeIn.duration(800)}
          exiting={FadeOut}
          style={[
            tw`items-center`,
            Platform.OS === 'web' ? { marginBottom: 8, marginTop: 40 } : { marginBottom: 24, marginTop: 40 }
          ]}
        >
          <Image
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png' }}
            style={[
              styles.logo,
              Platform.OS === 'web' && { width: 180, height: 180, marginBottom: 12 }
            ]}
          />
        </Animated.View>

        {/* Title and Subtitle */}
        <Text
          style={[
            tw`text-4xl font-bold text-white mb-2 text-center`,
            Platform.OS === 'web' && { fontSize: 32, marginBottom: 4 }
          ]}
        >
          Sign In
        </Text>
        <Text
          style={[
            tw`text-lg text-gray-300 mb-6 text-center`,
            Platform.OS === 'web' && { fontSize: 18, marginBottom: 16 }
          ]}
        >
          Welcome back to L-Track
        </Text>

        <View style={Platform.OS === 'web' ? { height: 32 } : { height: 26 }} />

        {/* Floating Form Container */}
        <Animated.View
          ref={contentRef}
          entering={FadeIn.delay(200).duration(600)}
          style={[
            tw`rounded-2xl`,
            styles.shadow,
            styles.floatingForm,
            shouldCenter
              ? { alignSelf: 'center', justifyContent: 'center', marginTop: 'auto', marginBottom: 'auto' }
              : { alignSelf: 'stretch', marginTop: 0 },
            Platform.OS === 'web'
              ? [
                  styles.glassContainer,
                  {
                    maxWidth: 380,
                    width: '100%',
                    marginBottom: 0,
                    padding: 28,
                    alignItems: 'center',
                    boxSizing: 'border-box',
                    alignSelf: 'center',
                  }
                ]
              : [tw`w-full bg-white p-6 mb-4`]
          ]}
        >
          {/* School Picker */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            School
          </Text>
          {Platform.OS === 'web' ? (
            <select
              data-cy="school-select"
              value={selectedSchool}
              onChange={(e) => setSelectedSchool(e.target.value)}
              style={{
                ...styles.glassSelect,
                marginBottom: 16,
                width: '100%',
                maxWidth: 320,
                display: 'block',
                color: '#111827',
              }}
            >
              <option value="" style={optionStyle}>
                {loadingSchools ? 'Loading schools...' : 'Select School'}
              </option>
              {schools.map((school, idx) => (
                <option key={idx} value={school.school_name} style={optionStyle}>
                  {school.school_name}
                </option>
              ))}
            </select>
          ) : (
            <View style={tw`w-full border border-gray-300 rounded-full mb-5 bg-white overflow-hidden`}>
              <Picker
                selectedValue={selectedSchool}
                onValueChange={setSelectedSchool}
                style={tw`h-14 text-gray-900 text-base`}
                dropdownIconColor="#6b7280"
                dropdownIconRippleColor="#3b82f6"
                mode="dropdown"
                testID="school-select"
              >
                <Picker.Item label="Select School" value="" />
                {schools.map((school, idx) => (
                  <Picker.Item key={idx} label={school.school_name} value={school.school_name} />
                ))}
              </Picker>
            </View>
          )}

          {/* Role Picker - Updated to show dynamic roles */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            Select Role
          </Text>
          {Platform.OS === 'web' ? (
            <select
              data-cy="role-select"
              placeholder="Select Role"
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value)}
              style={{
                ...styles.glassSelect,
                marginBottom: 16,
                width: '100%',
                maxWidth: 320,
                display: 'block',
                color: '#111827',
              }}
              disabled={!selectedSchool}
            >
              <option value="" style={optionStyle}>Select Role</option>
              {availableRoles.map((role, idx) => (
                <option key={idx} value={role.value} style={optionStyle}>
                  {role.label}
                </option>
              ))}
            </select>
          ) : (
            <View style={tw`w-full border border-gray-300 rounded-full mb-5 bg-white overflow-hidden`}>
              <Picker
                selectedValue={selectedRole}
                onValueChange={setSelectedRole}
                style={tw`h-14 text-gray-900 text-base`}
                dropdownIconColor="#6b7280"
                dropdownIconRippleColor="#3b82f6"
                mode="dropdown"
                testID="role-select"
                enabled={!!selectedSchool}
              >
                <Picker.Item label="Select Role" value="" />
                {availableRoles.map((role, idx) => (
                  <Picker.Item key={idx} label={role.label} value={role.value} />
                ))}
              </Picker>
            </View>
          )}

          {/* Admission Number Input (for Parents) */}
          {selectedRole === 'parent' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                Admission Number
              </Text>
              <TextInput
                data-cy="adm-no-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter Admission Number"
                value={adm_no}
                onChangeText={setAdmNo}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* TSC Number Input (for Teachers) */}
          {selectedRole === 'teacher' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                TSC Number
              </Text>
              <TextInput
                data-cy="tsc-number-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter TSC Number"
                value={tsc_number}
                onChangeText={setTscNumber}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* Admin ID Input (for Admins) */}
          {selectedRole === 'admin' && (
            <>
              <Text
                style={[
                  tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                  Platform.OS === 'web' && { marginLeft: 0 }
                ]}
              >
                Admin ID
              </Text>
              <TextInput
                data-cy="admid-input"
                style={[
                  tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                  Platform.OS === 'web' && {
                    maxWidth: 320,
                    marginBottom: 16,
                    backgroundColor: 'rgba(255,255,255,0.85)',
                  }
                ]}
                placeholder="Enter Admin ID"
                value={admid}
                onChangeText={setAdmid}
                placeholderTextColor="#9ca3af"
              />
            </>
          )}

          {/* Password Input */}
          <Text
            style={[
              tw`text-gray-700 self-start mb-2 ml-1 text-base`,
              Platform.OS === 'web' && { marginLeft: 0 }
            ]}
          >
            Password *
          </Text>
          <View
            style={[
              tw`w-full border border-gray-300 rounded-full flex-row items-center mb-2 bg-white`,
              Platform.OS === 'web' && {
                maxWidth: 320,
                marginBottom: 12,
                backgroundColor: 'rgba(255,255,255,0.85)',
              }
            ]}
          >
            <TextInput
              data-cy="password-input"
              style={[
                tw`flex-1 px-5 py-4 text-base text-gray-900`,
                Platform.OS === 'web' && { backgroundColor: 'transparent' }
              ]}
              placeholder={password ? '' : 'Enter Password *'}
              secureTextEntry={!passwordVisible}
              value={password}
              onChangeText={setPassword}
              placeholderTextColor="#9ca3af"
            />
            <TouchableOpacity
              onPress={() => setPasswordVisible(!passwordVisible)}
              style={{ paddingHorizontal: 16, paddingVertical: 8 }}
            >
              <Ionicons
                name={passwordVisible ? 'eye-off' : 'eye'}
                size={22}
                color="#2563eb"
              />
            </TouchableOpacity>
          </View>

          {/* Forgot Password Link */}
          <TouchableOpacity
            style={[
              tw`w-full items-end mb-6`,
              Platform.OS === 'web' && { maxWidth: 320, marginBottom: 18 }
            ]}
            onPress={() => navigation.navigate('ForgotPassword')}
          >
            <Text style={tw`text-blue-600 font-bold`}>Forgot Password?</Text>
          </TouchableOpacity>

          {/* Sign In Button */}
          <TouchableOpacity
            data-cy="sign-in-btn"
            style={[
              Platform.OS === 'web'
                ? [styles.glassButton, isSubmitting && styles.glassButtonDisabled, { maxWidth: 320, marginBottom: 0 }]
                : [tw`w-full bg-blue-600 rounded-full py-4 mb-4`, isSubmitting && tw`opacity-50`]
            ]}
            onPress={handleSignIn}
            disabled={isSubmitting || !selectedSchool}
          >
            {isSubmitting ? (
              <ActivityIndicator color="white" size="large" />
            ) : (
              <Text style={[
                tw`text-white text-center text-lg font-bold`,
                Platform.OS === 'web' && { userSelect: 'none' }
              ]}>
                Sign In
              </Text>
            )}
          </TouchableOpacity>
        </Animated.View>

        {/* Sign Up Link */}
        <Text
          style={[
            tw`text-base text-gray-300 mt-8 text-center`,
            Platform.OS === 'web' && { marginTop: 18 },
          ]}
        >
          Don't have an account?{' '}
          <Text
            onPress={() => navigation.navigate('SignUp')}
            style={tw`text-blue-400 font-bold`}
          >
            Sign Up
          </Text>
        </Text>
        <View style={{ height: 180, backgroundColor: '#111827', width: '100%' }} />
      </ScrollView>
    )
  );
};

const styles = StyleSheet.create({
  logo: {
    width: 250,         
    height: 250,          
    marginBottom: 24,
    marginTop: 40,
  },
  floatingForm: {
    marginTop: -30,
    elevation: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.25,
    shadowRadius: 24,
  },
  glassContainer: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 24,
    padding: 24,
    marginBottom: 16,
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    boxShadow: '0 8px 32px 0 rgba(31, 38, 135, 0.37)',
  },
  glassSelect: {
    width: '100%',
    height: 56,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    marginBottom: 20,
    paddingLeft: 20,
    fontSize: 16,
    color: '#111827',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    backdropFilter: 'blur(10px)',
    WebkitBackdropFilter: 'blur(10px)',
    outline: 'none',
    appearance: 'none',
  },
  glassButton: {
    backgroundColor: 'rgba(59, 130, 246, 0.6)',
    borderRadius: 9999,
    paddingVertical: 16,
    opacity: 1,
    marginBottom: 16,
    width: '100%',
  },
  glassButtonDisabled: {
    opacity: 0.5,
  },
});

if (Platform.OS === 'android' && Platform.OS !== 'web') {
  Picker.prototype._setMode = function _setMode(mode) {
    this._mode = mode;
    const child = this._picker;
    if (child && child.setMode) {
      child.setMode(mode);
    }
  };
}

export default SignIn;