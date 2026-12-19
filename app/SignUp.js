import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator, Image, StyleSheet, Platform, ScrollView } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import supabase from './supabase';
import tw from 'twrnc';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import Screen from '../components/layout/Screen';

const MIN_PASSWORD_LENGTH = 8;

const SignUp = () => {
  const [selectedSchool, setSelectedSchool] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [adm_no, setAdmNo] = useState('');
  const [tsc_number, setTscNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [passwordStrength, setPasswordStrength] = useState(0);
  const [schools, setSchools] = useState([]);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [admid, setAdmid] = useState('');
  const route = useRoute();
  const [inviteCode, setInviteCode] = useState(String(route.params?.code || ''));
  const [invite, setInvite] = useState(null); // what the code is for, once checked
  const [fullName, setFullName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  // Inline messages: Alert.alert is a no-op on web.
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const navigation = useNavigation();

  // Refs for input fields
  const tscRef = useRef();
  const admRef = useRef();
  const emailRef = useRef();
  const passwordRef = useRef();

  // Any edit dismisses the previous error.
  useEffect(() => {
    if (errorMsg) setErrorMsg('');
  }, [selectedSchool, selectedRole, adm_no, tsc_number, phone, admid, email, password, inviteCode, fullName, contactPhone]);

  // An invite code fills in the school, role and ID.
  useEffect(() => {
    const clean = inviteCode.replace(/[^A-Za-z0-9]/g, '');
    setInvite(null);
    if (clean.length !== 8) return undefined;
    let on = true;
    supabase.rpc('invite_lookup', { p_code: clean }).then(({ data, error }) => {
      if (!on || error) return;
      setInvite(data);
      if (!data?.found) return;
      setSelectedSchool(data.school);
      setSelectedRole(data.role);
      ({ parent: setAdmNo, teacher: setTscNumber, driver: setPhone, admin: setAdmid })[data.role]?.(data.identifier || '');
    });
    return () => { on = false; };
  }, [inviteCode]);

  // Calculate password strength
  useEffect(() => {
    let strength = 0;
    if (password.length > 0) strength += 1;
    if (password.length >= MIN_PASSWORD_LENGTH) strength += 1;
    if (/[A-Z]/.test(password)) strength += 1;
    if (/[0-9]/.test(password)) strength += 1;
    if (/[^A-Za-z0-9]/.test(password)) strength += 1;
    setPasswordStrength(strength);
  }, [password]);

  useEffect(() => {
    // Fetch schools from Supabase
    const fetchSchools = async () => {
      try {
        const { data, error } = await supabase
          .from('schools')
          .select('school_name, id');
        if (error) throw error;
        // Sort schools alphabetically by school_name
        const sortedSchools = (data || []).sort((a, b) =>
          a.school_name.localeCompare(b.school_name)
        );
        setSchools(sortedSchools);
      } catch (err) {
        console.error('Failed to fetch schools:', err);
      }
    };
    fetchSchools();
  }, []);

  // Fetch available roles when school is selected
  useEffect(() => {
    const fetchRoles = async () => {
      if (!selectedSchool || schools.length === 0) {
        setAvailableRoles([]);
        setSelectedRole('');
        return;
      }

      // Only show Parent, Teacher, Admin (no admin name/role details)
      const roles = [
        { label: 'Parent', value: 'parent' },
        { label: 'Teacher', value: 'teacher' },
        { label: 'Driver', value: 'driver' },
        { label: 'Admin', value: 'admin' }
      ];
      setAvailableRoles(roles);

      if (selectedRole && !roles.some(r => r.value === selectedRole)) {
        setSelectedRole('');
      }
    };

    fetchRoles();
  }, [selectedSchool, schools]);

  const IDENTITY_MESSAGES = {
    teacher: {
      not_found: 'That TSC number is not registered at the selected school.',
      taken: 'An account already exists for this TSC number. Sign in, or use Forgot Password.',
    },
    admin: {
      not_found: 'That Admin ID is not on this school\'s office staff list. Ask your School Admin for your Admin ID.',
      taken: 'An account already exists for this Admin ID. Sign in, or use Forgot Password.',
    },
    driver: {
      not_found: 'That phone number is not on an active driver record at this school. Ask the transport manager to add it.',
      taken: 'An account already exists for this driver. Sign in, or use Forgot Password.',
    },
    parent: {
      not_found: 'That admission number is not registered at the selected school.',
      taken: 'This learner already has the most parent accounts allowed. Sign in, use Forgot Password, or ask the school office.',
    },
  };

  // Sign-up function. The database (trigger on auth.users) re-checks the ID
  // and creates the profile row; the checks here only give friendlier errors.
  const handleSignUp = async () => {
    if (isSubmitting) return;
    setErrorMsg('');
    setInfoMsg('');

    const cleanEmail = email.trim().toLowerCase();
    const identifier = (
      selectedRole === 'teacher' ? tsc_number
        : selectedRole === 'parent' ? adm_no
        : selectedRole === 'driver' ? phone
        : admid
    ).trim();

    if (!cleanEmail || !password || !selectedSchool || !selectedRole) {
      setErrorMsg('All fields are required');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Enter a valid email address');
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMsg(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long`);
      return;
    }
    if (!identifier) {
      setErrorMsg(
        selectedRole === 'teacher' ? 'TSC Number is required for teachers'
          : selectedRole === 'parent' ? 'Admission Number is required for parents'
          : selectedRole === 'driver' ? 'Phone number is required for drivers'
          : 'Admin ID is required (ask your School Admin)'
      );
      return;
    }

    const code = inviteCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (code && (code.length !== 8 || invite?.found === false)) {
      setErrorMsg('That invite code is wrong, already used or expired. Check it, or clear it to ask the school for approval.');
      return;
    }
    if (!code && fullName.trim().length < 3) {
      setErrorMsg('Enter your full name so the school knows who is asking');
      return;
    }
    if (!code && selectedRole !== 'driver' && contactPhone.replace(/\D/g, '').length < 9) {
      setErrorMsg('Enter your phone number so the school can check with you');
      return;
    }

    const schoolObj = schools.find(s => s.school_name === selectedSchool);
    if (!schoolObj) {
      setErrorMsg('Selected school not found.');
      return;
    }

    setIsSubmitting(true);
    try {
      {
        // The database checks the ID belongs to this school and has no account yet.
        const { data: status, error: statusError } = await supabase.rpc('signup_identity_status', {
          p_school_id: schoolObj.id,
          p_role: selectedRole,
          p_identifier: identifier,
        });
        if (statusError) throw statusError;
        if (status !== 'ok') {
          setErrorMsg(IDENTITY_MESSAGES[selectedRole]?.[status] || 'Those details could not be verified.');
          return;
        }
      }

      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            role: selectedRole,
            school: selectedSchool,
            school_id: schoolObj.id,
            adm_no: selectedRole === 'parent' ? identifier : null,
            tsc_number: selectedRole === 'teacher' ? identifier : null,
            phone: selectedRole === 'driver' ? identifier : null,
            admid: selectedRole === 'admin' ? identifier : null,
            invite_code: code || null,
            full_name: fullName.trim() || null,
            contact_phone: (selectedRole === 'driver' ? identifier : contactPhone.trim()) || null,
          },
        },
      });

      if (error) {
        // The database trigger rejected the details (e.g. someone registered
        // the same ID a moment ago). GoTrue hides the reason.
        setErrorMsg(
          /database error/i.test(error.message)
            ? (code ? 'Those details do not match the invite code. Check them and try again.' : 'Those details could not be verified. Check them and try again.')
            : error.message
        );
        return;
      }
      if (!data?.user) {
        setErrorMsg('Sign up failed. Please try again.');
        return;
      }

      if (!data.session) {
        // Email confirmation is switched on: no session until they confirm.
        setInfoMsg(code ? 'Account created. Check your email to confirm it, then sign in.' : 'Account created. Check your email to confirm it. The school also has to approve you before you can see anything.');
        return;
      }

      if (!code) {
        navigation.replace('PendingAccount');
      } else if (selectedRole === 'teacher') {
        navigation.replace('TeacherTabs');
      } else if (selectedRole === 'driver') {
        navigation.replace('DriverHome');
      } else if (selectedRole === 'admin') {
        navigation.replace('AdminHome');
      } else {
        navigation.replace('Home', { userRole: selectedRole });
      }
    } catch (error) {
      console.error('Sign-up failed:', error);
      setErrorMsg('Could not create your account right now. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Screen maxWidth={900} background="#111827" statusBarStyle="light" keyboard>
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

      {/* Animated Logo */}
      <Animated.View
        entering={FadeIn.duration(800)}
        exiting={FadeOut}
        style={[
          tw`items-center`,
          Platform.OS === 'web' ? { marginBottom: 4, marginTop: 20 } /* web: card fits a 900px-tall laptop screen */ : { marginBottom: 24, marginTop: 40 }
        ]}
      >
        <Image
          source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png' }}
          style={[
            styles.logo,
            Platform.OS === 'web' && { width: 130, height: 130, marginBottom: 8 }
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
        Sign Up
      </Text>
      <Text
        style={[
          tw`text-lg text-gray-300 mb-6 text-center`,
          Platform.OS === 'web' && { fontSize: 18, marginBottom: 16 }
        ]}
      >
        Create your L-Track account
      </Text>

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
                  alignSelf: 'center',
                }
              ]
            : [tw`w-full bg-white p-6 mb-4`]
        ]}
      >
        {/* Invite code */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
          ]}
        >
          Invite code from the school
        </Text>
        <TextInput
          data-cy="invite-code-input"
          testID="invite-code-input"
          style={[
            tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
            Platform.OS === 'web' && { maxWidth: 320, marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.85)' }
          ]}
          placeholder="e.g. K7PM3XQA"
          value={inviteCode}
          onChangeText={setInviteCode}
          autoCorrect={false}
          placeholderTextColor="#9ca3af"
          returnKeyType="next"
          autoCapitalize="characters"
        />
        <Text style={[tw`text-gray-500 self-start mb-5 ml-1 text-sm`, Platform.OS === 'web' && { marginLeft: 0, maxWidth: 320, color: '#d1d5db', marginBottom: 16 }]}>
          {invite?.found ? `Code accepted: ${invite.school}${invite.role === 'parent' && invite.name ? `, parent of ${invite.name}` : ''}.`
            : invite ? 'That code is wrong, already used or expired.'
            : 'No code? Leave it empty. The school office will check and approve you.'}
        </Text>

        {/* School Picker */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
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
              ...webSelectDomStyle,
              marginBottom: 16,
              width: '100%',
              maxWidth: 320,
              display: 'block',
            }}
          >
            <option value="">Select School</option>
            {schools.map((school, idx) => (
              <option key={idx} value={school.school_name}>{school.school_name}</option>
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

        {/* Role Picker - Updated to show "Select Role" */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
          ]}
        >
          Select Role
        </Text>
        {Platform.OS === 'web' ? (
          <select
            data-cy="role-select"
            placeholder="Select Role"
            value={selectedRole}
            onChange={e => setSelectedRole(e.target.value)}
            style={{
              ...styles.glassSelect,
              ...webSelectDomStyle,
              marginBottom: 16,
              width: '100%',
              maxWidth: 320,
              display: 'block',
            }}
            disabled={!selectedSchool}
          >
            <option value="">Select Role</option>
            {availableRoles.map((role, idx) => (
              <option key={idx} value={role.value}>{role.label}</option>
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

        {/* Admin admid Input (for Admins) */}
        {selectedRole === 'admin' && (
          <>
            <Text
              style={[
                tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
              ]}
            >
              Admin ID
            </Text>
            <TextInput
              data-cy="admid-input"
              testID="admid-input"
              style={[
                tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                Platform.OS === 'web' && {
                  maxWidth: 320,
                  marginBottom: 16,
                  backgroundColor: 'rgba(255,255,255,0.85)',
                }
              ]}
              placeholder="e.g. A0002"
              value={admid}
              onChangeText={setAdmid}
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor="#9ca3af"
              returnKeyType="next"
              blurOnSubmit={false}
            />
          </>
        )}

        {/* Phone Number Input (for Drivers) */}
        {selectedRole === 'driver' && (
          <>
            <Text
              style={[
                tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
              ]}
            >
              Phone Number
            </Text>
            <TextInput
              data-cy="phone-input"
              testID="phone-input"
              style={[
                tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
                Platform.OS === 'web' && {
                  maxWidth: 320,
                  marginBottom: 16,
                  backgroundColor: 'rgba(255,255,255,0.85)',
                }
              ]}
              placeholder="Phone number the school has for you"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor="#9ca3af"
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current && emailRef.current.focus()}
              blurOnSubmit={false}
            />
          </>
        )}

        {/* TSC Number Input (for Teachers) */}
        {selectedRole === 'teacher' && (
          <>
            <Text
              style={[
                tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
              ]}
            >
              TSC Number
            </Text>
            <TextInput
              data-cy="tsc-number-input"
              testID="tsc-number-input"
              ref={tscRef}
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
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor="#9ca3af"
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current && emailRef.current.focus()}
              blurOnSubmit={false}
            />
          </>
        )}

        {/* Admission Number Input (for Parents) */}
        {selectedRole === 'parent' && (
          <>
            <Text
              style={[
                tw`text-gray-700 self-start mb-2 ml-1 text-base`,
                Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
              ]}
            >
              Admission Number
            </Text>
            <TextInput
              data-cy="adm-no-input"
              testID="adm-no-input"
              ref={admRef}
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
              autoCapitalize="none"
              autoCorrect={false}
              placeholderTextColor="#9ca3af"
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current && emailRef.current.focus()}
              blurOnSubmit={false}
            />
          </>
        )}

        {/* Who is asking */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
          ]}
        >
          Your full name
        </Text>
        <TextInput
          data-cy="full-name-input"
          testID="full-name-input"
          style={[
            tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
            Platform.OS === 'web' && { maxWidth: 320, marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.85)' }
          ]}
          placeholder="Name and surname"
          value={fullName}
          onChangeText={setFullName}
          autoCorrect={false}
          placeholderTextColor="#9ca3af"
          returnKeyType="next"
          autoCapitalize="words"
        />
        {selectedRole !== 'driver' && (<>
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
          ]}
        >
          Your phone number
        </Text>
        <TextInput
          data-cy="contact-phone-input"
          testID="contact-phone-input"
          style={[
            tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
            Platform.OS === 'web' && { maxWidth: 320, marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.85)' }
          ]}
          placeholder="0712 345678"
          value={contactPhone}
          onChangeText={setContactPhone}
          autoCorrect={false}
          placeholderTextColor="#9ca3af"
          returnKeyType="next"
          keyboardType="phone-pad"
        />
        </>)}

        {/* Email Input */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
          ]}
        >
          Email
        </Text>
        <TextInput
          data-cy="email-input"
          testID="email-input"
          ref={emailRef}
          style={[
            tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
            Platform.OS === 'web' && {
              maxWidth: 320,
              marginBottom: 16,
              backgroundColor: 'rgba(255,255,255,0.85)',
            }
          ]}
          placeholder="Enter Email"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          value={email}
          onChangeText={setEmail}
          placeholderTextColor="#9ca3af"
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current && passwordRef.current.focus()}
          blurOnSubmit={false}
        />

        {/* Password Input */}
        <Text
          style={[
            tw`text-gray-700 self-start mb-2 ml-1 text-base`,
            Platform.OS === 'web' && { marginLeft: 0, color: '#d1d5db' }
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
            testID="password-input"
            ref={passwordRef}
            style={[
              tw`flex-1 px-5 py-4 text-base text-gray-900`,
              Platform.OS === 'web' && { backgroundColor: 'transparent' }
            ]}
            placeholder={`Password (min ${MIN_PASSWORD_LENGTH} characters) *`}
            secureTextEntry={!passwordVisible}
            value={password}
            onChangeText={setPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            placeholderTextColor="#9ca3af"
            returnKeyType="done"
            onSubmitEditing={handleSignUp}
          />
          <TouchableOpacity onPress={() => setPasswordVisible(!passwordVisible)} style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
            <Ionicons
              name={passwordVisible ? 'eye-off' : 'eye'}
              size={22}
              color="#2563eb"
            />
          </TouchableOpacity>
        </View>

        {/* Password Strength Meter */}
        <View style={tw`w-full flex-row h-1.5 mb-5`}>
          <View style={tw`flex-1 ${passwordStrength >= 1 ? 'bg-red-500' : 'bg-gray-600'} rounded-l-full`} />
          <View style={tw`flex-1 ${passwordStrength >= 2 ? 'bg-orange-500' : 'bg-gray-600'}`} />
          <View style={tw`flex-1 ${passwordStrength >= 3 ? 'bg-yellow-500' : 'bg-gray-600'}`} />
          <View style={tw`flex-1 ${passwordStrength >= 4 ? 'bg-blue-500' : 'bg-gray-600'}`} />
          <View style={tw`flex-1 ${passwordStrength >= 5 ? 'bg-green-500' : 'bg-gray-600'} rounded-r-full`} />
        </View>

        {!!errorMsg && (
          <Text
            data-cy="sign-up-error"
            testID="sign-up-error"
            accessibilityLiveRegion="polite"
            style={[tw`w-full text-red-600 text-center mb-4`, Platform.OS === 'web' && { maxWidth: 320, color: '#fecaca' }]}
          >
            {errorMsg}
          </Text>
        )}
        {!!infoMsg && (
          <Text
            data-cy="sign-up-info"
            testID="sign-up-info"
            accessibilityLiveRegion="polite"
            style={[tw`w-full text-green-700 text-center mb-4`, Platform.OS === 'web' && { maxWidth: 320, color: '#bbf7d0' }]}
          >
            {infoMsg}
          </Text>
        )}

        {/* Sign Up Button */}
        <TouchableOpacity
          data-cy="sign-up-btn"
          testID="sign-up-btn"
          style={[
            Platform.OS === 'web'
              ? [styles.glassButton, isSubmitting && styles.glassButtonDisabled, { maxWidth: 320, marginBottom: 0 }]
              : [tw`w-full bg-blue-600 rounded-full py-4 mb-4`, isSubmitting && tw`opacity-50`]
          ]}
          onPress={handleSignUp}
          disabled={isSubmitting || !selectedSchool}
        >
          {isSubmitting ? (
            <ActivityIndicator color="white" size="large" />
          ) : (
            <Text style={[
              tw`text-white text-center text-lg font-bold`,
              Platform.OS === 'web' && { userSelect: 'none' }
            ]}>Sign Up</Text>
          )}
        </TouchableOpacity>
      </Animated.View>

      {/* Navigate to Sign In (outside the floating container) */}
      <Text
        style={[
          tw`text-base text-gray-300 mt-8 text-center`,
          Platform.OS === 'web' && { marginTop: 18 },
        ]}
      >
        Already have an account?{' '}
        <Text
          onPress={() => {
            if (Platform.OS === 'web' && typeof window.scrollTo === 'function') {
              window.scrollTo(0, 0);
            }
            navigation.navigate('SignIn');
          }}
          style={tw`text-blue-400 font-bold`}
        >
          Sign In
        </Text>
      </Text>
      {/* Navy blue bar to eliminate white space on small screens */}
      <View style={{ height: 150, backgroundColor: '#111827', width: '100%' }} />
    </ScrollView>
    </Screen>
  );
};

// DOM-only props for the web <select>. Kept out of StyleSheet.create because
// react-native-web rejects (and deletes) `outline` and multi-value `backgroundPosition`.
const webSelectDomStyle = { outline: 'none', backgroundPosition: 'right 20px center' };

const styles = StyleSheet.create({
  logo: {
    width: 250,         
    height: 250,          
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
    minHeight: 56,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    marginBottom: 20,
    paddingLeft: 20,
    fontSize: 16,
    color: '#111827',
    // Same light fill as the text fields (was 15 percent white: dark text on grey).
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    appearance: 'none',
    // appearance:none removes the native arrow; draw one so it reads as a dropdown.
    paddingRight: 44,
    backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%234b5563' stroke-width='2' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
    backgroundRepeat: 'no-repeat',
    cursor: 'pointer',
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

export default SignUp;