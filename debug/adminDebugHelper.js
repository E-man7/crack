import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Alert } from 'react-native';
import supabase from '../app/supabase';

const AdminDebugHelper = () => {
  const [debugInfo, setDebugInfo] = useState({});

  useEffect(() => {
    const checkAdminStatus = async () => {
      try {
        // Get current user
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        
        if (userError) {
          console.error('User error:', userError);
          return;
        }

        console.log('Current user:', user);

        if (user) {
          // Method 1: Try TSC number from user metadata first
          const tscNumber = user.user_metadata?.tsc_number;
          let teacherData = null;
          let teacherError = null;

          if (tscNumber) {
            console.log('Debug - Trying TSC number:', tscNumber);
            const result = await supabase
              .from('teachers')
              .select('*')
              .eq('tsc_number', tscNumber)
              .maybeSingle(); // Use maybeSingle() to handle 0 rows gracefully

            teacherData = result.data;
            teacherError = result.error;
          }

          // Method 2: Fallback to UUID if TSC number didn't work
          if (!teacherData && !teacherError) {
            console.log('Debug - TSC lookup failed, trying UUID:', user.id);
            const result = await supabase
              .from('teachers')
              .select('*')
              .eq('uuid_id', user.id)
              .maybeSingle(); // Use maybeSingle() to handle 0 rows gracefully

            teacherData = result.data;
            teacherError = result.error;
          }

          console.log('Debug - Final teacher data:', teacherData);
          console.log('Debug - Final error:', teacherError);

          setDebugInfo({
            userId: user.id,
            userEmail: user.email,
            userTscNumber: tscNumber,
            lookupMethod: teacherData ? (tscNumber && teacherData.tsc_number === tscNumber ? 'TSC Number' : 'UUID') : 'None',
            teacherFound: !!teacherData,
            teacherData: teacherData,
            isAdmin: teacherData?.is_admin || false,
            tscNumber: teacherData?.tsc_number,
            name: teacherData?.name,
            error: teacherError?.message
          });
        }
      } catch (error) {
        console.error('Debug error:', error);
        setDebugInfo({ error: error.message });
      }
    };

    checkAdminStatus();
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Admin Debug Info</Text>
      <Text>User ID: {debugInfo.userId || 'N/A'}</Text>
      <Text>Email: {debugInfo.userEmail || 'N/A'}</Text>
      <Text>User TSC Number: {debugInfo.userTscNumber || 'N/A'}</Text>
      <Text>Lookup Method: {debugInfo.lookupMethod || 'N/A'}</Text>
      <Text>Teacher Found: {debugInfo.teacherFound ? 'Yes' : 'No'}</Text>
      <Text>Name: {debugInfo.name || 'N/A'}</Text>
      <Text>TSC Number: {debugInfo.tscNumber || 'N/A'}</Text>
      <Text style={[styles.adminStatus, debugInfo.isAdmin && styles.adminTrue]}>
        Is Admin: {debugInfo.isAdmin ? 'YES' : 'NO'}
      </Text>
      {debugInfo.error && (
        <Text style={styles.error}>Error: {debugInfo.error}</Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    padding: 20,
    margin: 10,
    backgroundColor: '#f0f0f0',
    borderRadius: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 10,
  },
  adminStatus: {
    fontSize: 16,
    fontWeight: 'bold',
    color: 'red',
  },
  adminTrue: {
    color: 'green',
  },
  error: {
    color: 'red',
    marginTop: 10,
  },
});

export default AdminDebugHelper;
