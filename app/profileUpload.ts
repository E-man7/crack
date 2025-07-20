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
    console.log('📸 [PICKER] Starting image action...');
    console.log('📍 [PICKER] Source:', source, 'User:', userId, 'Type:', userType);
    
    const mergedOptions = { ...defaultOptions, ...options };
    console.log('⚙️ [PICKER] Merged options:', mergedOptions);
    
    const permissionRequest =
      source === 'camera'
        ? ImagePicker.requestCameraPermissionsAsync()
        : ImagePicker.requestMediaLibraryPermissionsAsync();

    console.log('🔐 [PICKER] Requesting permissions...');
    const { granted } = await permissionRequest;
    console.log('🔐 [PICKER] Permission granted:', granted);
    
    if (!granted) return { success: false, error: 'Permission required' };

    console.log('📱 [PICKER] Launching image picker...');
    const pickerResult =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(mergedOptions.mediaTypeOptions)
        : await ImagePicker.launchImageLibraryAsync(mergedOptions.mediaTypeOptions);

    console.log('📱 [PICKER] Picker result:', {
      canceled: pickerResult.canceled,
      assetsCount: pickerResult.assets?.length || 0,
      firstAssetUri: pickerResult.assets?.[0]?.uri,
      firstAssetSize: pickerResult.assets?.[0]?.fileSize,
      firstAssetType: pickerResult.assets?.[0]?.type,
      firstAssetDimensions: pickerResult.assets?.[0] ? {
        width: pickerResult.assets[0].width,
        height: pickerResult.assets[0].height
      } : null
    });

    if (pickerResult.canceled || !pickerResult.assets?.[0]?.uri) {
      console.log('❌ [PICKER] No image selected or picker canceled');
      return { success: false, error: 'No image selected' };
    }

    console.log('✅ [PICKER] Image selected, proceeding to upload...');
    return await uploadImage(
      pickerResult.assets[0].uri,
      userId,
      userType,
      mergedOptions
    );
  } catch (error: any) {
    console.error(`❌ [PICKER] Image ${source} error:`, error);
    console.error(`❌ [PICKER] Error stack:`, error.stack);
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
    console.log('🔍 [UPLOAD] Starting upload process...');
    console.log('📍 [UPLOAD] Original URI:', uri);
    console.log('👤 [UPLOAD] User ID:', userId, 'Type:', userType);

    if (!supabase?.storage) throw new Error('Supabase storage not initialized');

    const fileInfo = await FileSystem.getInfoAsync(uri);
    console.log('📄 [UPLOAD] File info:', {
      exists: fileInfo.exists,
      size: fileInfo.size,
      uri: fileInfo.uri,
      isDirectory: fileInfo.isDirectory
    });
    
    if (!fileInfo.exists) throw new Error('File not found');

    const fileExt = uri.split('.').pop()?.toLowerCase() || '';
    console.log('🏷️ [UPLOAD] File extension detected:', fileExt);
    
    const allowedExtensions = options.allowedExtensions || defaultOptions.allowedExtensions!;
    if (!allowedExtensions.includes(fileExt)) {
      throw new Error(`Only ${allowedExtensions.join('/').toUpperCase()} images allowed`);
    }

    const maxSize = (options.maxSizeMB || defaultOptions.maxSizeMB!) * 1024 * 1024;
    console.log('📏 [UPLOAD] File size check:', {
      actualSize: fileInfo.size,
      maxAllowed: maxSize,
      maxSizeMB: options.maxSizeMB || defaultOptions.maxSizeMB
    });
    
    if (fileInfo.size > maxSize) {
      throw new Error(`Maximum file size is ${options.maxSizeMB || defaultOptions.maxSizeMB}MB`);
    }

    // Read file as Blob (direct upload)
    const fileUri = uri.startsWith('file://') ? uri : `file://${uri}`;
    console.log('🔗 [UPLOAD] Final file URI:', fileUri);
    
    console.log('🔄 [UPLOAD] Converting URI to blob...');
    const fileBlob = await uriToBlob(fileUri);
    console.log('📦 [UPLOAD] Blob created:', {
      size: fileBlob.size,
      type: fileBlob.type
    });

    const folder = userType === 'teacher' ? 'teachers' : 'students';
    const fileName = `profile-${userId}-${Date.now()}.${fileExt}`;
    const filePath = `avatars/${folder}/${fileName}`;
    
    console.log('📂 [UPLOAD] Upload destination:', {
      folder,
      fileName,
      filePath
    });

    const contentType = `image/${fileExt === 'jpg' ? 'jpeg' : fileExt}`;
    console.log('📋 [UPLOAD] Content-Type:', contentType);

    // Validate Supabase storage before upload
    console.log('🔍 [UPLOAD] Validating Supabase storage...');
    try {
      const { data: buckets, error: bucketError } = await supabase.storage.listBuckets();
      if (bucketError) {
        console.error('❌ [UPLOAD] Bucket list error:', bucketError);
      } else {
        console.log('✅ [UPLOAD] Available buckets:', buckets?.map(b => b.name));
        const avatarBucket = buckets?.find(b => b.name === 'avatars');
        if (!avatarBucket) {
          console.error('❌ [UPLOAD] avatars bucket not found!');
        } else {
          console.log('✅ [UPLOAD] avatars bucket found:', avatarBucket);
        }
      }
    } catch (bucketCheckError) {
      console.error('❌ [UPLOAD] Bucket validation failed:', bucketCheckError);
    }

    console.log('☁️ [UPLOAD] Starting Supabase upload...');
    const { error, data: uploadData } = await supabase.storage
      .from('avatars')
      .upload(filePath, fileBlob, {
        contentType,
        upsert: true,
        cacheControl: '3600',
      });

    console.log('📤 [UPLOAD] Supabase upload result:', {
      error: error ? error.message : null,
      uploadData
    });

    if (error) throw error;

    // Verify the upload by checking file info
    console.log('🔍 [UPLOAD] Verifying uploaded file...');
    try {
      const { data: fileList, error: listError } = await supabase.storage
        .from('avatars')
        .list(filePath.split('/').slice(0, -1).join('/'), {
          search: fileName
        });
      
      if (listError) {
        console.error('❌ [UPLOAD] File verification error:', listError);
      } else {
        const uploadedFile = fileList?.find(f => f.name === fileName);
        if (uploadedFile) {
          console.log('✅ [UPLOAD] File verified in storage:', {
            name: uploadedFile.name,
            size: uploadedFile.metadata?.size,
            lastModified: uploadedFile.updated_at,
            contentType: uploadedFile.metadata?.mimetype
          });
          
          if (uploadedFile.metadata?.size === 0) {
            console.error('⚠️ [UPLOAD] WARNING: Uploaded file shows 0 bytes in storage!');
          }
        } else {
          console.error('❌ [UPLOAD] File not found in storage after upload!');
        }
      }
    } catch (verifyError) {
      console.error('❌ [UPLOAD] File verification failed:', verifyError);
    }

    const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
    console.log('🌐 [UPLOAD] Public URL generated:', data.publicUrl);

    const result = {
      success: true,
      publicUrl: `${data.publicUrl}?t=${Date.now()}`,
      path: filePath,
    };
    
    console.log('✅ [UPLOAD] Upload completed successfully:', result);
    return result;
  } catch (error: any) {
    console.error('❌ [UPLOAD] Upload failed:', error);
    console.error('❌ [UPLOAD] Error stack:', error.stack);
    return { success: false, error: error.message };
  }
};

// Helper: Convert file URI to Blob
async function uriToBlob(uri: string): Promise<Blob> {
  console.log('🔄 [BLOB] Starting URI to blob conversion...');
  console.log('📍 [BLOB] Input URI:', uri);
  
  try {
    console.log('🌐 [BLOB] Fetching URI...');
    const response = await fetch(uri);
    
    console.log('📥 [BLOB] Fetch response:', {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: {
        'content-type': response.headers.get('content-type'),
        'content-length': response.headers.get('content-length'),
      }
    });
    
    if (!response.ok) {
      throw new Error(`Fetch failed: ${response.status} ${response.statusText}`);
    }
    
    console.log('📦 [BLOB] Converting to blob...');
    const blob = await response.blob();
    
    console.log('✅ [BLOB] Blob conversion successful:', {
      size: blob.size,
      type: blob.type
    });
    
    if (blob.size === 0) {
      console.warn('⚠️ [BLOB] WARNING: Blob size is 0 bytes!');
    }
    
    return blob;
  } catch (error: any) {
    console.error('❌ [BLOB] URI to blob conversion failed:', error);
    console.error('❌ [BLOB] Error details:', {
      message: error.message,
      stack: error.stack,
      uri
    });
    throw error;
  }
}

export default {
  takeProfilePhoto,
  pickProfileFile,
};