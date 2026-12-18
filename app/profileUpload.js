// Profile photo upload (gallery or camera) + preset avatar helpers.
//
// Uploaded photos are resized to a 512px JPEG and stored in the public
// `avatars` bucket at users/<auth uid>/<timestamp>.jpg (see migration
// 20261120000002_avatar_uploads.sql). The returned publicUrl is what callers
// save to students.profile_image / auth user_metadata.avatar_url.
//
// The gallery uses the system photo picker (Android 13+ Photo Picker, iOS
// PHPicker), so no media-library permission is requested. The camera does
// need permission.
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import supabase from './supabase';

const BUCKET = 'avatars';
const MAX_SIZE = 512;

/**
 * @typedef {Object} UploadResult
 * @property {boolean} success
 * @property {boolean} [canceled] - true when the user backed out of the picker.
 * @property {string} [error]
 * @property {string} [publicUrl]
 * @property {string} [path]
 */

// base64 -> ArrayBuffer without extra dependencies. Uploading an ArrayBuffer
// is reliable on iOS, Android and web; RN Blob uploads can arrive as 0 bytes.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();
export const base64ToArrayBuffer = (b64) => {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const len = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = LOOKUP[clean.charCodeAt(i)];
    const b = LOOKUP[clean.charCodeAt(i + 1)];
    const c = LOOKUP[clean.charCodeAt(i + 2)];
    const d = LOOKUP[clean.charCodeAt(i + 3)];
    if (p < len) bytes[p++] = (a << 2) | (b >> 4);
    if (p < len) bytes[p++] = ((b & 15) << 4) | (c >> 2);
    if (p < len) bytes[p++] = ((c & 3) << 6) | d;
  }
  return bytes.buffer;
};

const pickImage = async (source) => {
  const options = {
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      return { error: 'Camera permission is needed to take a photo. You can enable it in Settings.' };
    }
    return ImagePicker.launchCameraAsync(options);
  }
  return ImagePicker.launchImageLibraryAsync(options);
};

/**
 * Let the user pick (gallery) or take (camera) a photo and upload it.
 * `_legacyId` is ignored: the storage folder is always the signed-in user's
 * auth uid, which is what the storage policies allow.
 * @returns {Promise<UploadResult>}
 */
export const uploadWithBlob = async (_legacyId, source = 'gallery') => {
  try {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return { success: false, error: 'You are not signed in.' };

    const picked = await pickImage(source);
    if (picked.error) return { success: false, error: picked.error };
    if (picked.canceled) return { success: false, canceled: true, error: 'No photo selected.' };
    const asset = picked.assets?.[0];
    if (!asset?.uri) return { success: false, error: 'No photo was returned. Please try again.' };

    // Square crop already done by the picker; shrink + convert (handles HEIC/PNG).
    const resize = (asset.width || 0) > MAX_SIZE ? [{ resize: { width: MAX_SIZE } }] : [];
    const image = await manipulateAsync(asset.uri, resize, {
      compress: 0.8,
      format: SaveFormat.JPEG,
      base64: true,
    });
    if (!image.base64) return { success: false, error: 'Could not read the selected photo.' };

    const path = `users/${user.id}/${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(path, base64ToArrayBuffer(image.base64), {
        contentType: 'image/jpeg',
        cacheControl: '3600',
        upsert: false,
      });
    if (uploadError) return { success: false, error: `Upload failed: ${uploadError.message}` };

    const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(path);

    // Best effort: keep only the newest photo in the user's folder.
    removeOldPhotos(user.id, path).catch(() => {});

    return { success: true, publicUrl, path };
  } catch (error) {
    console.error('Profile photo upload failed:', error);
    const msg = error?.message || 'Unexpected error while uploading.';
    return {
      success: false,
      error: /network request failed/i.test(msg) ? 'Network error. Check your connection and try again.' : msg,
    };
  }
};

const removeOldPhotos = async (uid, keepPath) => {
  const folder = `users/${uid}`;
  const { data } = await supabase.storage.from(BUCKET).list(folder, { limit: 100 });
  const stale = (data || [])
    .map(f => `${folder}/${f.name}`)
    .filter(p => p !== keepPath && !p.endsWith('/.emptyFolderPlaceholder'));
  if (stale.length) await supabase.storage.from(BUCKET).remove(stale);
};

/**
 * Preset avatars from avatars/<students|teachers>/.
 * @param {'teacher' | 'student'} userType
 */
export const fetchAvatars = async (userType) => {
  const folder = userType === 'teacher' ? 'teachers' : 'students';
  const { data, error } = await supabase.storage
    .from(BUCKET)
    .list(folder, { limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } });
  if (error) return { success: false, error: `Failed to list avatars: ${error.message}` };
  return {
    success: true,
    avatars: (data || [])
      .filter(f => f.name && !f.name.startsWith('.'))
      .map(f => ({ name: f.name, uri: supabase.storage.from(BUCKET).getPublicUrl(`${folder}/${f.name}`).data.publicUrl })),
  };
};

/**
 * Save the avatar URL to the user's auth metadata (used by teacher screens).
 * Student/parent screens additionally write students.profile_image.
 */
export const updateAvatar = async (_userId, avatarPublicUrl) => {
  if (!avatarPublicUrl) return { success: false, error: 'Avatar URL is required.' };
  const { error } = await supabase.auth.updateUser({ data: { avatar_url: avatarPublicUrl } });
  if (error) return { success: false, error: `Failed to update profile: ${error.message}` };
  return { success: true, publicUrl: avatarPublicUrl };
};

export const updateUserProfileImage = updateAvatar;
export const selectAvatar = (userId, avatarPublicUrl, userType) => updateAvatar(userId, avatarPublicUrl, userType);

export const uploadWithRetry = async (userId, source = 'gallery', retries = 3) => {
  let last;
  for (let attempt = 1; attempt <= retries; attempt++) {
    last = await uploadWithBlob(userId, source);
    // Don't reopen the picker after a cancel or a permission refusal.
    if (last.success || last.canceled || /permission/i.test(last.error || '')) return last;
    await new Promise(r => setTimeout(r, 1000 * attempt));
  }
  return last;
};

export const takeProfilePhoto = (userId) => uploadWithBlob(userId, 'camera');
export const pickProfileFile = (userId) => uploadWithBlob(userId, 'gallery');

export default {
  takeProfilePhoto,
  pickProfileFile,
  uploadWithBlob,
  fetchAvatars,
  updateAvatar,
  updateUserProfileImage,
  uploadWithRetry,
  selectAvatar,
};
