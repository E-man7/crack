import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StatusBar, Alert, Platform, Image, ActivityIndicator, StyleSheet } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { useNavigation } from '@react-navigation/native';
import tw from 'twrnc';
import supabase from './supabase';
import * as Device from 'expo-device';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

const SignIn = () => {
  const [selectedSchool, setSelectedSchool] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [adm_no, setAdmNo] = useState('');
  const [tsc_number, setTscNumber] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const navigation = useNavigation();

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

    if (selectedRole === 'parent' && !adm_no) {
      Alert.alert('Error', 'Admission number is required');
      return;
    }
    if (selectedRole === 'teacher' && !tsc_number) {
      Alert.alert('Error', 'TSC number is required');
      return;
    }
    if (selectedRole === 'admin') {
      if (isSubmitting) return;
      setIsSubmitting(true);

      setTimeout(() => {
        setIsSubmitting(false);
        Alert.alert('Success', 'Signed in successfully!');
        navigation.replace('AdminTabs'); 
      }, 1000);
      return;
    }

    if (isSubmitting) return;
    setIsSubmitting(true);

    try {
      const identifierField = selectedRole === 'parent' ? 'adm_no' : 'tsc_number';
      const identifierValue = selectedRole === 'parent' ? adm_no : tsc_number;

      const { data: userData, error: userError } = await supabase
        .from('users')
        .select('id, email')
        .eq(identifierField, identifierValue)
        .eq('school', selectedSchool)
        .eq('role', selectedRole)
        .maybeSingle();

      if (userError) throw userError;
      if (!userData) {
        Alert.alert('Error', 'Invalid credentials. Check your details and try again.');
        return;
      }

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
      } else if (selectedRole === 'admin') {
        // Do NOT navigate directly for admin; let AppNavigator handle it
        // navigation.reset({
        //   index: 0,
        //   routes: [{ name: 'AdminTabs' }],
        // });
      } else {
        navigation.replace('Home', { userRole: selectedRole });
      }

    } catch (error) {
      Alert.alert('Error', error.message || 'Failed to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <View
      style={[
        tw`flex-1 justify-center items-center px-5 bg-gray-900`,
        Platform.OS === 'web' && { minHeight: '100vh', justifyContent: 'center', alignItems: 'center' }
      ]}
    >
      {/* Only show StatusBar on native platforms */}
      {Platform.OS !== 'web' && (
        <StatusBar backgroundColor="black" barStyle="light-content" />
      )}

      {/* Animated Logo */}
      <Animated.View
        entering={FadeIn.duration(800)}
        exiting={FadeOut}
        style={Platform.OS === 'web' ? { marginBottom: 8, marginTop: 0 } : undefined}
      >
        <Image
          source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360//plain.png' }}
          style={[
            styles.logo,
            Platform.OS === 'web' && { width: 180, height: 180, marginTop: 0, marginBottom: 12 }
          ]}
        />
      </Animated.View>

      {/* Title and Subtitle ABOVE the form */}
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

      {/* Add a little space between subtitle and form */}
      <View style={Platform.OS === 'web' ? { height: 32 } : { height: 26 }} />

      {/* Floating Form Container */}
      <Animated.View
        entering={FadeIn.delay(200).duration(600)}
        style={[
          tw`rounded-2xl`,
          styles.shadow,
          styles.floatingForm,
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
                }
              ]
            : [tw`w-full bg-white p-6 mb-4`]
        ]}
      >
        {/* --- Form fields only, no title/subtitle here --- */}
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
            placeholder="Select School"
            value={selectedSchool}
            onChange={e => setSelectedSchool(e.target.value)}
            style={{
              ...styles.glassSelect,
              marginBottom: 16,
              width: '100%',
              maxWidth: 320,
              display: 'block',
            }}
          >
            <option value="">Select School</option>
            <option value="school_a">School A</option>
            <option value="school_b">School B</option>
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
              <Picker.Item label="School A" value="school_a" />
              <Picker.Item label="School B" value="school_b" />
            </Picker>
          </View>
        )}

        {/* Role Picker */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0 }
          ]}
        >
          Teacher/Parent
        </Text>
        {Platform.OS === 'web' ? (
          <select
            data-cy="role-select"
            placeholder="Select Role"
            value={selectedRole}
            onChange={e => setSelectedRole(e.target.value)}
            style={{
              ...styles.glassSelect,
              marginBottom: 16,
              width: '100%',
              maxWidth: 320,
              display: 'block',
            }}
          >
            <option value="">Select Role</option>
            <option value="teacher">Teacher</option>
            <option value="parent">Parent</option>
            <option value="admin">Admin</option>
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
            >
              <Picker.Item label="Select Role" value="" />
              <Picker.Item label="Teacher" value="teacher" />
              <Picker.Item label="Parent" value="parent" />
              <Picker.Item label="Admin" value="admin" />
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
          <TouchableOpacity onPress={() => setPasswordVisible(!passwordVisible)}>
            <Text style={tw`text-blue-600 font-bold px-5 text-base`}>{passwordVisible ? 'Hide' : 'Show'}</Text>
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
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <ActivityIndicator color="white" size="large" />
          ) : (
            <Text style={[
              tw`text-white text-center text-lg font-bold`,
              Platform.OS === 'web' && { userSelect: 'none' }
            ]}>Sign In</Text>
          )}
        </TouchableOpacity>
      </Animated.View>

      {/* Sign Up Link (outside the floating container) */}
      <Text
        style={[
          tw`text-base text-gray-300`,
          Platform.OS === 'web' && { marginTop: 18 }
        ]}
      >
        Don't have an account?{' '}
        <Text onPress={() => navigation.navigate('SignUp')} style={tw`text-blue-400 font-bold`}>
          Sign Up
        </Text>
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  logo: {
    width: 350,         
    height: 350,          
    marginBottom: 24,
    marginTop: 40,
  },
  floatingForm: {
    marginTop: -30, // slightly float above center
    elevation: 16, // extra elevation for floating effect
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