// profileUpload.js
import * as ImagePicker from 'expo-image-picker';
import supabase from './supabase';

/**
 * NOTE: This implementation uses expo-image-picker which automatically uses
 * the Android Photo Picker (Android 13+) without requiring READ_MEDIA_IMAGES
 * or READ_MEDIA_VIDEO permissions, making it compliant with Google Play's
 * Photo and Video Permissions policy.
 */

/**
 * @typedef {Object} UploadResult
 * @property {boolean} success - Whether the upload was successful.
 * @property {string} [error] - Error message if the upload failed.
 * @property {string} [publicUrl] - Public URL of the uploaded file on success.
 * @property {string} [path] - Storage path of the uploaded file on success.
 */

/**
 * @typedef {Object} Avatar
 * @property {string} name - The name of the avatar file.
 * @property {string} uri - The public URL of the avatar.
 */

/**
 * Uploads an image (from camera or gallery) as a Blob to Supabase Storage.
 * @param {string} userId - The ID of the user uploading the image.
 * @param {string} source - 'camera' or 'gallery' to indicate the source.
 * @returns {Promise<UploadResult>} - Result of the upload operation.
 */
export const uploadWithBlob = async (userId, source = 'gallery') => {
  try {
    console.log('🔍 [UPLOAD DEBUG] Starting Blob upload process');
    console.log('🔍 [UPLOAD DEBUG] User ID:', userId, 'Source:', source);

    let result;
    // expo-image-picker automatically uses Android Photo Picker on Android 13+
    // No storage permissions needed!
    const mediaTypesOption = ImagePicker.MediaTypeOptions?.Images || 'Images';

    if (source === 'camera') {
      console.log('🔍 [UPLOAD DEBUG] Launching camera...');
      result = await ImagePicker.launchCameraAsync({
        mediaTypes: mediaTypesOption,
        allowsEditing: true,
        quality: 0.8,
      });
    } else {
      console.log('🔍 [UPLOAD DEBUG] Launching image library (using system photo picker)...');
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: mediaTypesOption,
        allowsEditing: true,
        quality: 0.8,
      });
    }

    console.log('🔍 [UPLOAD DEBUG] ImagePicker result:', JSON.stringify(result, null, 2));

    if (result.canceled || !result.assets?.[0]?.uri) {
      const errorMsg = result.canceled ? 'User canceled the picker.' : 'No image URI returned.';
      console.log('⚠️ [UPLOAD DEBUG] Image selection issue:', errorMsg);
      return { success: false, error: errorMsg };
    }

    const localUri = result.assets[0].uri;
    const originalFilename = localUri.split('/').pop() || 'image.jpg';
    // Ensure filename is safe and has extension
    const safeFilename = `${Date.now()}_${originalFilename.replace(/[^a-zA-Z0-9.]/g, '_')}`;
    const filename = `uploads/${userId}/${safeFilename}`;
    
    // More robust file type detection
    let fileType = 'image/jpeg'; // Default
    const extensionMatch = /\.([0-9a-z]+)(?:[\?#]|$)/i.exec(localUri); // Get extension before ? or #
    if (extensionMatch && extensionMatch[1]) {
        const ext = extensionMatch[1].toLowerCase();
        if (ext === 'png') fileType = 'image/png';
        else if (ext === 'jpg' || ext === 'jpeg') fileType = 'image/jpeg';
        else if (ext === 'webp') fileType = 'image/webp';
        // Add more if needed
    }
    console.log('🔍 [UPLOAD DEBUG] Detected file info:', { filename, fileType, localUri });

    // --- Fetch the image as a blob ---
    console.log('🔍 [UPLOAD DEBUG] About to fetch image from URI:', localUri);
    const response = await fetch(localUri);

    console.log('🔍 [UPLOAD DEBUG] Fetch response received. Status:', response.status, 'OK?:', response.ok);
    if (!response.ok) {
      const fetchErrorMsg = `Failed to fetch image. Status: ${response.status} ${response.statusText}`;
      console.error('❌ [UPLOAD DEBUG] Fetch failed:', fetchErrorMsg);
      return { success: false, error: fetchErrorMsg };
    }

    const blob = await response.blob();
    console.log('🔍 [UPLOAD DEBUG] Blob created successfully. Size:', blob.size, 'bytes, Type:', blob.type);

    // --- Upload to Supabase Storage ---
    console.log('🔍 [UPLOAD DEBUG] About to upload blob to Supabase storage bucket "uploads" at path:', filename);
    const { data, error } = await supabase.storage
      .from('uploads')
      .upload(filename, blob, {
        contentType: fileType || blob.type,
        upsert: false,
        cacheControl: '3600',
      });

    console.log('🔍 [UPLOAD DEBUG] Supabase upload completed. Data:', JSON.stringify(data, null, 2), 'Error:', error);

    if (error) {
      console.error('❌ [UPLOAD DEBUG] Supabase upload error:', error);
      return { success: false, error: `Upload failed: ${error.message}` };
    }

    if (!data || !data.path) {
        console.error('❌ [UPLOAD DEBUG] Supabase upload succeeded but no path returned in data:', data);
        return { success: false, error: 'Upload succeeded but path not found in response.' };
    }

    console.log('✅ [UPLOAD DEBUG] File uploaded successfully to uploads bucket at path:', data.path);

    // --- Get public URL ---
    console.log('🔍 [UPLOAD DEBUG] Getting public URL for path:', data.path);
    const { data: publicUrlData } = supabase.storage
      .from('uploads')
      .getPublicUrl(data.path);

    console.log('🔍 [UPLOAD DEBUG] Public URL data retrieved:', JSON.stringify(publicUrlData, null, 2));

    if (!publicUrlData || !publicUrlData.publicUrl) {
        console.error('❌ [UPLOAD DEBUG] Failed to get public URL. Data:', publicUrlData);
        return { success: false, error: 'Failed to retrieve public URL after upload.' };
    }

    console.log('✅ [UPLOAD DEBUG] Public URL generated successfully:', publicUrlData.publicUrl);

    // --- Insert file record into user_files table ---
    // Only attempt if upload and public URL succeeded
    try {
      // Get the current authenticated user (for uuid)
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData?.user?.id) {
        console.warn('[UPLOAD DEBUG] Could not get authenticated user for user_files insert:', userError);
      } else {
        const fileRecord = {
          user_id: userData.user.id,
          file_path: data.path,
          file_name: safeFilename,
          file_type: fileType,
          file_size: blob.size,
          public_url: publicUrlData.publicUrl,
          metadata: {},
        };
        const { error: dbError } = await supabase
          .from('user_files')
          .insert(fileRecord);
        if (dbError) {
          console.warn('[UPLOAD DEBUG] Failed to insert file record into user_files:', dbError);
        } else {
          console.log('[UPLOAD DEBUG] File record inserted into user_files.');
        }
      }
    } catch (insertErr) {
      console.warn('[UPLOAD DEBUG] Exception during user_files insert:', insertErr);
    }

    return {
      success: true,
      publicUrl: publicUrlData.publicUrl,
      path: data.path,
    };
  } catch (error) {
    console.error('❌ [UPLOAD DEBUG] Upload process failed with unhandled error:', error);
    let errorMessage = 'An unexpected error occurred during upload.';
    // Check if error is an object with a message property
    if (error && typeof error === 'object' && error.message) {
      errorMessage = error.message;
      if (errorMessage.includes('Network request failed')) {
        console.error('❌ [UPLOAD DEBUG] This is a network error. Check internet connection, Supabase config, and CORS/storage policies.');
        // Additional actionable guidance for debugging
        console.error('❌ [UPLOAD DEBUG] Troubleshooting steps:');
        console.error('1. Ensure your device is connected to the internet.');
        console.error('2. Verify your Supabase URL and anon/public key are correct.');
        console.error('3. Check that your Supabase Storage bucket has correct CORS settings:');
        console.error('   - Allowed Origins: * or your app domain');
        console.error('   - Allowed Methods: GET, POST, PUT, OPTIONS');
        console.error('   - Allowed Headers: Content-Type, Authorization, etc.');
        console.error('4. Make sure your Supabase project is not in maintenance mode.');
        console.error('5. If running on a device/emulator, ensure it can reach the Supabase endpoint.');
      }
    } else {
      console.error('❌ [UPLOAD DEBUG] Unknown error type:', error);
    }
    return { success: false, error: errorMessage };
  }
};

/**
 * Fetches a list of avatar images from the Supabase storage.
 * @param {'teacher' | 'student'} userType - The type of user to fetch avatars for.
 * @returns {Promise<{success: boolean, avatars?: Avatar[], error?: string}>} - Result containing avatars or an error.
 */
export const fetchAvatars = async (userType) => {
  try {
    console.log('🔍 [FETCH AVATARS DEBUG] Fetching avatars for user type:', userType);
    
    // Determine the folder based on user type
    const folder = userType === 'teacher' ? 'teachers' : 'students';
    console.log('🔍 [FETCH AVATARS DEBUG] Target folder:', folder);

    // List files in the specified folder within the 'avatars' bucket
    const { data, error } = await supabase.storage
      .from('avatars')
      .list(folder, {
        limit: 100,
        offset: 0,
        sortBy: { column: 'name', order: 'asc' },
      });

    if (error) {
      console.error('❌ [FETCH AVATARS DEBUG] Supabase list error:', error);
      return { success: false, error: `Failed to list avatars: ${error.message}` };
    }

    console.log('🔍 [FETCH AVATARS DEBUG] Files listed:', data);

    // Map the file data to include public URLs
    const avatarUrls = data.map(item => {
      const { publicUrl } = supabase.storage
        .from('avatars')
        .getPublicUrl(`${folder}/${item.name}`);

      console.log(`🔍 [FETCH AVATARS DEBUG] Generated URL for ${item.name}:`, publicUrl);
      
      return {
        name: item.name,
        uri: publicUrl
      };
    });

    console.log('✅ [FETCH AVATARS DEBUG] Avatars fetched successfully. Count:', avatarUrls.length);
    return { success: true, avatars: avatarUrls };
  } catch (error) {
    console.error('❌ [FETCH AVATARS DEBUG] Fetch avatars process failed with unhandled error:', error);
    let errorMessage = 'An unexpected error occurred while fetching avatars.';
    if (error && typeof error === 'object' && error.message) {
      errorMessage = error.message;
    }
    return { success: false, error: errorMessage };
  }
};

/**
 * Updates the user's avatar by saving the URL to their auth metadata.
 * This function is intended to be used for both uploaded images and selected avatars.
 * @param {string} userId - The ID of the user (e.g., tsc_number or adm_no).
 * @param {string} avatarPublicUrl - The public URL of the new avatar image.
 * @param {'teacher' | 'student'} userType - The type of user.
 * @returns {Promise<{success: boolean, error?: string}>} - Result of the update operation.
 */
export const updateAvatar = async (userId, avatarPublicUrl, userType) => {
  try {
    console.log('🖼️ [UPDATE AVATAR DEBUG] updateAvatar called for user:', userId, 'Avatar URL:', avatarPublicUrl, 'User Type:', userType);

    if (!avatarPublicUrl) {
      const errorMsg = 'Avatar URL is required.';
      console.error('❌ [UPDATE AVATAR DEBUG] updateAvatar error:', errorMsg);
      return { success: false, error: errorMsg };
    }

    // --- Update the user's metadata in Supabase Auth ---
    console.log('🔍 [UPDATE AVATAR DEBUG] Updating user auth metadata with avatar URL...');
    const { data: authData, error: authError } = await supabase.auth.updateUser({
      data: { 
        avatar_url: avatarPublicUrl,
        // Optionally update user_type if needed, though it's usually set at signup
        // user_type: userType 
      }
    });

    if (authError) {
      console.error('❌ [UPDATE AVATAR DEBUG] Auth metadata update failed:', authError);
      return { success: false, error: `Failed to update profile in auth: ${authError.message}` };
    }

    console.log('✅ [UPDATE AVATAR DEBUG] User auth metadata updated successfully.', authData);

    // --- Also update the specific user table (teachers or students) ---
    // This part depends on your exact table structure and requirements.
    // If you only store avatar URLs in auth metadata, you can omit this.
    // But if you also store them in the teachers/students table, update here:
    /*
    let tableName, idColumn;
    if (userType === 'teacher') {
        tableName = 'teachers';
        idColumn = 'tsc_number';
    } else {
        tableName = 'students';
        idColumn = 'adm_no';
    }

    console.log(`🔍 [UPDATE AVATAR DEBUG] Updating ${tableName} table with avatar URL...`);
    const { error: dbError } = await supabase
      .from(tableName)
      .update({ profile_image: avatarPublicUrl }) // Adjust column name if different
      .eq(idColumn, userId);

    if (dbError) {
      console.error(`❌ [UPDATE AVATAR DEBUG] Database (${tableName}) update failed:`, dbError);
      // Depending on your app's logic, you might want to fail the whole operation
      // if this DB update fails, or just log the error.
      // For now, we'll log it but still return success if auth update succeeded.
      // return { success: false, error: `Failed to update profile in database: ${dbError.message}` };
    } else {
        console.log(`✅ [UPDATE AVATAR DEBUG] ${tableName} table updated successfully.`);
    }
    */

    return {
      success: true,
      publicUrl: avatarPublicUrl, // Return the URL that was set
    };
  } catch (error) {
    console.error('❌ [UPDATE AVATAR DEBUG] updateAvatar process failed with unhandled error:', error);
    let errorMessage = 'An unexpected error occurred while updating avatar.';
    if (error && typeof error === 'object' && error.message) {
      errorMessage = error.message;
    } else {
      console.error('❌ [UPDATE AVATAR DEBUG] Unknown error type:', error);
    }
    return { success: false, error: errorMessage };
  }
};

export const updateUserProfileImage = updateAvatar;

/**
 * Retry wrapper for uploadWithBlob with exponential backoff.
 * @param {string} userId
 * @param {string} source
 * @param {number} retries
 * @returns {Promise<UploadResult>}
 */
export const uploadWithRetry = async (userId, source = 'gallery', retries = 3) => {
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      console.log(`🔄 [UPLOAD DEBUG] Attempt ${attempt}/${retries}`);
      const result = await uploadWithBlob(userId, source);
      if (result.success) {
        return result;
      }
      lastError = result.error;
      console.log(`⚠️ [UPLOAD DEBUG] Attempt ${attempt} failed: ${lastError}`);
      // Wait before retry (exponential backoff)
      await new Promise(r => setTimeout(r, 1000 * attempt));
    } catch (err) {
      lastError = err.message || 'Unknown error';
      console.error(`❌ [UPLOAD DEBUG] Exception in attempt ${attempt}:`, err);
    }
  }

  return { success: false, error: `Failed after ${retries} attempts. Last error: ${lastError}` };
};

/**
 * Selects an avatar and updates the user's profile image.
 * @param {string} userId - The ID of the user (e.g., tsc_number or adm_no).
 * @param {string} avatarPublicUrl - The public URL of the selected avatar.
 * @param {'teacher' | 'student'} userType - The type of user.
 * @returns {Promise<{success: boolean, error?: string, publicUrl?: string}>}
 */
export const selectAvatar = async (userId, avatarPublicUrl, userType) => {
  // This simply calls updateAvatar for convenience
  return updateAvatar(userId, avatarPublicUrl, userType);
};

// --- Legacy/Convenience functions for backward compatibility ---

/**
 * Takes a photo using the camera and uploads it.
 * @param {string} userId - The ID of the user.
 * @returns {Promise<UploadResult>} - Result of the upload operation.
 */
export const takeProfilePhoto = async (userId) => {
  console.log('📸 [UPLOAD DEBUG] takeProfilePhoto called for user:', userId);
  return uploadWithBlob(userId, 'camera');
};

/**
 * Picks a file from the gallery and uploads it.
 * @param {string} userId - The ID of the user.
 * @returns {Promise<UploadResult>} - Result of the upload operation.
 */
export const pickProfileFile = async (userId) => {
  console.log('🖼️ [UPLOAD DEBUG] pickProfileFile called for user:', userId);
  return uploadWithBlob(userId, 'gallery');
};

// Default export for easy importing
export default {
  takeProfilePhoto,
  pickProfileFile,
  uploadWithBlob,
  fetchAvatars,
  updateAvatar,
  updateUserProfileImage,
  uploadWithRetry,
  selectAvatar, // <-- add this line
};