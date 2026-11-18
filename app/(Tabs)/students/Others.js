import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Image, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { Picker } from '@react-native-picker/picker';
import supabase from '../../supabase';
import { MaterialIcons } from '@expo/vector-icons';
import Toast from 'react-native-toast-message';
import { useNavigation } from '@react-navigation/native';
import { useTheme } from '../../ThemeContext'; 
import Screen from '../../../components/layout/Screen';
const ExtracurricularScreen = () => {
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode); 

  const [selectedActivity, setSelectedActivity] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [studentInfo, setStudentInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const navigation = useNavigation();

  const fetchStudentData = async () => {
    try {
      setLoading(true);
      
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('*')
        .eq('adm_no', user?.user_metadata?.adm_no || '')
        .single();

      if (studentError) throw studentError;
      if (!studentData) throw new Error('Student not found');

      setStudentInfo(studentData);
    } catch (error) {
      console.error('Error fetching student data:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to load student information',
        position: 'top',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStudentData();
  }, []);

  const handleEnroll = async () => {
    if (!selectedActivity) {
      Alert.alert('Error', 'Please select an activity first');
      return;
    }

    if (!studentInfo) {
      Alert.alert('Error', 'Student data not loaded yet');
      return;
    }

    setIsLoading(true);
    
    try {
      // Create the notification for the class teacher
      const { error: notificationError } = await supabase
        .from('notifications')
        .insert({
          title: 'Enrollment to a club',
          content: `Student ${studentInfo.name} (${studentInfo.adm_no}) wants to enroll in ${selectedActivity}`,
          recipient_type: 'class_teacher',
          recipient_id: studentInfo.class,
        });

      if (notificationError) throw notificationError;

      Toast.show({
        type: 'success',
        text1: 'Success',
        text2: 'Enrollment request sent to your class teacher',
        position: 'top',
      });
      setSelectedActivity('');
    } catch (error) {
      console.error('Error enrolling:', error);
      Toast.show({
        type: 'error',
        text1: 'Error',
        text2: 'Failed to send enrollment request',
        position: 'top',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#fff'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
      </View>
      </Screen>
    );
  }

  if (!studentInfo) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#fff'}>
      <View style={styles.errorContainer}>
        <MaterialIcons name="error-outline" size={48} color="#FF5252" />
        <Text style={styles.errorText}>Failed to load student data</Text>
        <TouchableOpacity style={styles.retryButton} onPress={fetchStudentData}>
          <Text style={styles.retryText}>Try Again</Text>
        </TouchableOpacity>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#fff'} topColor="#037f8c">
    <ScrollView style={styles.container}>
      {/* Header styled separately */}
      <View style={styles.headerContainer}>
        <Text style={styles.headerText}>Extracurricular</Text>
        <Text style={styles.subHeaderText}>Your Extracurriculars</Text>
      </View>
      <View style={styles.contentContainer}>
        <View style={styles.table}>
          <View style={styles.row}>
            <Text style={styles.cell}>Piano</Text>
            <Text style={styles.cell}>Week 1</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.cell}>Group Lessons</Text>
            <Text style={styles.cell}></Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.cell}>Chess</Text>
            <Text style={styles.cell}>Week 2</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.cell}>Beginners level</Text>
            <Text style={styles.cell}></Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.cell}>Drama</Text>
            <Text style={styles.cell}>Week 4</Text>
          </View>
        </View>

        <View style={styles.imageContainer}>
          <Image
            style={styles.image}
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/Ai.home.jpeg' }}
          />
          <Image
            style={styles.image}
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/C2.jpeg' }}
          />
          <Image
            style={styles.image}
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/intro.home.jpeg' }}
          />
          <Image
            style={styles.image}
            source={{ uri: 'https://mgtkcujpiitudmzldjsy.supabase.co/storage/v1/object/public/school360/Rob.kids.jpg' }}
          />
        </View>

        <View style={styles.dropdownContainer}>
          <Picker
            selectedValue={selectedActivity}
            onValueChange={(itemValue) => setSelectedActivity(itemValue)}
            style={styles.picker}
          >
            <Picker.Item label="Select an activity" value="" />
            <Picker.Item label="Piano" value="Piano" />
            <Picker.Item label="Chess" value="Chess" />
            <Picker.Item label="Drama" value="Drama" />
            <Picker.Item label="Group Lessons" value="Group Lessons" />
          </Picker>
        </View>

        <TouchableOpacity 
          style={[styles.button, (isLoading || !selectedActivity) && styles.disabledButton]} 
          onPress={handleEnroll}
          disabled={isLoading || !selectedActivity}
        >
          {isLoading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>Enroll to a new club</Text>
          )}
        </TouchableOpacity>
      </View>
      <Toast />
    </ScrollView>
    </Screen>
  );
};

const getStyles = (isDarkMode) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
    width: '100%',
    minWidth: 0,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
    width: '100%',
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: isDarkMode ? '#181A20' : '#fff',
    width: '100%',
  },
  errorText: {
    fontSize: 18,
    color: '#FF5252',
    marginVertical: 10,
    textAlign: 'center',
  },
  retryButton: {
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    padding: 12,
    borderRadius: 8,
    marginTop: 10,
  },
  retryText: {
    color: '#fff',
    fontSize: 16,
  },
  headerContainer: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    marginTop: 0,
    marginBottom: 20, // Add gap below header
    backgroundColor: '#037f8c',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  headerText: {
    fontSize: 22,
    fontWeight: '900',
    color: '#fff',
    flexShrink: 1,
    flexWrap: 'wrap',
    textAlign: 'center',
    width: '100%',
  },
  subHeaderText: {
    fontSize: 14,
    color: '#fff',
    textAlign: 'center',
    marginTop: 5,
    opacity: 0.9,
    flexShrink: 1,
    flexWrap: 'wrap',
    width: '100%',
  },
  contentContainer: {
    paddingHorizontal: '4%',
    paddingTop: 0,
    paddingBottom: 20,
    width: '100%',
    minWidth: 0,
  },
  table: {
    marginBottom: 20,
    width: '100%',
    minWidth: 0,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 20,
    borderBottomWidth: 1,
    borderBottomColor: isDarkMode ? '#23262F' : '#ccc',
    width: '100%',
    minWidth: 0,
    flexWrap: 'wrap',
  },
  cell: {
    fontSize: 16,
    color: isDarkMode ? '#FFF' : '#000',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    maxWidth: '50%',
  },
  imageContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    padding: 20,
    borderRadius: 8,
    marginBottom: 30,
    width: '100%',
    minWidth: 0,
  },
  image: {
    width: '47%',
    height: 140,
    marginBottom: 20,
    borderRadius: 8,
    minWidth: 120,
    maxWidth: '48%',
  },
  dropdownContainer: {
    marginBottom: 20,
    borderWidth: 1,
    borderColor: isDarkMode ? '#23262F' : '#ccc',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    width: '100%',
    minWidth: 0,
  },
  picker: {
    width: '100%',
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    color: isDarkMode ? '#FFF' : '#000',
    minWidth: 0,
  },
  button: {
    marginTop: 20,
    padding: 15,
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    alignItems: 'center',
    borderRadius: 8,
    width: '100%',
    minWidth: 0,
  },
  buttonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  disabledButton: {
    backgroundColor: isDarkMode ? '#23262F' : '#ccc',
  },
});

export default ExtracurricularScreen;