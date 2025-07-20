import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import Constants from 'expo-constants';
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
  allowedExtensions: ['jpeg', 'png'], // Only allow jpeg and png
};

// Helper function to check if running in Expo Go
const isExpoGo = (): boolean => {
  return Constants.appOwnership === 'expo';
};

// Helper function to get platform-specific warnings
const getPlatformWarning = (source: 'camera' | 'gallery'): string => {
  if (source === 'gallery' && isExpoGo()) {
    return 'Note: Media library access may be limited in Expo Go on Android. For full functionality, consider creating a development build.';
  }
  return '';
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
    console.log('🔍 [IMAGE ACTION DEBUG] Starting image action');
    console.log('🔍 [IMAGE ACTION DEBUG] Source:', source);
    console.log('🔍 [IMAGE ACTION DEBUG] User ID:', userId);
    console.log('🔍 [IMAGE ACTION DEBUG] User Type:', userType);
    
    const mergedOptions = { ...defaultOptions, ...options };
    const permissionRequest =
      source === 'camera'
        ? ImagePicker.requestCameraPermissionsAsync()
        : ImagePicker.requestMediaLibraryPermissionsAsync();

    const { granted } = await permissionRequest;
    console.log('🔍 [IMAGE ACTION DEBUG] Permission granted:', granted);
    
    if (!granted) {
      const warning = getPlatformWarning(source);
      console.error('❌ [IMAGE ACTION DEBUG] Permission denied');
      return { 
        success: false, 
        error: source === 'camera' 
          ? 'Camera permission is required to take photos' 
          : `Media library permission is required to select photos. ${warning}` 
      };
    }

    console.log('🔍 [IMAGE ACTION DEBUG] Launching image picker...');
    const pickerResult =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(mergedOptions.mediaTypeOptions)
        : await ImagePicker.launchImageLibraryAsync(mergedOptions.mediaTypeOptions);

    console.log('🔍 [IMAGE ACTION DEBUG] Picker result:', {
      canceled: pickerResult.canceled,
      assetsCount: pickerResult.assets?.length || 0,
      firstAssetUri: pickerResult.assets?.[0]?.uri
    });

    if (pickerResult.canceled || !pickerResult.assets?.[0]?.uri) {
      console.error('❌ [IMAGE ACTION DEBUG] No image selected or picker canceled');
      return { 
        success: false, 
        error: source === 'gallery' 
          ? 'No image selected. If you cannot see your images, this may be due to Android permission restrictions in Expo Go. Try using a development build for full functionality.' 
          : 'No image selected' 
      };
    }

    console.log('🔍 [IMAGE ACTION DEBUG] Image selected successfully, proceeding to upload');

    return await uploadImage(
      pickerResult.assets[0].uri,
      userId,
      userType,
      mergedOptions
    );
  } catch (error: any) {
    console.error(`Image ${source} error:`, error);
    
    // Provide more specific error messages for common issues
    let errorMessage = error.message;
    if (source === 'gallery' && error.message.includes('permission')) {
      errorMessage = 'Media library access is limited in Expo Go on Android. Please use a development build for full functionality, or try taking a photo instead.';
    }
    
    return { success: false, error: errorMessage };
  }
};

const uploadImage = async (
  uri: string,
  userId: string,
  userType: string,
  options: UploadOptions
): Promise<UploadResult> => {
  try {
    console.log('🔍 [UPLOAD DEBUG] Starting upload process');
    console.log('🔍 [UPLOAD DEBUG] Input URI:', uri);
    console.log('🔍 [UPLOAD DEBUG] User ID:', userId);
    console.log('🔍 [UPLOAD DEBUG] User Type:', userType);
    
    if (!supabase?.storage) {
      console.error('❌ [UPLOAD DEBUG] Supabase storage not initialized');
      throw new Error('Supabase storage not initialized');
    }

    console.log('✅ [UPLOAD DEBUG] Supabase storage initialized successfully');

    const fileInfo = await FileSystem.getInfoAsync(uri);
    console.log('🔍 [UPLOAD DEBUG] File info:', {
      exists: fileInfo.exists,
      uri: fileInfo.uri,
      isDirectory: fileInfo.isDirectory
    });
    
    if (!fileInfo.exists) {
      console.error('❌ [UPLOAD DEBUG] File not found at URI:', uri);
      throw new Error('File not found');
    }

    // Get file size using readAsStringAsync to check if file has content
    try {
      const fileContent = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
      console.log('🔍 [UPLOAD DEBUG] File content length (base64):', fileContent.length);
      
      if (fileContent.length === 0) {
        console.error('❌ [UPLOAD DEBUG] File content is empty');
        throw new Error('File is empty (no content)');
      }
    } catch (readError) {
      console.error('❌ [UPLOAD DEBUG] Error reading file content:', readError);
      throw new Error('Cannot read file content');
    }

    const fileExt = uri.split('.').pop()?.toLowerCase() || '';
    console.log('🔍 [UPLOAD DEBUG] File extension:', fileExt);
    
    const allowedExtensions = options.allowedExtensions || defaultOptions.allowedExtensions!;
    console.log('🔍 [UPLOAD DEBUG] Allowed extensions:', allowedExtensions);
    
    if (!allowedExtensions.includes(fileExt)) {
      console.error('❌ [UPLOAD DEBUG] File extension not allowed:', fileExt);
      throw new Error(`Only ${allowedExtensions.join('/').toUpperCase()} images allowed`);
    }

    const maxSize = (options.maxSizeMB || defaultOptions.maxSizeMB!) * 1024 * 1024;
    console.log('🔍 [UPLOAD DEBUG] Max allowed size:', maxSize, 'bytes');
    // Note: File size validation will be done after blob conversion since we can't get size from FileInfo

    // Use the uri directly (Expo ImagePicker returns file:// URIs)
    const fileUri = uri;
    console.log('🔍 [UPLOAD DEBUG] About to convert URI to blob:', fileUri);
    
    const fileBlob = await uriToBlob(fileUri);
    console.log('🔍 [UPLOAD DEBUG] Blob created successfully');
    console.log('🔍 [UPLOAD DEBUG] Blob size:', fileBlob.size, 'bytes');
    console.log('🔍 [UPLOAD DEBUG] Blob type:', fileBlob.type);
    
    if (fileBlob.size === 0) {
      console.error('❌ [UPLOAD DEBUG] Blob size is 0 - conversion failed');
      throw new Error('File conversion failed - resulting blob is empty');
    }

    // Validate file size after blob conversion
    console.log('🔍 [UPLOAD DEBUG] Actual blob size:', fileBlob.size, 'bytes');
    
    if (fileBlob.size > maxSize) {
      console.error('❌ [UPLOAD DEBUG] File too large:', fileBlob.size, '>', maxSize);
      throw new Error(`Maximum file size is ${options.maxSizeMB || defaultOptions.maxSizeMB}MB`);
    }

    // Save to uploads/ folder (shared for all users)
    const fileName = `profile-${userId}-${Date.now()}.${fileExt}`;
    const filePath = `uploads/${fileName}`;
    console.log('🔍 [UPLOAD DEBUG] File name:', fileName);
    console.log('🔍 [UPLOAD DEBUG] File path:', filePath);

    console.log('🔍 [UPLOAD DEBUG] About to upload to Supabase storage...');
    // Progress tracking is not natively supported by supabase-js, but you can provide a callback for UI feedback
    const { error } = await supabase.storage
      .from('avatars')
      .upload(filePath, fileBlob, {
        contentType: `image/${fileExt === 'jpeg' ? 'jpeg' : fileExt}`,
        upsert: true,
        cacheControl: '3600',
      });

    if (error) {
      console.error('❌ [UPLOAD DEBUG] Supabase upload error:', error);
      throw error;
    }

    console.log('✅ [UPLOAD DEBUG] File uploaded successfully to Supabase');

    // Generate a signed URL (valid for 1 hour)
    console.log('🔍 [UPLOAD DEBUG] Generating signed URL...');
    const { data: signedUrlData, error: signedUrlError } = await supabase.storage
      .from('avatars')
      .createSignedUrl(filePath, 60 * 60); // 1 hour

    if (signedUrlError) {
      console.error('❌ [UPLOAD DEBUG] Signed URL generation error:', signedUrlError);
      throw signedUrlError;
    }

    console.log('✅ [UPLOAD DEBUG] Signed URL generated successfully');
    console.log('🔍 [UPLOAD DEBUG] Final result:', {
      success: true,
      publicUrl: signedUrlData.signedUrl,
      path: filePath,
    });

    return {
      success: true,
      publicUrl: signedUrlData.signedUrl,
      path: filePath,
    };
  } catch (error: any) {
    console.error('❌ [UPLOAD DEBUG] Upload failed with error:', error);
    console.error('❌ [UPLOAD DEBUG] Error message:', error.message);
    console.error('❌ [UPLOAD DEBUG] Error stack:', error.stack);
    return { success: false, error: error.message };
  }
};

// Helper: Convert file URI to Blob (Expo/React Native compatible)
async function uriToBlob(uri: string): Promise<Blob> {
  console.log('🔍 [BLOB DEBUG] Starting URI to blob conversion');
  console.log('🔍 [BLOB DEBUG] Input URI:', uri);
  
  try {
    const response = await fetch(uri);
    console.log('🔍 [BLOB DEBUG] Fetch response status:', response.status);
    console.log('🔍 [BLOB DEBUG] Fetch response ok:', response.ok);
    
    if (!response.ok) {
      console.error('❌ [BLOB DEBUG] Fetch failed with status:', response.status);
      throw new Error(`Fetch failed with status: ${response.status}`);
    }
    
    const blob = await response.blob();
    console.log('🔍 [BLOB DEBUG] Blob created successfully');
    console.log('🔍 [BLOB DEBUG] Blob size:', blob.size);
    console.log('🔍 [BLOB DEBUG] Blob type:', blob.type);
    
    return blob;
  } catch (error) {
    console.error('❌ [BLOB DEBUG] Error in uriToBlob:', error);
    throw error;
  }
}

export default {
  takeProfilePhoto,
  pickProfileFile,
};