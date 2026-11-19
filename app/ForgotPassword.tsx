import { useState } from 'react';
import { View, Text, TextInput, Alert, TouchableOpacity, Platform } from 'react-native';
import tw from 'twrnc';
import supabase from './supabase';
import Screen from '../components/layout/Screen';

// Where the reset email sends the user (routes/reset-password.tsx):
//   web    → https://<this site>/reset-password
//   phones → school360://reset-password
// Both must be listed under Supabase → Authentication → URL Configuration →
// Redirect URLs, or Supabase falls back to the Site URL.
// (Not Linking.createURL: in release builds it yields school360:///reset-password,
// which neither the Android intent filter nor the allow-list matches.)
const resetRedirectUrl = () =>
  Platform.OS === 'web' && typeof window !== 'undefined'
    ? `${window.location.origin}/reset-password`
    : 'school360://reset-password';

export default function ForgotPassword({ navigation }: { navigation?: any }) {
  const [email, setEmail] = useState('');

  const handleReset = async () => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: resetRedirectUrl(),
    });

    if (error) {
      Alert.alert('Error', error.message);
    } else {
      Alert.alert('Success', 'Check your email for the reset link!');
    }
  };

  return (
    <Screen maxWidth={900} background="#FFFFFF" keyboard>
    <View style={tw`flex-1 p-4 justify-center`}>
      <Text style={tw`text-2xl font-bold mb-6`}>Reset Password</Text>
      
      <TextInput
        style={tw`border border-gray-300 p-4 rounded-lg mb-4`}
        placeholder="Enter your email"
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        returnKeyType="send"
        onSubmitEditing={handleReset} // Enter on desktop, "send" on phones
      />

      <TouchableOpacity 
        style={tw`bg-blue-500 py-3 rounded-lg mb-4`}
        onPress={handleReset}
      >
        <Text style={tw`text-white text-center font-bold`}>Send Reset Link</Text>
      </TouchableOpacity>

      {/* Sign-in lives in the React Navigation stack (app/AppNavigator.js). */}
      <TouchableOpacity onPress={() => navigation?.navigate('SignIn')} accessibilityRole="link">
        <Text style={tw`mt-4 text-blue-500 text-center`}>Back to Login</Text>
      </TouchableOpacity>
    </View>
    </Screen>
  );
}