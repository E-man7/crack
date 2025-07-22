import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, TextInput, FlatList, Image, StyleSheet, Alert, ScrollView, ActivityIndicator, Modal } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { useTheme } from './ThemeContext';
import supabase from './supabase';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import profileUpload from './profileUpload';
import MapView, { Marker } from 'react-native-maps';
import { GooglePlacesAutocomplete } from 'react-native-google-places-autocomplete';
import * as Location from 'expo-location';

const RELATIONSHIP_OPTIONS = [
  'Guardian', 'Parent', 'Neighbor', 'Relative', 'Other'
];

const Profile = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const [profile, setProfile] = useState(null);
  const [profilePic, setProfilePic] = useState(null);
  const [username, setUsername] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showImagePickerModal, setShowImagePickerModal] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);

  // Emergency Contacts
  const [contacts, setContacts] = useState([]);
  const [contactForm, setContactForm] = useState({
    id: null,
    full_name: '',
    relationship: '',
    phone_number: '',
    alternate_phone_number: '',
    email: '',
    is_primary: false,
  });
  const [editingContact, setEditingContact] = useState(false);

  // Account settings
  const [email, setEmail] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [password, setPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);

  // Linked guardians/parents
  const [linked, setLinked] = useState([]);

  // Location
  const [homeAddress, setHomeAddress] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);

  // School info
  const [schoolInfo, setSchoolInfo] = useState(null);

  // Drop-off Location
  const [dropOffLatitude, setDropOffLatitude] = useState(null);
  const [dropOffLongitude, setDropOffLongitude] = useState(null);
  const [editingDropOffLocation, setEditingDropOffLocation] = useState(false);
  const [showDropOffMapModal, setShowDropOffMapModal] = useState(false);
  const [mapRegion, setMapRegion] = useState(null);

  const [loading, setLoading] = useState(true);

  // Fetch profile and contacts
  useEffect(() => {
    (async () => {
      setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        Alert.alert('Not signed in');
        navigation.replace('SignIn');
        return;
      }
      // Fetch student profile (use students table)
      let { data: studentData } = await supabase
        .from('students')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .single();
      setProfile(studentData);
      setProfilePic(studentData?.profile_image || null);
      setUsername(studentData?.name || '');

      // Fetch contacts
      let { data: contactsData } = await supabase
        .from('emergency_contacts')
        .select('*')
        .eq('user_id', user.id)
        .order('is_primary', { ascending: false });
      setContacts(contactsData || []);

      // Fetch linked guardians/parents
      let { data: linkedData } = await supabase
        .from('linked_guardians')
        .select('id, full_name, relationship, phone_number')
        .eq('student_id', user.id);
      setLinked(linkedData || []);

      // Fetch address
      setHomeAddress(studentData?.home_address || '');

      // Fetch school info
      setSchoolInfo({
        grade: studentData?.grade,
        class: studentData?.class,
        admission_year: studentData?.admission_year,
        assigned_teacher: studentData?.assigned_teacher,
      });

      // Fetch drop-off location
      setDropOffLatitude(studentData?.drop_off_latitude || null);
      setDropOffLongitude(studentData?.drop_off_longitude || null);

      setLoading(false);
    })();
  }, []);

  // Fetch avatars from Supabase storage
  const fetchAvatars = async () => {
    try {
      setLoadingAvatars(true);
      const { data, error } = await supabase
        .storage
        .from('avatars')
        .list('students', {
          limit: 100,
          offset: 0,
          sortBy: { column: 'name', order: 'asc' },
        });

      if (error) throw error;

      const avatarUrls = await Promise.all(
        data.map(async (file) => {
          const { data: { publicUrl } } = supabase
            .storage
            .from('avatars')
            .getPublicUrl(`students/${file.name}`);
          return {
            uri: publicUrl,
            name: file.name
          };
        })
      );

      setAvatars(avatarUrls);
    } catch (error) {
      console.error('Error fetching avatars:', error);
    } finally {
      setLoadingAvatars(false);
    }
  };

  // Emergency Contact Handlers
  const handleContactSave = async () => {
    const user = supabase.auth.getUser ? (await supabase.auth.getUser()).data.user : supabase.auth.user();
    if (!contactForm.full_name || !contactForm.relationship || !contactForm.phone_number) {
      Alert.alert('Fill all required fields');
      return;
    }
    if (editingContact && contactForm.id) {
      // Update
      const { error } = await supabase
        .from('emergency_contacts')
        .update({
          ...contactForm,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contactForm.id);
      if (error) Alert.alert('Error', error.message);
    } else {
      // Insert
      const { error } = await supabase
        .from('emergency_contacts')
        .insert([{
          user_id: user.id,
          full_name: contactForm.full_name,
          relationship: contactForm.relationship,
          phone_number: contactForm.phone_number,
          alternate_phone_number: contactForm.alternate_phone_number,
          email: contactForm.email,
          is_primary: contactForm.is_primary,
        }]);
      if (error) Alert.alert('Error', error.message);
    }
    setContactForm({
      id: null, full_name: '', relationship: '', phone_number: '', alternate_phone_number: '', email: '', is_primary: false
    });
    setEditingContact(false);
    // Refresh
    let { data: contactsData } = await supabase
      .from('emergency_contacts')
      .select('*')
      .eq('user_id', user.id)
      .order('is_primary', { ascending: false });
    setContacts(contactsData || []);
  };

  const handleContactEdit = (contact) => {
    setContactForm(contact);
    setEditingContact(true);
  };

  const handleContactDelete = async (id) => {
    console.trace('handleContactDelete called');
    Alert.alert('Delete Contact', 'Are you sure?', [
      { text: 'Cancel' },
      {
        text: 'Delete', style: 'destructive', onPress: async () => {
          await supabase.from('emergency_contacts').delete().eq('id', id);
          setContacts(prevContacts => {
            if (!Array.isArray(prevContacts)) return [];
            const newContacts = [];
            for (let i = 0; i < prevContacts.length; i++) {
              if (prevContacts[i].id !== id) newContacts.push(prevContacts[i]);
            }
            return newContacts;
          });
        }
      }
    ]);
  };

  const handleImagePress = async () => {
    setShowImagePickerModal(true);
    await fetchAvatars();
  };

  // Use the same upload logic as Home.js
  const uploadAndUpdateProfileImage = async (uri) => {
    try {
      setUploading(true);
      const { data: { user } } = await supabase.auth.getUser();
      const result = await profileUpload.pickProfileFile(user.user_metadata.adm_no, 'student');
      if (result.success) {
        const { error } = await supabase
          .from('students')
          .update({ profile_image: result.publicUrl })
          .eq('adm_no', user.user_metadata.adm_no);

        if (error) throw error;

        setProfilePic(result.publicUrl);
        Alert.alert('Success', 'Profile image updated successfully');
      } else {
        throw new Error(result.error || 'Failed to upload image');
      }
    } catch (error) {
      console.error('Error uploading image:', error);
      Alert.alert('Error', 'Failed to upload and update profile image');
    } finally {
      setUploading(false);
    }
  };

  const selectAvatar = async (avatarUri) => {
    setShowImagePickerModal(false);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase
        .from('students')
        .update({ profile_image: avatarUri })
        .eq('adm_no', user.user_metadata.adm_no);

      if (error) throw error;

      setProfilePic(avatarUri);
      Alert.alert('Success', 'Profile image updated successfully');
    } catch (error) {
      console.error('Error updating profile image:', error);
      Alert.alert('Error', 'Failed to update profile image');
    }
  };

  // Username
  const handleUsernameSave = async () => {
    const user = supabase.auth.getUser ? (await supabase.auth.getUser()).data.user : supabase.auth.user();
    await supabase.from('users').update({ username }).eq('id', user.id);
    Alert.alert('Username updated');
  };

  // Email
  const handleEmailSave = async () => {
    // Use Supabase auth update
    const { error } = await supabase.auth.updateUser({ email });
    if (error) Alert.alert('Error', error.message);
    else Alert.alert('Email updated');
    setChangingEmail(false);
  };

  // Password
  const handlePasswordSave = async () => {
    if (!password || password.length < 6) {
      Alert.alert('Password too short');
      return;
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) Alert.alert('Error', error.message);
    else Alert.alert('Password updated');
    setChangingPassword(false);
    setPassword('');
  };

  // Address
  const handleAddressSave = async () => {
    const user = supabase.auth.getUser ? (await supabase.auth.getUser()).data.user : supabase.auth.user();
    await supabase.from('users').update({ home_address: homeAddress }).eq('id', user.id);
    setEditingAddress(false);
    Alert.alert('Address updated');
  };

  // Drop-off Location
  const handleSaveDropOffLocation = async (lat, lng) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      await supabase
        .from('students')
        .update({ drop_off_latitude: lat, drop_off_longitude: lng })
        .eq('adm_no', user.user_metadata.adm_no);
      setDropOffLatitude(lat);
      setDropOffLongitude(lng);
      setShowDropOffMapModal(false);
      Alert.alert('Success', 'Drop-off location updated!');
    } catch (error) {
      Alert.alert('Error', 'Could not update drop-off location.');
    }
  };

  // Logout
  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigation.replace('SignIn');
  };

  // Deactivate
  const handleDeactivate = async () => {
    Alert.alert('Deactivate Account', 'Are you sure? You can reactivate by contacting admin.', [
      { text: 'Cancel' },
      {
        text: 'Deactivate', style: 'destructive', onPress: async () => {
          const user = supabase.auth.getUser ? (await supabase.auth.getUser()).data.user : supabase.auth.user();
          await supabase.from('users').update({ is_active: false }).eq('id', user.id);
          await supabase.auth.signOut();
          navigation.replace('SignIn');
        }
      }
    ]);
  };

  const dynamicStyles = {
    container: {
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
    },
    sectionTitle: {
      color: isDarkMode ? '#FFF' : '#0984e3',
    },
    infoLabel: {
      color: isDarkMode ? '#FFF' : '#333',
    },
    contactName: {
      color: isDarkMode ? '#FFF' : '#333',
    },
    contactPhone: {
      color: isDarkMode ? '#FFF' : '#0984e3',
    },
    contactPhoneAlt: {
      color: isDarkMode ? '#FFF' : '#888',
    },
    contactEmail: {
      color: isDarkMode ? '#FFF' : '#888',
    },
    input: {
      color: isDarkMode ? '#FFF' : '#333',
      backgroundColor: isDarkMode ? '#23262F' : '#fff',
      borderColor: isDarkMode ? '#23262F' : '#eee',
    },
    usernameInput: {
      color: isDarkMode ? '#FFF' : '#0984e3',
      borderColor: isDarkMode ? '#FFF' : '#0984e3',
    },
    modalTitle: {
      color: isDarkMode ? '#FFF' : '#0984e3',
    },
    modalButtonText: {
      color: isDarkMode ? '#FFF' : '#fff',
    },
    avatarListTitle: {
      color: isDarkMode ? '#FFF' : '#333',
    },
    cancelEdit: {
      color: isDarkMode ? '#e74c3c' : '#e74c3c',
    },
    emptyText: {
      color: isDarkMode ? '#FFF' : '#888',
    }
  };

  const pickFromGallery = async () => {
    setShowImagePickerModal(false);
    const { data: { user } } = await supabase.auth.getUser();
    const result = await profileUpload.pickProfileFile(user.user_metadata.adm_no, 'student');
    if (result.success && result.publicUrl) {
      setProfilePic(result.publicUrl);
      Alert.alert('Success', 'Profile image updated successfully');
      // Optionally update in DB if not handled in profileUpload
      await supabase
        .from('students')
        .update({ profile_image: result.publicUrl })
        .eq('adm_no', user.user_metadata.adm_no);
    } else if (result.error) {
      Alert.alert('Error', result.error);
    }
  };

  const takePhoto = async () => {
    setShowImagePickerModal(false);
    const { data: { user } } = await supabase.auth.getUser();
    const result = await profileUpload.takeProfilePhoto(user.user_metadata.adm_no, 'student');
    if (result.success && result.publicUrl) {
      setProfilePic(result.publicUrl);
      Alert.alert('Success', 'Profile image updated successfully');
      // Optionally update in DB if not handled in profileUpload
      await supabase
        .from('students')
        .update({ profile_image: result.publicUrl })
        .eq('adm_no', user.user_metadata.adm_no);
    } else if (result.error) {
      Alert.alert('Error', result.error);
    }
  };

  const getDeviceLocation = async () => {
    try {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission denied', 'Location permission is required to set drop-off location.');
        return { latitude: 0, longitude: 0 };
      }
      let location = await Location.getCurrentPositionAsync({});
      return {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };
    } catch (error) {
      Alert.alert('Error', 'Could not get device location.');
      return { latitude: 0, longitude: 0 };
    }
  };

  if (loading) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: isDarkMode ? '#181A20' : '#fff' }}>
      <ActivityIndicator size="large" color="#0984e3" />
    </View>;
  }

  return (
    <ScrollView style={[styles.container, dynamicStyles.container]}>
      {/* Profile Picture & Username */}
      <View style={styles.profileHeader}>
        <TouchableOpacity onPress={handleImagePress}>
          {profilePic ? (
            <Image
              source={{ uri: profilePic }}
              style={styles.avatar}
            />
          ) : (
            <View style={[styles.avatar, { justifyContent: 'center', alignItems: 'center', backgroundColor: isDarkMode ? '#23262F' : '#eee' }]}>
              <Icon name="camera-plus" size={40} color={isDarkMode ? "#0984e3" : "#888"} />
            </View>
          )}
          {uploading && <ActivityIndicator style={styles.avatarLoader} color="#0984e3" />}
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TextInput
              value={username}
              onChangeText={setUsername}
              style={[styles.usernameInput, dynamicStyles.usernameInput]}
              placeholder="Username"
              placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
            />
            <TouchableOpacity onPress={handleUsernameSave}>
              <Icon name="check" size={22} color="#0984e3" />
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Emergency Contacts */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>Emergency Contacts</Text>
        {(contacts && contacts.length === 0) ? (
          <Text style={dynamicStyles.emptyText}>No contacts yet.</Text>
        ) : (
          (Array.isArray(contacts) ? contacts : []).map(item => (
            <View key={item.id} style={[styles.contactCard, { backgroundColor: isDarkMode ? '#23262F' : '#fff' }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.contactName, dynamicStyles.contactName]}>{item.full_name} ({item.relationship})</Text>
                <Text style={[styles.contactPhone, dynamicStyles.contactPhone]}>{item.phone_number}</Text>
                {item.alternate_phone_number ? <Text style={[styles.contactPhoneAlt, dynamicStyles.contactPhoneAlt]}>Alt: {item.alternate_phone_number}</Text> : null}
                {item.email ? <Text style={[styles.contactEmail, dynamicStyles.contactEmail]}>{item.email}</Text> : null}
              </View>
              <View style={{ flexDirection: 'row' }}>
                <TouchableOpacity onPress={() => handleContactEdit(item)}>
                  <Icon name="pencil" size={20} color="#0984e3" />
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleContactDelete(item.id)} style={{ marginLeft: 10 }}>
                  <Icon name="delete" size={20} color="#e74c3c" />
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
        {/* Add/Edit Contact Form */}
        <View style={[styles.contactForm, { backgroundColor: isDarkMode ? '#181A20' : '#f4f6fa' }]}>
          <TextInput
            placeholder="Full Name"
            value={contactForm.full_name}
            onChangeText={t => setContactForm({ ...contactForm, full_name: t })}
            style={[styles.input, dynamicStyles.input]}
            placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
          />
          <TextInput
            placeholder="Relationship"
            value={contactForm.relationship}
            onChangeText={t => setContactForm({ ...contactForm, relationship: t })}
            style={[styles.input, dynamicStyles.input]}
            placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
          />
          <TextInput
            placeholder="Phone Number"
            value={contactForm.phone_number}
            onChangeText={t => setContactForm({ ...contactForm, phone_number: t })}
            style={[styles.input, dynamicStyles.input]}
            keyboardType="phone-pad"
            placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
          />
          <TextInput
            placeholder="Alternate Phone (optional)"
            value={contactForm.alternate_phone_number}
            onChangeText={t => setContactForm({ ...contactForm, alternate_phone_number: t })}
            style={[styles.input, dynamicStyles.input]}
            keyboardType="phone-pad"
            placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
          />
          <TextInput
            placeholder="Email (optional)"
            value={contactForm.email}
            onChangeText={t => setContactForm({ ...contactForm, email: t })}
            style={[styles.input, dynamicStyles.input]}
            keyboardType="email-address"
            placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <TouchableOpacity onPress={() => setContactForm({ ...contactForm, is_primary: !contactForm.is_primary })}>
              <Icon name={contactForm.is_primary ? "checkbox-marked" : "checkbox-blank-outline"} size={20} color="#0984e3" />
            </TouchableOpacity>
            <Text style={{ marginLeft: 8, color: isDarkMode ? '#FFF' : '#333' }}>Primary Contact</Text>
          </View>
          <TouchableOpacity
            style={styles.saveBtn}
            onPress={handleContactSave}
          >
            <Text style={{ color: '#fff', fontWeight: 'bold' }}>{editingContact ? 'Update' : 'Add'} Contact</Text>
          </TouchableOpacity>
          {editingContact && (
            <TouchableOpacity onPress={() => {
              setEditingContact(false);
              setContactForm({
                id: null, full_name: '', relationship: '', phone_number: '', alternate_phone_number: '', email: '', is_primary: false
              });
            }}>
              <Text style={dynamicStyles.cancelEdit}>Cancel Edit</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Account Settings */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>Account Settings</Text>
        {/* Email */}
        {changingEmail ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              style={[styles.input, dynamicStyles.input]}
              placeholder="Email"
              keyboardType="email-address"
              placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
            />
            <TouchableOpacity onPress={handleEmailSave}>
              <Icon name="check" size={22} color="#0984e3" />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Email: {email}</Text>
            <TouchableOpacity onPress={() => setChangingEmail(true)}>
              <Icon name="pencil" size={18} color="#0984e3" />
            </TouchableOpacity>
          </View>
        )}
        {/* Password */}
        {changingPassword ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TextInput
              value={password}
              onChangeText={setPassword}
              style={[styles.input, dynamicStyles.input]}
              placeholder="New Password"
              secureTextEntry
              placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
            />
            <TouchableOpacity onPress={handlePasswordSave}>
              <Icon name="check" size={22} color="#0984e3" />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
            <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Password: ******</Text>
            <TouchableOpacity onPress={() => setChangingPassword(true)}>
              <Icon name="pencil" size={18} color="#0984e3" />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Linked Guardians/Parents */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>Linked Guardians/Parents</Text>
        {linked.length === 0 ? (
          <Text style={dynamicStyles.emptyText}>No linked guardians/parents.</Text>
        ) : (
          linked.map(l => (
            <View key={l.id} style={[styles.linkedCard, { backgroundColor: isDarkMode ? '#23262F' : '#fff' }]}>
              <Text style={[styles.contactName, dynamicStyles.contactName]}>{l.full_name} ({l.relationship})</Text>
              <Text style={[styles.contactPhone, dynamicStyles.contactPhone]}>{l.phone_number}</Text>
            </View>
          ))
        )}
      </View>

      {/* Location */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>Home Address</Text>
        {editingAddress ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <TextInput
              value={homeAddress}
              onChangeText={setHomeAddress}
              style={[styles.input, dynamicStyles.input]}
              placeholder="Home Address"
              placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
            />
            <TouchableOpacity onPress={handleAddressSave}>
              <Icon name="check" size={22} color="#0984e3" />
            </TouchableOpacity>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>{homeAddress || 'No address set'}</Text>
            <TouchableOpacity onPress={() => setEditingAddress(true)}>
              <Icon name="pencil" size={18} color="#0984e3" />
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Drop-off Location */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>Drop-off Location</Text>
        {dropOffLatitude && dropOffLongitude ? (
          <View>
            <MapView
              style={{ width: '100%', height: 180, borderRadius: 12, marginBottom: 10 }}
              region={{
                latitude: dropOffLatitude,
                longitude: dropOffLongitude,
                latitudeDelta: 0.005,
                longitudeDelta: 0.005,
              }}
              pointerEvents="none"
            >
              <Marker coordinate={{ latitude: dropOffLatitude, longitude: dropOffLongitude }} />
            </MapView>
            <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Lat: {dropOffLatitude.toFixed(6)}, Lng: {dropOffLongitude.toFixed(6)}</Text>
          </View>
        ) : (
          <Text style={dynamicStyles.emptyText}>No drop-off location set.</Text>
        )}
        <TouchableOpacity
          style={[styles.saveBtn, { marginTop: 10 }]}
          onPress={async () => {
            // Default to current location if not set
            let coords = { latitude: dropOffLatitude, longitude: dropOffLongitude };
            if (!dropOffLatitude || !dropOffLongitude) {
              coords = await getDeviceLocation();
            }
            setMapRegion({
              latitude: coords.latitude,
              longitude: coords.longitude,
              latitudeDelta: 0.005,
              longitudeDelta: 0.005,
            });
            setShowDropOffMapModal(true);
          }}
        >
          <Text style={{ color: '#fff', fontWeight: 'bold' }}>{dropOffLatitude && dropOffLongitude ? 'Change' : 'Set'} Drop-off Location</Text>
        </TouchableOpacity>
      </View>

      {/* School Info */}
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>School Info</Text>
        <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Grade: {schoolInfo?.grade || '-'}</Text>
        <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Class: {schoolInfo?.class || '-'}</Text>
        <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Admission Year: {schoolInfo?.admission_year || '-'}</Text>
        <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Assigned Teacher: {schoolInfo?.assigned_teacher || '-'}</Text>
      </View>

      {/* Logout / Deactivate */}
      <View style={styles.section}>
        <TouchableOpacity
          style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#e74c3c', padding: 12, borderRadius: 8 }}
          onPress={handleLogout}
        >
          <Icon name="logout" size={22} color="#fff" style={{ marginRight: 8 }} />
          <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 16 }}>Logout</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.deactivateBtn, { backgroundColor: isDarkMode ? '#23262F' : '#fff' }]} onPress={handleDeactivate}>
          <Text style={{ color: '#e74c3c', fontWeight: 'bold' }}>Deactivate Account</Text>
        </TouchableOpacity>
      </View>

      {/* Image Picker Modal */}
      <Modal
        visible={showImagePickerModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowImagePickerModal(false)}
      >
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.7)' }}>
          <View style={{ width: '85%', backgroundColor: isDarkMode ? '#23262F' : 'white', borderRadius: 16, padding: 25 }}>
            <Text style={[{ fontSize: 20, fontWeight: '800', marginBottom: 25, textAlign: 'center' }, dynamicStyles.modalTitle]}>Choose Profile Image</Text>

            <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#23262F' : '#f0f0f0' }} onPress={pickFromGallery}>
              <Icon name="image-multiple" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={{ marginLeft: 18, fontSize: 17, color: isDarkMode ? '#FFF' : '#444' }}>Choose from Gallery</Text>
            </TouchableOpacity>

            <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#23262F' : '#f0f0f0' }} onPress={takePhoto}>
              <Icon name="camera" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={{ marginLeft: 18, fontSize: 17, color: isDarkMode ? '#FFF' : '#444' }}>Take a Photo</Text>
            </TouchableOpacity>

            <Text style={[{ marginTop: 20, marginBottom: 15, fontSize: 17, fontWeight: '800' }, dynamicStyles.modalTitle]}>Or select an avatar:</Text>

            {loadingAvatars ? (
              <ActivityIndicator size="small" color={isDarkMode ? "#0984e3" : "#037f8c"} />
            ) : (
              <FlatList
                data={avatars}
                horizontal
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item) => item.name}
                renderItem={({ item }) => (
                  <TouchableOpacity onPress={() => selectAvatar(item.uri)}>
                    <Image source={{ uri: item.uri }} style={{ width: 65, height: 65, borderRadius: 32.5, marginRight: 12, borderWidth: 3, borderColor: isDarkMode ? '#0984e3' : '#037f8c' }} />
                  </TouchableOpacity>
                )}
                contentContainerStyle={{ paddingVertical: 12 }}
              />
            )}

            <TouchableOpacity
              style={{ marginTop: 25, padding: 12, backgroundColor: isDarkMode ? '#0984e3' : '#037f8c', borderRadius: 8, alignItems: 'center' }}
              onPress={() => setShowImagePickerModal(false)}
            >
              <Text style={dynamicStyles.modalButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Drop-off Location Map Modal */}
      <Modal
        visible={showDropOffMapModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowDropOffMapModal(false)}
      >
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.7)' }}>
          <View style={{ width: '95%', backgroundColor: isDarkMode ? '#23262F' : 'white', borderRadius: 16, padding: 10, maxHeight: '90%' }}>
            <Text style={[{ fontSize: 20, fontWeight: '800', marginBottom: 10, textAlign: 'center' }, dynamicStyles.modalTitle]}>Select Drop-off Location</Text>
            <GooglePlacesAutocomplete
              placeholder="Search for a place"
              onPress={(data, details = null) => {
                // Get lat/lng from details
                const lat = details.geometry.location.lat;
                const lng = details.geometry.location.lng;
                setMapRegion({
                  latitude: lat,
                  longitude: lng,
                  latitudeDelta: 0.005,
                  longitudeDelta: 0.005,
                });
              }}
              fetchDetails={true}
              query={{
                key: 'AIzaSyCBU2HSaYp0yzTk0GK0a3kbdpKILpnW1-c',
                language: 'en',
              }}
              styles={{
                textInputContainer: {},
                textInput: { color: isDarkMode ? '#FFF' : '#333', backgroundColor: isDarkMode ? '#23262F' : '#f4f6fa' },
                listView: { backgroundColor: isDarkMode ? '#23262F' : '#fff' },
              }}
              filterReverseGeocodingByTypes={[]}
              predefinedPlaces={[]}
            />
            <MapView
              style={{ width: '100%', height: 250, borderRadius: 12, marginTop: 10 }}
              region={mapRegion}
              onRegionChangeComplete={setMapRegion}
              onPress={e => {
                const { latitude, longitude } = e.nativeEvent.coordinate;
                setMapRegion({
                  latitude,
                  longitude,
                  latitudeDelta: 0.005,
                  longitudeDelta: 0.005,
                });
              }}
            >
              {mapRegion && <Marker coordinate={{ latitude: mapRegion.latitude, longitude: mapRegion.longitude }} draggable
                onDragEnd={e => {
                  const { latitude, longitude } = e.nativeEvent.coordinate;
                  setMapRegion({
                    latitude,
                    longitude,
                    latitudeDelta: 0.005,
                    longitudeDelta: 0.005,
                  });
                }}
              />}
            </MapView>
            <TouchableOpacity
              style={[styles.saveBtn, { marginTop: 15 }]}
              onPress={() => handleSaveDropOffLocation(mapRegion.latitude, mapRegion.longitude)}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>Save Location</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{ marginTop: 10, alignItems: 'center' }}
              onPress={() => setShowDropOffMapModal(false)}
            >
              <Text style={dynamicStyles.modalButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

// Update styles for dark mode
const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  profileHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 },
  avatar: { width: 80, height: 80, borderRadius: 40, marginRight: 16, backgroundColor: '#eee' },
  avatarLoader: { position: 'absolute', left: 30, top: 30 },
  username: { fontSize: 20, fontWeight: 'bold', color: '#0984e3', marginRight: 8 },
  usernameInput: { borderBottomWidth: 1, borderColor: '#0984e3', fontSize: 18, flex: 1, marginRight: 8 },
  section: { marginBottom: 24 },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 8, color: '#0984e3' },
  contactCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, padding: 10, marginBottom: 8, elevation: 2 },
  contactName: { fontWeight: 'bold', fontSize: 16 },
  contactPhone: { color: '#0984e3' },
  contactPhoneAlt: { color: '#888' },
  contactEmail: { color: '#888' },
  contactForm: { borderRadius: 10, padding: 10, marginTop: 10 },
  input: { borderRadius: 8, padding: 8, marginBottom: 8, borderWidth: 1, flex: 1 },
  saveBtn: { backgroundColor: '#0984e3', borderRadius: 8, padding: 10, alignItems: 'center', marginTop: 8 },
  infoLabel: { fontSize: 16, marginBottom: 4 },
  linkedCard: { borderRadius: 8, padding: 8, marginBottom: 6, elevation: 1 },
  logoutBtn: { backgroundColor: '#e74c3c', borderRadius: 8, padding: 12, alignItems: 'center', marginBottom: 8 },
  deactivateBtn: { borderRadius: 8, padding: 12, alignItems: 'center', borderWidth: 1, borderColor: '#e74c3c' },
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
  },
  modalContent: {
    width: '80%',
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 20,
    alignItems: 'center',
    elevation: 5,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 15,
    color: '#0984e3',
  },
  modalButton: {
    backgroundColor: '#0984e3',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
    width: '100%',
    marginBottom: 10,
  },
  modalButtonText: {
    color: '#fff',
    fontWeight: 'bold',
  },
  avatarList: {
    marginTop: 10,
    width: '100%',
  },
  avatarListTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 10,
    color: '#333',
  },
  avatarOption: {
    marginRight: 10,
  },
  avatarThumbnail: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 2,
    borderColor: '#0984e3',
  },
});

export default Profile;