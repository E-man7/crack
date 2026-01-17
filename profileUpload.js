import * as ImagePicker from 'expo-image-picker';
import supabase from './supabase'; // Import the supabase client

const profileUpload = {
  async pickProfileFile(tscNumber, userType) {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (permissionResult.granted === false) {
        return { success: false, error: 'Permission to access camera roll is required!' };
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled) {
        const uri = result.assets[0].uri;
        const fileName = `${tscNumber}_${Date.now()}.jpg`;
        const folder = userType === 'teacher' ? 'teachers' : 'students';

        const response = await fetch(uri);
        const blob = await response.blob();

        const { data, error } = await supabase.storage
          .from('avatars')
          .upload(`${folder}/${fileName}`, blob, {
            cacheControl: '3600',
            upsert: false,
          });

        if (error) throw error;

        const { data: { publicUrl } } = supabase.storage
          .from('avatars')
          .getPublicUrl(`${folder}/${fileName}`);

        return { success: true, publicUrl };
      } else {
        return { success: false, error: 'Image selection cancelled' };
      }
    } catch (error) {
      console.error('Error picking image:', error);
      return { success: false, error: error.message };
    }
  },

  async takeProfilePhoto(tscNumber, userType) {
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      if (permissionResult.granted === false) {
        return { success: false, error: 'Permission to access camera is required!' };
      }

      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (!result.canceled) {
        const uri = result.assets[0].uri;
        const fileName = `${tscNumber}_${Date.now()}.jpg`;
        const folder = userType === 'teacher' ? 'teachers' : 'students';

        const response = await fetch(uri);
        const blob = await response.blob();

        const { data, error } = await supabase.storage
          .from('avatars')
          .upload(`${folder}/${fileName}`, blob, {
            cacheControl: '3600',
            upsert: false,
          });

        if (error) throw error;

        const { data: { publicUrl } } = supabase.storage
          .from('avatars')
          .getPublicUrl(`${folder}/${fileName}`);

        return { success: true, publicUrl };
      } else {
        return { success: false, error: 'Photo cancelled' };
      }
    } catch (error) {
      console.error('Error taking photo:', error);
      return { success: false, error: error.message };
    }
  },

  async updateUserProfileImage(tscNumber, avatarUrl, userType) {
    try {
      const table = userType === 'teacher' ? 'teachers' : 'students';
      const { error } = await supabase
        .from(table)
        .update({ avatar_url: avatarUrl })
        .eq(userType === 'teacher' ? 'tsc_number' : 'adm_no', tscNumber);

      if (error) throw error;

      // Also update auth metadata if needed
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      if (user) {
        await supabase.auth.updateUser({
          data: { avatar_url: avatarUrl }
        });
      }

      return { success: true };
    } catch (error) {
      console.error('Error updating profile image:', error);
      return { success: false, error: error.message };
    }
  },
};

export default profileUpload;
