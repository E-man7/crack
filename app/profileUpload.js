// ProfileScreen.js
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
  Modal,
  FlatList,
} from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import supabase from './supabase'; // Ensure this points to your supabase client

// Prevent splash screen from auto-hiding
SplashScreen.preventAutoHideAsync();

const AVATAR_SIZE = 120;
const THUMBNAIL_SIZE = 80;

export default function ProfileScreen() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [avatarModalVisible, setAvatarModalVisible] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [avatarsLoading, setAvatarsLoading] = useState(false);
  const [userType, setUserType] = useState('student'); // or 'teacher' — get from your auth/user data

  // Fetch user on mount
  useEffect(() => {
    let isMounted = true;

    const fetchUser = async () => {
      try {
        const { data: { user }, error } = await supabase.auth.getUser();
        if (isMounted) {
          if (error) {
            console.error('Auth error:', error);
          } else if (user) {
            setUser(user);
            // If you store user_type in metadata, use it:
            // setUserType(user.user_metadata?.user_type || 'student');
          }
        }
      } catch (err) {
        console.error('Unexpected auth error:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
          SplashScreen.hideAsync(); // Always hide, even on error or no user
        }
      }
    };

    fetchUser();

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (session?.user) {
          setUser(session.user);
        } else {
          setUser(null);
        }
      }
    );

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Handle image upload (gallery or camera)
  const handleUpload = async (source) => {
    if (!user) {
      Alert.alert('Not logged in', 'Please log in to update your profile.');
      return;
    }

    setUploading(true);
    try {
      let result;
      if (source === 'camera') {
        result = await uploadWithRetry(user.id, 'camera', 3);
      } else {
        result = await uploadWithRetry(user.id, 'gallery', 3);
      }

      if (result.success) {
        // Update avatar in auth metadata
        const updateResult = await updateUserProfileImage(
          user.id,
          result.publicUrl,
          userType
        );

        if (updateResult.success) {
          // Update local user state to reflect new avatar
          setUser(prev => ({
            ...prev,
            user_metadata: {
              ...prev.user_metadata,
              avatar_url: result.publicUrl,
            },
          }));
          Alert.alert('Success', 'Profile picture updated!');
        } else {
          Alert.alert('Update Failed', updateResult.error);
        }
      } else {
        Alert.alert('Upload Failed', result.error || 'Unknown error');
      }
    } catch (error) {
      console.error('Upload error:', error);
      Alert.alert('Error', error.message || 'Failed to upload image.');
    } finally {
      setUploading(false);
    }
  };

  // Open avatar selection modal
  const openAvatarSelection = async () => {
    if (!user) {
      Alert.alert('Not logged in', 'Please log in to update your profile.');
      return;
    }

    setAvatarsLoading(true);
    setAvatarModalVisible(true);

    const result = await fetchAvatars(userType);
    if (result.success && result.avatars) {
      setAvatars(result.avatars);
    } else {
      Alert.alert('Failed', result.error || 'Could not load avatars.');
      setAvatars([]);
    }
    setAvatarsLoading(false);
  };

  // Select an avatar from the modal
  const handleSelectAvatar = async (avatarUri) => {
    if (!user) return;

    setUploading(true);
    setAvatarModalVisible(false);

    const result = await selectAvatar(user.id, avatarUri, userType);
    if (result.success) {
      setUser(prev => ({
        ...prev,
        user_metadata: {
          ...prev.user_metadata,
          avatar_url: avatarUri,
        },
      }));
      Alert.alert('Success', 'Avatar updated!');
    } else {
      Alert.alert('Error', result.error || 'Failed to set avatar.');
    }
    setUploading(false);
  };

  // Get current avatar URL (fallback to default)
  const currentAvatar = user?.user_metadata?.avatar_url ||
    'https://via.placeholder.com/150?text=No+Image';

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#007AFF" />
        <Text>Loading profile...</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Avatar Display */}
      <View style={styles.avatarContainer}>
        <Image
          source={{ uri: currentAvatar }}
          style={styles.avatar}
          onError={(e) => console.log('Image load error:', e.nativeEvent.error)}
        />
        {uploading && (
          <View style={styles.uploadingOverlay}>
            <ActivityIndicator color="white" />
          </View>
        )}
      </View>

      {/* User Info */}
      <Text style={styles.name}>
        {user?.user_metadata?.full_name || user?.email || 'User'}
      </Text>
      <Text style={styles.email}>{user?.email}</Text>

      {/* Action Buttons */}
      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={[styles.button, styles.galleryButton]}
          onPress={() => handleUpload('gallery')}
          disabled={uploading}
        >
          <Text style={styles.buttonText}>Choose from Gallery</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.button, styles.cameraButton]}
          onPress={() => handleUpload('camera')}
          disabled={uploading}
        >
          <Text style={styles.buttonText}>Take Photo</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={[styles.button, styles.avatarSelectButton]}
        onPress={openAvatarSelection}
        disabled={uploading}
      >
        <Text style={styles.buttonText}>Select Default Avatar</Text>
      </TouchableOpacity>

      {/* Avatar Selection Modal */}
      <Modal
        visible={avatarModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setAvatarModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Choose an Avatar</Text>

            {avatarsLoading ? (
              <ActivityIndicator size="large" color="#007AFF" />
            ) : (
              <FlatList
                data={avatars}
                keyExtractor={(item) => item.name}
                numColumns={3}
                contentContainerStyle={styles.avatarGrid}
                renderItem={({ item }) => (
                  <TouchableOpacity
                    onPress={() => handleSelectAvatar(item.uri)}
                    style={styles.avatarThumbnail}
                  >
                    <Image
                      source={{ uri: item.uri }}
                      style={styles.thumbnailImage}
                      resizeMode="cover"
                    />
                  </TouchableOpacity>
                )}
              />
            )}

            <TouchableOpacity
              style={styles.closeButton}
              onPress={() => setAvatarModalVisible(false)}
            >
              <Text style={styles.closeButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 20,
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarContainer: {
    position: 'relative',
    marginBottom: 20,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    borderWidth: 3,
    borderColor: '#fff',
    backgroundColor: '#e0e0e0',
  },
  uploadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: AVATAR_SIZE / 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  name: {
    fontSize: 22,
    fontWeight: 'bold',
    marginBottom: 4,
    color: '#333',
  },
  email: {
    fontSize: 16,
    color: '#666',
    marginBottom: 24,
  },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 16,
  },
  button: {
    flex: 1,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 10,
    alignItems: 'center',
    marginHorizontal: 4,
  },
  galleryButton: {
    backgroundColor: '#4CAF50',
  },
  cameraButton: {
    backgroundColor: '#2196F3',
  },
  avatarSelectButton: {
    backgroundColor: '#FF9800',
    width: '100%',
    marginBottom: 20,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 16,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: 'white',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '70%',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 16,
  },
  avatarGrid: {
    alignItems: 'center',
  },
  avatarThumbnail: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
    margin: 8,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#eee',
  },
  thumbnailImage: {
    width: '100%',
    height: '100%',
  },
  closeButton: {
    marginTop: 16,
    padding: 12,
    backgroundColor: '#f1f1f1',
    borderRadius: 8,
    alignItems: 'center',
  },
  closeButtonText: {
    color: '#333',
    fontWeight: '600',
  },
});