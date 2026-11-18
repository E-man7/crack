import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, TextInput, FlatList, Image, StyleSheet, Alert, ScrollView, ActivityIndicator, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { useTheme } from './ThemeContext';
import supabase from './supabase';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import profileUpload from './profileUpload';
import { Picker } from '@react-native-picker/picker';
import Screen from '../components/layout/Screen';

const RELATIONSHIP_OPTIONS = [
  'Father', 'Mother', 'Guardian'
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
    emergency_contact_full_name: '',
    emergency_contact_relationship: '',
    emergency_contact_phone_number: '',
    emergency_contact_alternate_phone: '',
    email: '',
    emergency_contact_is_primary: false,
  });
  const [editingContact, setEditingContact] = useState(false);
  const [showContactCreated, setShowContactCreated] = useState(false);
  const [createdContact, setCreatedContact] = useState(null);

  // Account settings
  const [email, setEmail] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Linked guardians/parents
  const [linked, setLinked] = useState([]);

  // Location
  const [homeAddress, setHomeAddress] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);

  // School info
  const [schoolInfo, setSchoolInfo] = useState(null);

  const [loading, setLoading] = useState(true);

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

      // Fetch emergency contacts from parents table (by adm_no)
      let { data: contactsData } = await supabase
        .from('parents')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .order('emergency_contact_is_primary', { ascending: false });
      setContacts(contactsData || []);

      // Fetch linked guardians/parents
      let { data: linkedData } = await supabase
        .from('linked_guardians')
        .select('id, full_name, relationship, phone_number')
        .eq('student_id', user.id);
      setLinked(linkedData || []);

      // Fetch address
      setHomeAddress(studentData?.home_address || '');

      // Fetch school info (remove grade, admission_year)
      setSchoolInfo({
        class: studentData?.class,
        assigned_teacher: studentData?.assigned_teacher,
      });

      // Fetch email for account settings
      setEmail(user.email);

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

  const formatPhoneNumber = (number) => {
  // Remove all non-digit characters
  let cleaned = number.replace(/\D/g, '');
  
  // If it starts with 0, replace with 254
  if (cleaned.startsWith('0')) {
    cleaned = '254' + cleaned.substring(1);
  }
  
  // If it doesn't start with 254, add it
  if (!cleaned.startsWith('254')) {
    cleaned = '254' + cleaned;
  }
  
  // Ensure it's the correct length (12 digits for +254 xxx xxx xxx)
  if (cleaned.length > 12) {
    cleaned = cleaned.substring(0, 12);
  }
  
  // Format as +254 XXX XXX XXX
  if (cleaned.length >= 3) {
    let formatted = '+' + cleaned.substring(0, 3);
    if (cleaned.length > 3) {
      formatted += ' ' + cleaned.substring(3, 6);
    }
    if (cleaned.length > 6) {
      formatted += ' ' + cleaned.substring(6, 9);
    }
    if (cleaned.length > 9) {
      formatted += ' ' + cleaned.substring(9, 12);
    }
    return formatted;
  }
  
  return '+' + cleaned;
};

const isValidKenyanPhoneNumber = (number) => {
  const cleaned = number.replace(/\D/g, '');
  // Check if it's a valid Kenyan phone number (after removing + and spaces)
  // Should be 254 followed by 9 digits, starting with 7 or 1
  const regex = /^254[17]\d{8}$/;
  return regex.test(cleaned);
};

  // Emergency Contact Handlers
  const handleContactSave = async () => {
  const { data: { user } } = await supabase.auth.getUser();

  // Validate required fields
  if (!contactForm.emergency_contact_full_name || !contactForm.emergency_contact_relationship || !contactForm.emergency_contact_phone_number) {
    Alert.alert('Fill all required fields');
    return;
  }

  // Format and validate phone numbers
  const formattedPhoneNumber = formatPhoneNumber(contactForm.emergency_contact_phone_number);
  if (!isValidKenyanPhoneNumber(formattedPhoneNumber)) {
    Alert.alert('Invalid Phone Number', 'Please enter a valid Kenyan phone number starting with +254 7xx xxx xxx');
    return;
  }

  // Format alternate phone number if provided
  let formattedAltPhone = contactForm.emergency_contact_alternate_phone;
  if (formattedAltPhone) {
    formattedAltPhone = formatPhoneNumber(formattedAltPhone);
    if (!isValidKenyanPhoneNumber(formattedAltPhone)) {
      Alert.alert('Invalid Alternate Phone Number', 'Please enter a valid Kenyan phone number starting with +254 7xx xxx xxx');
      return;
    }
  }

  // Only update, never insert
  const { data: parent, error: fetchError } = await supabase
    .from('parents')
    .select('*')
    .eq('adm_no', profile?.adm_no)
    .maybeSingle();

  if (fetchError) {
    Alert.alert('Error', fetchError.message);
    return;
  }

  if (!parent) {
    Alert.alert('Error', 'Parent entry does not exist for this admission number.');
    return;
  }

  // Update only emergency contact fields
  const { error } = await supabase
    .from('parents')
    .update({
      emergency_contact_full_name: contactForm.emergency_contact_full_name,
      emergency_contact_relationship: contactForm.emergency_contact_relationship,
      emergency_contact_phone_number: formattedPhoneNumber,
      emergency_contact_alternate_phone: formattedAltPhone,
      emergency_contact_is_primary: contactForm.emergency_contact_is_primary,
      email: contactForm.email,
    })
    .eq('adm_no', profile?.adm_no);

  if (error) {
    Alert.alert('Error', error.message);
    return;
  }

  setContactForm({
    id: null,
    emergency_contact_full_name: '',
    emergency_contact_relationship: '',
    emergency_contact_phone_number: '',
    emergency_contact_alternate_phone: '',
    email: '',
    emergency_contact_is_primary: false,
  });
  setEditingContact(false);

  // Refresh
  let { data: contactsData } = await supabase
    .from('parents')
    .select('*')
    .eq('adm_no', profile?.adm_no)
    .order('emergency_contact_is_primary', { ascending: false });
  setContacts(contactsData || []);

  setCreatedContact({
    ...parent,
    emergency_contact_full_name: contactForm.emergency_contact_full_name,
    emergency_contact_relationship: contactForm.emergency_contact_relationship,
    emergency_contact_phone_number: formattedPhoneNumber,
    emergency_contact_alternate_phone: formattedAltPhone,
    emergency_contact_is_primary: contactForm.emergency_contact_is_primary,
    email: contactForm.email,
  });
  setShowContactCreated(true);
  setTimeout(() => setShowContactCreated(false), 4000);
  Alert.alert('Success', 'Emergency contact details have been updated.');
};

const handleContactDelete = async (id) => {
  Alert.alert('Delete Contact', 'Are you sure?', [
    { text: 'Cancel' },
    {
      text: 'Delete', style: 'destructive', onPress: async () => {
        await supabase.from('parents').delete().eq('id', id);
        setContacts(contacts.filter(c => c.id !== id));
      }
    }
  ]);
};

const handleContactEdit = (contact) => {
  setContactForm({
    id: contact.id,
    emergency_contact_full_name: contact.emergency_contact_full_name,
    emergency_contact_relationship: contact.emergency_contact_relationship,
    emergency_contact_phone_number: contact.emergency_contact_phone_number,
    emergency_contact_alternate_phone: contact.emergency_contact_alternate_phone,
    email: contact.email,
    emergency_contact_is_primary: contact.emergency_contact_is_primary,
  });
  setEditingContact(true);
};

  // Fix the FlatList nesting issue by adding scrollEnabled={false} to the contacts FlatList
<FlatList
  data={contacts}
  keyExtractor={item => item.id}
  scrollEnabled={false} // Add this line to fix the nesting warning
  renderItem={({ item }) => (
    <View key={item.id} style={[styles.contactCard, { backgroundColor: isDarkMode ? '#23262F' : '#fff' }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.contactName, dynamicStyles.contactName]}>{item.emergency_contact_full_name} ({item.emergency_contact_relationship})</Text>
        <Text style={[styles.contactPhone, dynamicStyles.contactPhone]}>{item.emergency_contact_phone_number}</Text>
        {item.emergency_contact_alternate_phone ? <Text style={[styles.contactPhoneAlt, dynamicStyles.contactPhoneAlt]}>Alt: {item.emergency_contact_alternate_phone}</Text> : null}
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
  )}
  ListEmptyComponent={<Text style={dynamicStyles.emptyText}>No contacts yet.</Text>}
/>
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
    if (password !== confirmPassword) {
      Alert.alert('Passwords do not match');
      return;
    }
    const { error } = await supabase.auth.updateUser({ password });
    if (error) Alert.alert('Error', error.message);
    else Alert.alert('Password updated');
    setChangingPassword(false);
    setPassword('');
    setConfirmPassword('');
  };

  // Address
  const handleAddressSave = async () => {
    const user = supabase.auth.getUser ? (await supabase.auth.getUser()).data.user : supabase.auth.user();
    await supabase.from('users').update({ home_address: homeAddress }).eq('id', user.id);
    setEditingAddress(false);
    Alert.alert('Address updated');
  };

  // Logout
  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigation.replace('SignIn');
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

  if (loading) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: isDarkMode ? '#181A20' : '#fff' }}>
      <ActivityIndicator size="large" color="#0984e3" />
    </View>;
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#23262F' : '#fff'}>
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: isDarkMode ? '#23262F' : '#fff' }}
      // Android is edge-to-edge, so it needs padding too (the window no longer resizes).
      behavior={Platform.OS === 'web' ? undefined : 'padding'}
    >
      <FlatList
        ListHeaderComponent={
          <>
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
              {/* Contacts list will be rendered by FlatList below */}
              {/* Add/Edit Contact Form */}
              <View style={[styles.contactForm, { backgroundColor: isDarkMode ? '#181A20' : '#f4f6fa' }]}>
                <TextInput
                  placeholder="Full Name"
                  value={contactForm.emergency_contact_full_name}
                  onChangeText={t => setContactForm({ ...contactForm, emergency_contact_full_name: t })}
                  style={[styles.input, dynamicStyles.input]}
                  placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
                />
                <View style={[styles.input, { padding: 0, marginBottom: 8 }]}>
                  <Picker
                    selectedValue={contactForm.emergency_contact_relationship}
                    onValueChange={value => setContactForm({ ...contactForm, emergency_contact_relationship: value })}
                    style={{ color: isDarkMode ? '#FFF' : '#333' }}
                  >
                    <Picker.Item label="Select Relationship" value="" />
                    {RELATIONSHIP_OPTIONS.map(opt => (
                      <Picker.Item key={opt} label={opt} value={opt} />
                    ))}
                  </Picker>
                </View>
                <TextInput
                  placeholder="Phone Number (e.g., 0712345678)"
                  value={contactForm.emergency_contact_phone_number}
                  onChangeText={t => setContactForm({ ...contactForm, emergency_contact_phone_number: t })}
                  onBlur={() => {
                    if (contactForm.emergency_contact_phone_number) {
                      const formatted = formatPhoneNumber(contactForm.emergency_contact_phone_number);
                      setContactForm({ ...contactForm, emergency_contact_phone_number: formatted });
                    }
                  }}
                  style={[styles.input, dynamicStyles.input]}
                  keyboardType="phone-pad"
                  placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
                />
                <TextInput
                  placeholder="Alternate Phone (optional)"
                  value={contactForm.emergency_contact_alternate_phone}
                  onChangeText={t => setContactForm({ ...contactForm, emergency_contact_alternate_phone: t })}
                  onBlur={() => {
                    if (contactForm.emergency_contact_alternate_phone) {
                      const formatted = formatPhoneNumber(contactForm.emergency_contact_alternate_phone);
                      setContactForm({ ...contactForm, emergency_contact_alternate_phone: formatted });
                    }
                  }}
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
                  <TouchableOpacity onPress={() => setContactForm({ ...contactForm, emergency_contact_is_primary: !contactForm.emergency_contact_is_primary })}>
                    <Icon name={contactForm.emergency_contact_is_primary ? "checkbox-marked" : "checkbox-blank-outline"} size={20} color="#0984e3" />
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
                      id: null,
                      emergency_contact_full_name: '',
                      emergency_contact_relationship: '',
                      emergency_contact_phone_number: '',
                      emergency_contact_alternate_phone: '',
                      email: '',
                      emergency_contact_is_primary: false,
                    });
                  }}>
                    <Text style={dynamicStyles.cancelEdit}>Cancel Edit</Text>
                  </TouchableOpacity>
                )}
              </View>

              {showContactCreated && createdContact && (
                <View style={{
                  backgroundColor: '#d1fae5',
                  borderRadius: 8,
                  padding: 10,
                  marginBottom: 10,
                  borderWidth: 1,
                  borderColor: '#10b981'
                }}>
                  <Text style={{ color: '#065f46', fontWeight: 'bold', marginBottom: 4 }}>
                    Emergency Contact Created:
                  </Text>
                  <Text style={{ color: '#065f46' }}>
                    Name: {createdContact.emergency_contact_full_name}
                  </Text>
                  <Text style={{ color: '#065f46' }}>
                    Relationship: {createdContact.emergency_contact_relationship}
                  </Text>
                  <Text style={{ color: '#065f46' }}>
                    Phone: {createdContact.emergency_contact_phone_number}
                  </Text>
                  {createdContact.email ? (
                    <Text style={{ color: '#065f46' }}>
                      Email: {createdContact.email}
                    </Text>
                  ) : null}
                </View>
              )}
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
                <View style={{ flexDirection: 'column', gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <TextInput
                      value={password}
                      onChangeText={setPassword}
                      style={[styles.input, dynamicStyles.input, { flex: 1 }]}
                      placeholder="New Password"
                      secureTextEntry={!showPassword}
                      placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
                    />
                    <TouchableOpacity onPress={() => setShowPassword(v => !v)}>
                      <Icon name={showPassword ? "eye-off" : "eye"} size={22} color="#0984e3" />
                    </TouchableOpacity>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <TextInput
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      style={[styles.input, dynamicStyles.input, { flex: 1 }]}
                      placeholder="Confirm Password"
                      secureTextEntry={!showPassword}
                      placeholderTextColor={isDarkMode ? "#BBB" : "#888"}
                    />
                  </View>
                  <TouchableOpacity onPress={handlePasswordSave} style={{ alignSelf: 'flex-end', marginTop: 4 }}>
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

            {/* School Info */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, dynamicStyles.sectionTitle]}>School Info</Text>
              <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Class: {schoolInfo?.class || '-'}</Text>
              <Text style={[styles.infoLabel, dynamicStyles.infoLabel]}>Class Teacher: {schoolInfo?.assigned_teacher || '-'}</Text>
            </View>

            {/* Logout */}
            <View style={styles.section}>
              <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>Logout</Text>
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

                  {/* HIDE: Gallery and Camera options */}
                  {/* 
                  <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#23262F' : '#f0f0f0' }} onPress={pickFromGallery}>
                    <Icon name="image-multiple" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                    <Text style={{ marginLeft: 18, fontSize: 17, color: isDarkMode ? '#FFF' : '#444' }}>Choose from Gallery</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#23262F' : '#f0f0f0' }} onPress={takePhoto}>
                    <Icon name="camera" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
                    <Text style={{ marginLeft: 18, fontSize: 17, color: isDarkMode ? '#FFF' : '#444' }}>Take a Photo</Text>
                  </TouchableOpacity>
                  */}

                  <Text style={[{ marginTop: 20, marginBottom: 15, fontSize: 17, fontWeight: '800' }, dynamicStyles.modalTitle]}>select an avatar:</Text>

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
          </>
        }
        data={contacts}
        keyExtractor={item => item.id}
        renderItem={({ item }) => (
          <View key={item.id} style={[styles.contactCard, { backgroundColor: isDarkMode ? '#23262F' : '#fff' }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.contactName, dynamicStyles.contactName]}>{item.emergency_contact_full_name} ({item.emergency_contact_relationship})</Text>
              <Text style={[styles.contactPhone, dynamicStyles.contactPhone]}>{item.emergency_contact_phone_number}</Text>
              {item.emergency_contact_alternate_phone ? <Text style={[styles.contactPhoneAlt, dynamicStyles.contactPhoneAlt]}>Alt: {item.emergency_contact_alternate_phone}</Text> : null}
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
        )}
        ListEmptyComponent={<Text style={dynamicStyles.emptyText}>No contacts yet.</Text>}
        contentContainerStyle={{ padding: 16 }}
      />
      {/* ...existing code for modal... */}
    </KeyboardAvoidingView>
    </Screen>
  );
};

// Update styles for dark mode
const styles = StyleSheet.create({
  container: { 
    flex: 1, 
    paddingHorizontal: '4%', 
    paddingTop: 16, 
    paddingBottom: 16, 
    width: '100%', 
    minWidth: 0 
  },
  profileHeader: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    marginBottom: 20, 
    width: '100%', 
    minWidth: 0 
  },
  avatar: { 
    width: 80, 
    height: 80, 
    borderRadius: 40, 
    marginRight: 16, 
    backgroundColor: '#eee',
    minWidth: 60,
    minHeight: 60,
    maxWidth: 100,
    maxHeight: 100,
  },
  avatarLoader: { 
    position: 'absolute', 
    left: 30, 
    top: 30 
  },
  username: { 
    fontSize: 20, 
    fontWeight: 'bold', 
    color: '#0984e3', 
    marginRight: 8,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  usernameInput: { 
    borderBottomWidth: 1, 
    borderColor: '#0984e3', 
    fontSize: 18, 
    flex: 1, 
    marginRight: 8,
    minWidth: 0,
  },
  section: { 
    marginBottom: 24, 
    width: '100%', 
    minWidth: 0 
  },
  sectionTitle: { 
    fontSize: 18, 
    fontWeight: 'bold', 
    marginBottom: 8, 
    color: '#0984e3',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  contactCard: { 
    flexDirection: 'row', 
    alignItems: 'center', 
    borderRadius: 10, 
    padding: 10, 
    marginBottom: 8, 
    elevation: 2,
    width: '100%',
    minWidth: 0,
  },
  contactName: { 
    fontWeight: 'bold', 
    fontSize: 16,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  contactPhone: { 
    color: '#0984e3',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  contactPhoneAlt: { 
    color: '#888',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  contactEmail: { 
    color: '#888',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  contactForm: { 
    borderRadius: 10, 
    padding: 10, 
    marginTop: 10,
    width: '100%',
    minWidth: 0,
  },
  input: { 
    borderRadius: 8, 
    padding: 8, 
    marginBottom: 8, 
    borderWidth: 1, 
    flex: 1,
    minWidth: 0,
    width: '100%',
  },
  saveBtn: { 
    backgroundColor: '#0984e3', 
    borderRadius: 8, 
    padding: 10, 
    alignItems: 'center', 
    marginTop: 8,
    width: '100%',
    minWidth: 0,
  },
  infoLabel: { 
    fontSize: 16, 
    marginBottom: 4,
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
  },
  linkedCard: { 
    borderRadius: 8, 
    padding: 8, 
    marginBottom: 6, 
    elevation: 1,
    width: '100%',
    minWidth: 0,
  },
  logoutBtn: { 
    backgroundColor: '#0984e3', 
    borderRadius: 8, 
    padding: 12, 
    alignItems: 'center', 
    marginBottom: 8,
    width: '100%',
    minWidth: 0,
  },
  deactivateBtn: { 
    borderRadius: 8, 
    padding: 12, 
    alignItems: 'center', 
    borderWidth: 1, 
    borderColor: '#e74c3c',
    width: '100%',
    minWidth: 0,
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    width: '100%',
  },
  modalContent: {
    width: '90%',
    maxWidth: 500,
    backgroundColor: '#fff',
    borderRadius: 10,
    padding: 20,
    alignItems: 'center',
    elevation: 5,
    minWidth: 0,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    marginBottom: 15,
    color: '#0984e3',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
    textAlign: 'center',
  },
  modalButton: {
    backgroundColor: '#0984e3',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
    width: '100%',
    marginBottom: 10,
    minWidth: 0,
  },
  modalButtonText: {
    color: '#fff',
    fontWeight: 'bold',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
  },
  avatarList: {
    marginTop: 10,
    width: '100%',
    minWidth: 0,
  },
  avatarListTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 10,
    color: '#333',
    flexShrink: 1,
    flexWrap: 'wrap',
    minWidth: 0,
    width: '100%',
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
    minWidth: 40,
    minHeight: 40,
    maxWidth: 60,
    maxHeight: 60,
  },
});

export default Profile;