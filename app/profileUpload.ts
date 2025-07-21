import * as ImagePicker from 'expo-image-picker';
import supabase from './supabase';

export interface UploadResult {
  success: boolean;
  error?: string;
  publicUrl?: string;
  path?: string;
}

export const uploadWithFormData = async (userId: string): Promise<UploadResult> => {
  try {
    console.log('🔍 [UPLOAD DEBUG] Starting FormData upload process');
    console.log('🔍 [UPLOAD DEBUG] User ID:', userId);

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.8,
    });

    if (result.canceled || !result.assets?.[0]?.uri) {
      console.log('No image selected');
      return { success: false, error: 'No image selected' };
    }

    const localUri = result.assets[0].uri;
    const filename = localUri.split('/').pop() || `profile-${userId}.jpg`;
    const match = /\.(\w+)$/.exec(filename ?? '');
    const fileType = match ? `image/${match[1]}` : `image`;

    console.log('🔍 [UPLOAD DEBUG] File info:', { filename, fileType, localUri });

    const formData = new FormData();
    formData.append('file', {
      uri: localUri,
      name: filename,
      type: fileType,
    } as any);

    console.log('🔍 [UPLOAD DEBUG] About to upload to Supabase storage...');
    
    // Upload to uploads bucket using FormData
    const { error } = await supabase.storage
      .from('uploads')
      .upload(filename, formData, {
        contentType: fileType,
        upsert: true,
        cacheControl: '3600',
      });

    if (error) {
      console.error('❌ [UPLOAD DEBUG] Supabase upload error:', error);
      return { success: false, error: error.message };
    }

    console.log('✅ [UPLOAD DEBUG] File uploaded successfully to uploads bucket');

    // Generate a signed URL (valid for 1 hour)
    console.log('🔍 [UPLOAD DEBUG] Generating signed URL...');
    const { data: signedUrlData, error: signedUrlError } = await supabase.storage
      .from('uploads')
      .createSignedUrl(filename, 60 * 60); // 1 hour

    if (signedUrlError) {
      console.error('❌ [UPLOAD DEBUG] Signed URL generation error:', signedUrlError);
      return { success: false, error: signedUrlError.message };
    }

    console.log('✅ [UPLOAD DEBUG] Signed URL generated successfully');
    console.log('🔍 [UPLOAD DEBUG] Final result:', {
      success: true,
      publicUrl: signedUrlData.signedUrl,
      path: filename,
    });

    return {
      success: true,
      publicUrl: signedUrlData.signedUrl,
      path: filename,
    };
  } catch (error: any) {
    console.error('❌ [UPLOAD DEBUG] Upload failed with error:', error);
    return { success: false, error: error.message };
  }
};

// Legacy functions for backward compatibility
const takeProfilePhoto = async (userId: string): Promise<UploadResult> => {
  return uploadWithFormData(userId);
};

const pickProfileFile = async (userId: string): Promise<UploadResult> => {
  return uploadWithFormData(userId);
};

export default {
  takeProfilePhoto,
  pickProfileFile,
  uploadWithFormData,
};