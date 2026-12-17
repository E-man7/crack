// "Register your school": a new school signs itself up. The database trigger
// (handle_new_auth_user, register_school branch) creates the school and makes
// this account its School Admin with Admin ID A0001. They then land in the
// admin area, whose Home tab walks them through setup (terms, imports, fees).
import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, TouchableOpacity } from 'react-native';
import supabase from './supabase';
import AuthShell, { authStyles as a, AUTH_PLACEHOLDER } from '../components/layout/AuthShell';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

const TRIGGER_MESSAGES = {
  SIGNUP_SCHOOL_EXISTS: 'A school with this name is already registered. Ask its School Admin to add you.',
  SIGNUP_SCHOOL_NAME_INVALID: 'Enter the full school name.',
  SIGNUP_NAME_REQUIRED: 'Enter your name.',
};

export default function RegisterSchool({ navigation }) {
  const [schoolName, setSchoolName] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const submit = async () => {
    if (busy) return;
    setError('');
    setInfo('');
    const school = schoolName.trim().replace(/\s+/g, ' ');
    const cleanEmail = email.trim().toLowerCase();
    if (school.length < 3) return setError('Enter the full school name.');
    if (!name.trim()) return setError('Enter your name.');
    if (!EMAIL_RE.test(cleanEmail)) return setError('Enter a valid email address.');
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);

    setBusy(true);
    try {
      const { data: free, error: checkError } = await supabase.rpc('school_name_available', { p_name: school });
      if (checkError) throw checkError;
      if (!free) {
        setError(TRIGGER_MESSAGES.SIGNUP_SCHOOL_EXISTS);
        return;
      }
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            role: 'admin',
            register_school: true,
            school,
            admin_name: name.trim(),
            phone: phone.trim() || null,
          },
        },
      });
      if (signUpError) {
        const code = Object.keys(TRIGGER_MESSAGES).find((k) => signUpError.message?.includes(k));
        setError(code ? TRIGGER_MESSAGES[code]
          : /database error/i.test(signUpError.message) ? 'Could not register the school. Check the details and try again.'
          : signUpError.message);
        return;
      }
      if (!data?.session) {
        setInfo(`School registered. Confirm your email, then sign in with "${school}", role Admin, Admin ID A0001 (or your email) and your password.`);
        return;
      }
      navigation.replace('AdminHome');
    } catch (err) {
      setError(err.message || 'Could not register right now. Check your connection.');
    } finally {
      setBusy(false);
    }
  };

  const field = (label, value, onChange, props = {}) => (
    <>
      <Text style={a.label}>{label}</Text>
      <TextInput
        style={a.input}
        value={value}
        onChangeText={onChange}
        placeholderTextColor={AUTH_PLACEHOLDER}
        accessibilityLabel={label}
        {...props}
      />
    </>
  );

  return (
    <AuthShell
      title="Register your school"
      subtitle="Set up L-Track for your school. You become its School Admin and can add staff, students and fees."
      footer={(
        <TouchableOpacity onPress={() => navigation.navigate('SignIn')} accessibilityRole="link">
          <Text style={a.link}>Already registered? Sign in</Text>
        </TouchableOpacity>
      )}
    >
      {info ? <Text style={a.success}>{info}</Text> : (
        <>
          {field('School name', schoolName, setSchoolName, { placeholder: 'e.g. Hillcrest Academy', autoCapitalize: 'words' })}
          {field('Your name', name, setName, { placeholder: 'Full name', autoCapitalize: 'words' })}
          {field('Your phone (optional)', phone, setPhone, { placeholder: '0712 345678', keyboardType: 'phone-pad' })}
          {field('Email', email, setEmail, { placeholder: 'you@school.ac.ke', keyboardType: 'email-address', autoCapitalize: 'none', autoCorrect: false })}
          {field('Password', password, setPassword, { placeholder: `At least ${MIN_PASSWORD_LENGTH} characters`, secureTextEntry: true, autoCapitalize: 'none' })}
          {!!error && <Text style={a.error}>{error}</Text>}
          <TouchableOpacity
            style={[a.button, busy && a.buttonDisabled]}
            onPress={submit}
            disabled={busy}
            accessibilityRole="button"
          >
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={a.buttonText}>Register school</Text>}
          </TouchableOpacity>
        </>
      )}
    </AuthShell>
  );
}
