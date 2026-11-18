// Data helpers for the teacher Assignments tab.
import { Linking, Platform } from 'react-native';
import { File as FSFile } from 'expo-file-system';
import supabase from '../app/supabase';

export const BUCKET = 'assignments';
export const DRAFT = 'Draft';
// Published assignments keep the status value the students' screen already understands.
export const PUBLISHED = 'Not started';
export const MAX_FILE_MB = 25;

export const isDraft = (a) => a?.status === DRAFT;

export const SUBMISSION_TYPES = [
  { key: 'file', label: 'Upload a file' },
  { key: 'text', label: 'Written answer' },
  { key: 'in class', label: 'Hand in on paper' },
];

const MIME = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  zip: 'application/zip', txt: 'text/plain',
};
const extOf = (name) => (String(name || '').split('.').pop() || '').toLowerCase();

export const fileIcon = (file) => {
  const t = `${file?.file_type || ''} ${extOf(file?.file_name)}`.toLowerCase();
  if (t.includes('pdf')) return 'picture-as-pdf';
  if (/image|jpe?g|png|gif/.test(t)) return 'image';
  if (/word|docx?\b/.test(t)) return 'description';
  if (/sheet|excel|xlsx?\b/.test(t)) return 'grid-on';
  if (/presentation|powerpoint|pptx?\b/.test(t)) return 'slideshow';
  if (t.includes('zip')) return 'folder-zip';
  return 'insert-drive-file';
};

export const formatSize = (bytes) => {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Upload one picked document and return its assignment_files fields.
 * Sends the real bytes (the old code uploaded base64 text, corrupting files).
 */
export async function uploadAssignmentFile(asset, userId, folder = `assignments/${userId}`) {
  if (asset.size && asset.size > MAX_FILE_MB * 1024 * 1024) {
    throw new Error(`${asset.name} is larger than ${MAX_FILE_MB} MB.`);
  }
  const ext = extOf(asset.name) || 'bin';
  // `folder` lets student submissions live under submissions/<adm_no>/<assignment>.
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const contentType = asset.mimeType || MIME[ext] || 'application/octet-stream';

  let body;
  if (Platform.OS === 'web') {
    body = asset.file || (await (await fetch(asset.uri)).blob());
  } else {
    const bytes = await new FSFile(asset.uri).bytes();
    body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  const { data, error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType, upsert: false });
  if (error) throw error;
  const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(data.path);
  return {
    file_url: data.path,
    public_url: publicUrl,
    file_name: asset.name || `file.${ext}`,
    file_type: contentType,
    file_size: asset.size || null,
  };
}

/** Open a file through a link that expires after an hour (works for private buckets). */
export async function openAssignmentFile(file) {
  let url = null;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(file.file_url, 3600);
  if (!error && data?.signedUrl) url = data.signedUrl;
  else if (file.public_url) url = file.public_url;
  if (!url) throw new Error(error?.message || 'File not found');
  if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
  else await Linking.openURL(url);
}

export async function removeStorageFiles(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  const { error } = await supabase.storage.from(BUCKET).remove(list);
  if (error) console.warn('Could not remove files from storage:', error.message);
}

/** Delete assignments together with their file rows and stored files. */
export async function deleteAssignmentsFully(assignments) {
  const ids = assignments.map(a => a.id);
  if (!ids.length) return;
  const paths = assignments.flatMap(a => (a.files || []).map(f => f.file_url));
  const { error: filesError } = await supabase.from('assignment_files').delete().in('assignment_id', ids);
  if (filesError) throw filesError;
  const { error } = await supabase.from('assignments').delete().in('id', ids);
  if (error) throw error;
  await removeStorageFiles(paths);
}

/** Merge assignment_files rows with any paths left in the old `attachments` column. */
export function normalizeAssignment(row, fileRows) {
  const files = [...fileRows];
  const known = new Set(files.map(f => f.file_url));
  (Array.isArray(row.attachments) ? row.attachments : []).forEach(path => {
    if (path && typeof path === 'string' && !known.has(path)) {
      files.push({ file_url: path, file_name: path.split('/').pop(), legacy: true });
    }
  });
  return {
    ...row,
    deadline: row.deadline ? new Date(row.deadline) : null,
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    files,
  };
}

// ---- Due dates --------------------------------------------------------------
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const pad2 = (n) => String(n).padStart(2, '0');
export const formatDeadline = (d) =>
  d ? `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : 'No deadline';

/** Badge text + tone for a card: draft / overdue / due today / soon / later. */
export function dueInfo(assignment, now = new Date()) {
  if (isDraft(assignment)) return { label: 'Draft', tone: 'muted' };
  const d = assignment.deadline;
  if (!d) return { label: 'No deadline', tone: 'muted' };
  const days = Math.round((startOfDay(d) - startOfDay(now)) / 86400000);
  if (d < now) {
    const late = Math.max(0, -days);
    return { label: late === 0 ? 'Closed today' : `Closed ${late} day${late === 1 ? '' : 's'} ago`, tone: 'danger' };
  }
  if (days === 0) return { label: `Due today ${pad2(d.getHours())}:${pad2(d.getMinutes())}`, tone: 'warning' };
  if (days === 1) return { label: 'Due tomorrow', tone: 'warning' };
  if (days <= 7) return { label: `Due in ${days} days`, tone: 'info' };
  return { label: `Due ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, tone: 'neutral' };
}

/** Default deadline: one week from today at 23:59. */
export const defaultDeadline = () => {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  d.setHours(23, 59, 0, 0);
  return d;
};
