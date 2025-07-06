import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import supabase from './supabase';

export interface UploadResult {
  success: boolean;
  error?: string;
  publicUrl?: string;
  path?: string;
}

export interface UploadOptions {
  mediaTypeOptions?: ImagePicker.ImagePickerOptions;
  maxSizeMB?: number;
  allowedExtensions?: string[];
  onProgress?: (progress: number) => void;
}

const defaultOptions: UploadOptions = {
  mediaTypeOptions: {
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.8,
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
  },
  maxSizeMB: 5,
  allowedExtensions: ['jpg', 'jpeg', 'png'],
};

const takeProfilePhoto = async (
  userId: string,
  userType: string,
  options: UploadOptions = {}
): Promise<UploadResult> => {
  return handleImageAction(userId, userType, 'camera', options);
};

const pickProfileFile = async (
  userId: string,
  userType: string,
  options: UploadOptions = {}
): Promise<UploadResult> => {
  return handleImageAction(userId, userType, 'gallery', options);
};

const handleImageAction = async (
  userId: string,
  userType: string,
  source: 'camera' | 'gallery',
  options: UploadOptions
): Promise<UploadResult> => {
  try {
    const mergedOptions = { ...defaultOptions, ...options };
    const permissionRequest =
      source === 'camera'
        ? ImagePicker.requestCameraPermissionsAsync()
        : ImagePicker.requestMediaLibraryPermissionsAsync();

    const { granted } = await permissionRequest;
    if (!granted) return { success: false, error: 'Permission required' };

    const pickerResult =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(mergedOptions.mediaTypeOptions)
        : await ImagePicker.launchImageLibraryAsync(mergedOptions.mediaTypeOptions);

    if (pickerResult.canceled || !pickerResult.assets?.[0]?.uri) {
      return { success: false, error: 'No image selected' };
    }

    return await uploadImage(
      pickerResult.assets[0].uri,
      userId,
      userType,
      mergedOptions
    );
  } catch (error: any) {
    console.error(`Image ${source} error:`, error);
    return { success: false, error: error.message };
  }
};

const uploadImage = async (
  uri: string,
  userId: string,
  userType: string,
  options: UploadOptions
): Promise<UploadResult> => {
  try {
    if (!supabase?.storage) throw new Error('Supabase storage not initialized');

    const fileInfo = await FileSystem.getInfoAsync(uri);
    if (!fileInfo.exists) throw new Error('File not found');

    const fileExt = uri.split('.').pop()?.toLowerCase() || '';
    const allowedExtensions = options.allowedExtensions || defaultOptions.allowedExtensions!;
    if (!allowedExtensions.includes(fileExt)) {
      throw new Error(`Only ${allowedExtensions.join('/').toUpperCase()} images allowed`);
    }

    const maxSize = (options.maxSizeMB || defaultOptions.maxSizeMB!) * 1024 * 1024;
    if (fileInfo.size > maxSize) {
      throw new Error(`Maximum file size is ${options.maxSizeMB || defaultOptions.maxSizeMB}MB`);
    }

    // Read file as Blob (direct upload)
    const fileUri = uri.startsWith('file://') ? uri : `file://${uri}`;
    const fileBlob = await uriToBlob(fileUri);

    const folder = userType === 'teacher' ? 'teachers' : 'students';
    const fileName = `profile-${userId}-${Date.now()}.${fileExt}`;
    // Save to avatars/teachers/ or avatars/students/
    const filePath = `avatars/${folder}/${fileName}`;

    // Progress tracking is not natively supported by supabase-js, but you can provide a callback for UI feedback
    const { error } = await supabase.storage
      .from('avatars')
      .upload(filePath, fileBlob, {
        contentType: `image/${fileExt === 'jpg' ? 'jpeg' : fileExt}`,
        upsert: true,
        cacheControl: '3600',
      });

    if (error) throw error;

    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);

    return {
      success: true,
      publicUrl: `${data.publicUrl}?t=${Date.now()}`,
      path: filePath,
    };
  } catch (error: any) {
    console.error('Upload failed:', error);
    return { success: false, error: error.message };
  }
};

// Helper: Convert file URI to Blob
async function uriToBlob(uri: string): Promise<Blob> {
  const response = await fetch(uri);
  return await response.blob();
}

export default {
  takeProfilePhoto,
  pickProfileFile,
};