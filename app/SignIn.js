import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TextInput, TouchableOpacity, Alert, Platform, Image, ActivityIndicator, StyleSheet, ScrollView, useWindowDimensions } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import { useNavigation } from '@react-navigation/native';
import tw from 'twrnc';
import supabase from './supabase';
import { LANGUAGES, useLanguage, useT } from '../utils/i18n';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import Screen from '../components/layout/Screen';
import { registerDevice } from './utils/deviceRegistry';

const LOGO_URI = 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/rewrwe21312.png';
const INVALID_CREDENTIALS = 'Invalid credentials. Check your details and try again.';

// Plain object (not StyleSheet): uses web-only CSS values.
const WEB_CONTAINER_STYLE = {
  height: '100vh',
  overflowY: 'auto',
  WebkitOverflowScrolling: 'touch',
  padding: 20,
  boxSizing: 'border-box',
  background: 'linear-gradient(135deg, #111827 0%, #1f2937 50%, #111827 100%)',
  backgroundSize: '200% 200%',
};

const ROLES = [
  { label: 'Parent', value: 'parent' },
  { label: 'Teacher', value: 'teacher' },
  { label: 'Driver', value: 'driver' },
  { label: 'Admin', value: 'admin' },
];

// Shared props for ID / password fields: no auto-capitalisation or
// autocorrect mangling admission and TSC numbers.
const ID_INPUT_PROPS = {
  autoCapitalize: 'none',
  autoCorrect: false,
  placeholderTextColor: '#9ca3af',
};

const SignIn = () => {
  const t = useT();
  const { language, setLanguage } = useLanguage();
  const [selectedSchool, setSelectedSchool] = useState('');
  const [selectedRole, setSelectedRole] = useState('');
  const [adm_no, setAdmNo] = useState('');
  const [tsc_number, setTscNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [schools, setSchools] = useState([]);
  const [admid, setAdmid] = useState('');
  const [loadingSchools, setLoadingSchools] = useState(true);
  const [schoolsError, setSchoolsError] = useState('');
  // Inline message: Alert.alert is a no-op on web, so errors must render in the form.
  const [errorMsg, setErrorMsg] = useState('');
  const navigation = useNavigation();

  const window = useWindowDimensions(); // updates on rotation / resize
  const contentRef = useRef(null);
  const [contentHeight, setContentHeight] = useState(0);

  const availableRoles = selectedSchool ? ROLES.map((r) => ({ ...r, label: t(`auth.role.${r.value}`, null, r.label) })) : [];

  const fetchSchools = async () => {
    setLoadingSchools(true);
    setSchoolsError('');
    try {
      const { data, error } = await supabase
        .from('schools')
        .select('id, school_name');
      if (error) throw error;

      const schoolList = Array.isArray(data) ? data : [];
      setSchools(schoolList.sort((a, b) => (a.school_name || '').localeCompare(b.school_name || '')));
    } catch (err) {
      console.error('Failed to fetch schools:', err);
      setSchoolsError('Could not load schools. Check your connection.');
    } finally {
      setLoadingSchools(false);
    }
  };

  useEffect(() => {
    fetchSchools();
  }, []);

  // Clearing the school clears the role.
  useEffect(() => {
    if (!selectedSchool) setSelectedRole('');
  }, [selectedSchool]);

  // Any edit dismisses the previous error.
  useEffect(() => {
    if (errorMsg) setErrorMsg('');
  }, [selectedSchool, selectedRole, adm_no, tsc_number, phone, admid, password]);

  // Measure content height after render
  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.measure((fx, fy, width, height) => {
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

  const handleSignIn = async () => {
    if (isSubmitting) return;
    if (!selectedSchool || !password || !selectedRole) {
      setErrorMsg(t('auth.allRequired'));
      return;
    }

    const identifier = (
      selectedRole === 'teacher' ? tsc_number
        : selectedRole === 'driver' ? phone
        : selectedRole === 'admin' ? admid
        : adm_no
    ).trim();
    if (!identifier) {
      setErrorMsg(
        selectedRole === 'teacher' ? 'TSC number is required'
          : selectedRole === 'driver' ? 'Phone number is required'
          : selectedRole === 'admin' ? 'Admin ID or email is required'
          : 'Admission number is required'
      );
      return;
    }
    const school = schools.find((s) => s.school_name === selectedSchool);
    if (!school) {
      setErrorMsg('School not found. Reload and try again.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      // The database turns school + ID into the account's email, and only for the
      // right password, so nobody can look up another person's email.
      let email = identifier.includes('@') ? identifier.toLowerCase() : null;
      if (!email) {
        const { data: found, error: lookupError } = await supabase.rpc('sign_in_email', {
          p_school_id: school.id,
          p_role: selectedRole,
          p_identifier: identifier,
          p_password: password,
        });
        if (lookupError) throw lookupError;
        if (found?.wait) {
          setErrorMsg('Too many wrong tries. Wait 15 minutes, or use Forgot Password.');
          return;
        }
        email = found?.email;
      }
      if (!email) {
        setErrorMsg(INVALID_CREDENTIALS);
        return;
      }

      const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) {
        setErrorMsg(
          /invalid login credentials/i.test(signInError.message)
            ? INVALID_CREDENTIALS
            : signInError.message || 'Failed to sign in.'
        );
        return;
      }

      if (authData.user) registerDevice(authData.user.id); // fire-and-forget

      if (selectedRole === 'teacher') {
        navigation.replace('TeacherTabs');
      } else if (selectedRole === 'driver') {
        navigation.replace('DriverHome');
      } else if (selectedRole === 'admin') {
        // AdminHome sends transport managers on to the transport area.
        navigation.replace('AdminHome');
      } else {
        navigation.replace('Home', { userRole: selectedRole });
      }
    } catch (error) {
      console.error('Sign-in failed:', error);
      setErrorMsg('Could not sign in right now. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Calculate whether we need to center or top-align
  const shouldCenter = contentHeight < window.height - 80;
  const isWeb = Platform.OS === 'web';

  // gray-700 suits the white phone card; the web card is dark glass.
  const labelStyle = [tw`text-gray-700 self-start mb-2 ml-1 text-base`, isWeb && { marginLeft: 0, color: '#d1d5db' }];
  const inputStyle = [
    tw`w-full border border-gray-300 rounded-full px-5 py-4 text-base text-gray-900 mb-5 bg-white`,
    isWeb && { maxWidth: 320, marginBottom: 16, backgroundColor: 'rgba(255,255,255,0.85)' },
  ];
  const webSelectStyle = {
    ...styles.glassSelect,
    ...webSelectDomStyle,
    marginBottom: 16,
    width: '100%',
    maxWidth: 320,
    display: 'block',
    color: '#111827',
  };
  const optionStyle = { backgroundColor: '#fff', color: '#111827' };

  const renderPicker = ({ testId, value, onChange, placeholder, items, enabled = true }) =>
    isWeb ? (
      <select
        data-cy={testId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        style={webSelectStyle}
        disabled={!enabled}
      >
        <option value="" style={optionStyle}>{placeholder}</option>
        {items.map((item) => (
          <option key={item.value} value={item.value} style={optionStyle}>{item.label}</option>
        ))}
      </select>
    ) : (
      <View style={tw`w-full border border-gray-300 rounded-full mb-5 bg-white overflow-hidden`}>
        <Picker
          selectedValue={value}
          onValueChange={onChange}
          style={tw`h-14 text-gray-900 text-base`}
          dropdownIconColor="#6b7280"
          dropdownIconRippleColor="#3b82f6"
          mode="dropdown"
          testID={testId}
          enabled={enabled}
        >
          <Picker.Item label={placeholder} value="" />
          {items.map((item) => (
            <Picker.Item key={item.value} label={item.label} value={item.value} />
          ))}
        </Picker>
      </View>
    );

  const renderIdField = (label, testId, placeholder, value, onChange) => (
    <>
      <Text style={labelStyle}>{label}</Text>
      <TextInput
        data-cy={testId}
        testID={testId}
        style={inputStyle}
        placeholder={placeholder}
        value={value}
        onChangeText={onChange}
        returnKeyType="next"
        {...ID_INPUT_PROPS}
      />
    </>
  );

  const header = (
    <>
      <Animated.View
        entering={FadeIn.duration(800)}
        exiting={FadeOut}
        style={[tw`items-center`, isWeb ? { marginBottom: 4, marginTop: 20 } /* web: card fits a 900px-tall laptop screen */ : { marginBottom: 24, marginTop: 40 }]}
      >
        <Image
          source={{ uri: LOGO_URI }}
          style={[styles.logo, isWeb && { width: 130, height: 130, marginBottom: 8 }]}
          accessibilityLabel="L-Track logo"
        />
      </Animated.View>
      <Text style={[tw`text-4xl font-bold text-white mb-2 text-center`, isWeb && { fontSize: 32, marginBottom: 4 }]}>
        {t('auth.signIn')}
      </Text>
      <Text style={[tw`text-lg text-gray-300 mb-6 text-center`, isWeb && { fontSize: 18, marginBottom: 16 }]}>
        {t('auth.welcome')}
      </Text>
      <View style={{ height: isWeb ? 32 : 26 }} />
    </>
  );

  const form = (
    <Animated.View
      ref={contentRef}
      entering={FadeIn.delay(200).duration(600)}
      style={[
        tw`rounded-2xl`,
        styles.floatingForm,
        shouldCenter
          ? { alignSelf: 'center', justifyContent: 'center', marginTop: 'auto', marginBottom: 'auto' }
          : { alignSelf: 'stretch', marginTop: 0 },
        isWeb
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
              },
            ]
          : [tw`w-full bg-white p-6 mb-4`],
      ]}
    >
      <Text style={labelStyle}>{t('auth.school')}</Text>
      {renderPicker({
        testId: 'school-select',
        value: selectedSchool,
        onChange: setSelectedSchool,
        placeholder: loadingSchools ? t('common.loading') : t('auth.selectSchool'),
        items: schools.map((s) => ({ label: s.school_name, value: s.school_name })),
      })}
      {!!schoolsError && (
        <TouchableOpacity onPress={fetchSchools} style={tw`self-start mb-4`}>
          <Text style={tw`text-red-600`}>{schoolsError} Tap to retry.</Text>
        </TouchableOpacity>
      )}

      <Text style={labelStyle}>{t('auth.role')}</Text>
      {renderPicker({
        testId: 'role-select',
        value: selectedRole,
        onChange: setSelectedRole,
        placeholder: t('auth.role'),
        items: availableRoles,
        enabled: !!selectedSchool,
      })}

      {selectedRole === 'parent' &&
        renderIdField(t('auth.admNo'), 'adm-no-input', t('auth.admNo'), adm_no, setAdmNo)}
      {selectedRole === 'teacher' &&
        renderIdField(t('auth.tsc'), 'tsc-number-input', t('auth.tsc'), tsc_number, setTscNumber)}
      {selectedRole === 'driver' &&
        renderIdField(t('auth.phone'), 'phone-input', '0712 345678', phone, setPhone)}
      {selectedRole === 'admin' &&
        renderIdField(t('auth.adminId'), 'admid-input', 'A0001', admid, setAdmid)}

      <Text style={labelStyle}>{t('auth.password')} *</Text>
      <View
        style={[
          tw`w-full border border-gray-300 rounded-full flex-row items-center mb-2 bg-white`,
          isWeb && { maxWidth: 320, marginBottom: 12, backgroundColor: 'rgba(255,255,255,0.85)' },
        ]}
      >
        <TextInput
          data-cy="password-input"
          testID="password-input"
          style={[tw`flex-1 px-5 py-4 text-base text-gray-900`, isWeb && { backgroundColor: 'transparent' }]}
          placeholder={t('auth.password')}
          secureTextEntry={!passwordVisible}
          value={password}
          onChangeText={setPassword}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={handleSignIn}
          {...ID_INPUT_PROPS}
        />
        <TouchableOpacity
          onPress={() => setPasswordVisible(!passwordVisible)}
          style={{ paddingHorizontal: 16, paddingVertical: 8 }}
          accessibilityRole="button"
          accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
        >
          <Ionicons name={passwordVisible ? 'eye-off' : 'eye'} size={22} color="#2563eb" />
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[tw`w-full items-end mb-6`, isWeb && { maxWidth: 320, marginBottom: 18 }]}
        onPress={() => navigation.navigate('ForgotPassword')}
      >
        <Text style={[tw`text-blue-600 font-bold`, isWeb && { color: '#93c5fd' }]}>{t('auth.forgot')}</Text>
      </TouchableOpacity>

      {!!errorMsg && (
        <Text
          data-cy="sign-in-error"
          testID="sign-in-error"
          accessibilityLiveRegion="polite"
          style={[tw`w-full text-red-600 text-center mb-4`, isWeb && { maxWidth: 320, color: '#fecaca' }]}
        >
          {errorMsg}
        </Text>
      )}

      <TouchableOpacity
        data-cy="sign-in-btn"
        testID="sign-in-btn"
        accessibilityRole="button"
        style={
          isWeb
            ? [styles.glassButton, isSubmitting && styles.glassButtonDisabled, { maxWidth: 320, marginBottom: 0 }]
            : [tw`w-full bg-blue-600 rounded-full py-4 mb-4`, isSubmitting && tw`opacity-50`]
        }
        onPress={handleSignIn}
        disabled={isSubmitting || !selectedSchool}
      >
        {isSubmitting ? (
          <ActivityIndicator color="white" size="large" />
        ) : (
          <Text style={[tw`text-white text-center text-lg font-bold`, isWeb && { userSelect: 'none' }]}>
            {t('auth.signIn')}
          </Text>
        )}
      </TouchableOpacity>
    </Animated.View>
  );

  const footer = (
    <Text style={[tw`text-base text-gray-300 mt-8 text-center`, isWeb && { marginTop: 18 }]}>
      {t('auth.noAccount')}{' '}
      <Text
        accessibilityRole="link"
        onPress={() => {
          if (isWeb && typeof globalThis.scrollTo === 'function') globalThis.scrollTo(0, 0);
          navigation.navigate('SignUp');
        }}
        style={tw`text-blue-400 font-bold`}
      >
        {t('auth.signUp')}
      </Text>
      {'\n'}
      <Text
        accessibilityRole="link"
        onPress={() => navigation.navigate('RegisterSchool')}
        style={tw`text-blue-400 font-bold`}
      >
        {t('auth.registerSchool')}
      </Text>
      {'\n\n'}
      {LANGUAGES.map((l, i) => (
        <Text key={l.value}>
          {i > 0 ? '  ·  ' : ''}
          <Text
            accessibilityRole="button"
            accessibilityState={{ selected: language === l.value }}
            onPress={() => setLanguage(l.value)}
            style={language === l.value ? tw`text-white font-bold` : tw`text-gray-400`}
          >
            {l.label}
          </Text>
        </Text>
      ))}
    </Text>
  );

  if (isWeb) {
    return (
      <View style={WEB_CONTAINER_STYLE}>
        {header}
        {form}
        {footer}
        <View style={{ height: 40, backgroundColor: '#111827', width: '100%' }} />
      </View>
    );
  }

  return (
    <Screen maxWidth={900} background="#111827" statusBarStyle="light" keyboard>
      <ScrollView
        contentContainerStyle={tw`px-5 bg-gray-900`}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces
        alwaysBounceVertical
      >
        {header}
        {form}
        {footer}
        <View style={{ height: 180, backgroundColor: '#111827', width: '100%' }} />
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

export default SignIn;
