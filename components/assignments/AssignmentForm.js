// Create / edit an assignment.
//  - Files upload as they are picked, each with its own status and retry.
//  - Removing an existing file only takes effect when the form is saved.
//  - Files uploaded in a cancelled session are removed from storage again.
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, Platform, StyleSheet, KeyboardAvoidingView,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as DocumentPicker from 'expo-document-picker';
import supabase from '../../app/supabase';
import { notify, confirmAsync, palette, classLabel } from '../../utils/classroom';
import {
  uploadAssignmentFile, removeStorageFiles, openAssignmentFile, fileIcon, formatSize, formatDeadline,
  defaultDeadline, SUBMISSION_TYPES, DRAFT, PUBLISHED, isDraft,
} from '../../utils/assignments';
import ModalScreen from '../layout/ModalScreen';
import { MAX_SCALE } from '../../constants/typography';

const pad2 = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

export default function AssignmentForm({
  visible, initial, classes, subjects, defaultClass, userId, schoolId, isDarkMode, onClose, onSaved,
}) {
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);
  const editing = !!initial?.id;

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [cls, setCls] = useState('');
  const [chosenSubjects, setChosenSubjects] = useState([]);
  const [deadline, setDeadline] = useState(defaultDeadline());
  const [points, setPoints] = useState('');
  const [submissionType, setSubmissionType] = useState('file');
  const [files, setFiles] = useState([]); // existing files still attached
  const [removedFiles, setRemovedFiles] = useState([]); // existing files to delete on save
  const [uploads, setUploads] = useState([]); // { key, name, size, status, file?, error? , asset }
  const [picker, setPicker] = useState(null); // 'date' | 'time' | null
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Every open starts from the assignment being edited (or a blank form).
  useEffect(() => {
    if (!visible) return;
    setTitle(initial?.name || '');
    setDescription(initial?.description || '');
    setContent(initial?.content || '');
    setCls(initial?.class || defaultClass || '');
    setChosenSubjects(initial?.subjects || []);
    setDeadline(initial?.deadline ? new Date(initial.deadline) : defaultDeadline());
    setPoints(initial?.points != null && initial.points !== '' ? String(initial.points) : '');
    setSubmissionType(initial?.submission_type || 'file');
    setFiles(initial?.files || []);
    setRemovedFiles([]);
    setUploads([]);
    setPicker(null);
    setDirty(false);
  }, [visible, initial]);

  const change = (setter) => (value) => { setter(value); setDirty(true); };
  const busyUploading = uploads.some(u => u.status === 'uploading');

  // ---- Files -----------------------------------------------------------------
  const startUpload = async (entry) => {
    setUploads(prev => prev.map(u => (u.key === entry.key ? { ...u, status: 'uploading', error: null } : u)));
    try {
      const file = await uploadAssignmentFile(entry.asset, userId);
      setUploads(prev => prev.map(u => (u.key === entry.key ? { ...u, status: 'done', file } : u)));
    } catch (error) {
      console.error('Upload failed:', error);
      setUploads(prev => prev.map(u => (u.key === entry.key ? { ...u, status: 'error', error: error.message || 'Upload failed' } : u)));
    }
  };

  const pickFiles = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
      if (result.canceled || !result.assets?.length) return;
      const entries = result.assets.map(asset => ({
        key: `${Date.now()}-${Math.random()}`, name: asset.name, size: asset.size, status: 'uploading', asset,
      }));
      setUploads(prev => [...prev, ...entries]);
      setDirty(true);
      entries.forEach(startUpload);
    } catch (error) {
      notify('Error', error.message || 'Could not open the file picker');
    }
  };

  const removeUpload = (entry) => {
    setUploads(prev => prev.filter(u => u.key !== entry.key));
    if (entry.file) removeStorageFiles([entry.file.file_url]); // uploaded this session only
  };

  const removeExisting = (file) => {
    setFiles(prev => prev.filter(f => f !== file));
    setRemovedFiles(prev => [...prev, file]);
    setDirty(true);
  };

  const open = (file) => openAssignmentFile(file).catch(e => notify('Could not open file', e.message));

  // ---- Close / save ----------------------------------------------------------
  const discardUploads = () =>
    removeStorageFiles(uploads.filter(u => u.file).map(u => u.file.file_url));

  const requestClose = async () => {
    if (saving) return;
    if (dirty && !(await confirmAsync('Discard changes?', 'Your changes to this assignment will be lost.', 'Discard', true))) return;
    discardUploads();
    onClose();
  };

  const save = async (status) => {
    if (!title.trim()) return notify('Missing title', 'Give the assignment a title.');
    if (!content.trim()) return notify('Missing instructions', 'Write the instructions for students.');
    if (!cls) return notify('Missing class', 'Choose the class this assignment is for.');
    if (!deadline || Number.isNaN(deadline.getTime())) return notify('Missing deadline', 'Choose a due date and time.');
    const pointsValue = points.trim() === '' ? null : Number(points);
    if (pointsValue != null && (!Number.isInteger(pointsValue) || pointsValue < 0 || pointsValue > 1000)) {
      return notify('Invalid points', 'Points must be a whole number between 0 and 1000.');
    }
    if (busyUploading) return notify('Still uploading', 'Wait for the files to finish uploading.');
    if (uploads.some(u => u.status === 'error')) {
      return notify('Upload failed', 'Retry or remove the files that failed to upload.');
    }
    if (status !== DRAFT && deadline < new Date() &&
        !(await confirmAsync('Deadline has passed', `The due date (${formatDeadline(deadline)}) is in the past. Save anyway?`, 'Save'))) {
      return;
    }

    setSaving(true);
    try {
      const fields = {
        name: title.trim(),
        description: description.trim(),
        content: content.trim(),
        deadline: deadline.toISOString(),
        status,
        class: cls,
        subjects: chosenSubjects.length ? chosenSubjects : null,
        submission_type: submissionType,
        points: pointsValue,
        // Files live in assignment_files; the old column is emptied so students don't see them twice.
        attachments: [],
      };

      let row;
      if (editing) {
        const { data, error } = await supabase.from('assignments').update(fields).eq('id', initial.id).select().single();
        if (error) throw error;
        row = data;
      } else {
        const { data, error } = await supabase
          .from('assignments')
          .insert([{ ...fields, category: '', created_by: userId, school_id: schoolId }])
          .select()
          .single();
        if (error) throw error;
        row = data;
      }

      // Removed files: delete their rows (keeps comments on the others) and storage.
      const removedWithRows = removedFiles.filter(f => f.id);
      if (removedWithRows.length) {
        const { error } = await supabase.from('assignment_files').delete().in('id', removedWithRows.map(f => f.id));
        if (error) throw error;
      }
      await removeStorageFiles(removedFiles.map(f => f.file_url));

      // New uploads, plus old-column files that are kept, become assignment_files rows.
      const toInsert = [
        ...uploads.filter(u => u.file).map(u => u.file),
        ...files.filter(f => f.legacy).map(f => ({ file_url: f.file_url, file_name: f.file_name, public_url: null })),
      ].map(f => ({
        assignment_id: row.id,
        file_url: f.file_url,
        public_url: f.public_url ?? null,
        file_name: f.file_name,
        file_type: f.file_type ?? null,
        file_size: f.file_size ?? null,
        uploaded_by: userId,
      }));
      let insertedFiles = [];
      if (toInsert.length) {
        const { data, error } = await supabase.from('assignment_files').insert(toInsert).select();
        if (error) throw new Error(`The assignment was saved, but its files could not be attached: ${error.message}`);
        insertedFiles = data || [];
      }

      const keptFiles = files.filter(f => !f.legacy);
      setDirty(false);
      onSaved({
        ...row,
        deadline: new Date(row.deadline),
        subjects: Array.isArray(row.subjects) ? row.subjects : [],
        files: [...keptFiles, ...insertedFiles],
      }, { wasDraft: isDraft(initial), created: !editing });
    } catch (error) {
      console.error('Error saving assignment:', error);
      notify('Could not save', error.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  };

  // ---- Date & time -----------------------------------------------------------
  const onPick = (event, value) => {
    const mode = picker;
    setPicker(null);
    if (event?.type === 'dismissed' || !value) return;
    const next = new Date(deadline);
    if (mode === 'date') next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate());
    else next.setHours(value.getHours(), value.getMinutes(), 0, 0);
    setDeadline(next);
    setDirty(true);
  };

  const toggleSubject = (name) => {
    setChosenSubjects(prev => (prev.includes(name) ? prev.filter(x => x !== name) : [...prev, name]));
    setDirty(true);
  };

  const Label = ({ children, required }) => (
    <Text style={s.label}>{children}{required ? <Text style={{ color: c.danger }}> *</Text> : null}</Text>
  );

  const isPublishedEdit = editing && !isDraft(initial);
  const primaryLabel = isPublishedEdit ? 'Save changes' : 'Publish';

  return (
    <ModalScreen visible={visible} animationType="slide" onRequestClose={requestClose} background={c.card} keyboard={false}>
      <View style={s.container}>
        <View style={s.header}>
          <TouchableOpacity onPress={requestClose} style={s.iconButton} accessibilityLabel="Close">
            <MaterialIcons name="close" size={24} color={c.text} />
          </TouchableOpacity>
          <Text style={s.title}>{editing ? 'Edit assignment' : 'New assignment'}</Text>
        </View>

        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            <Label required>Title</Label>
            <TextInput style={s.input} value={title} onChangeText={change(setTitle)} placeholder="e.g. Fractions worksheet" placeholderTextColor={c.muted} />

            <Label>Short description</Label>
            <TextInput style={s.input} value={description} onChangeText={change(setDescription)} placeholder="One line shown on the card" placeholderTextColor={c.muted} />

            <Label required>Instructions</Label>
            <TextInput
              style={[s.input, { minHeight: 140, textAlignVertical: 'top' }]}
              value={content}
              onChangeText={change(setContent)}
              placeholder="What should students do?"
              placeholderTextColor={c.muted}
              multiline
            />

            <Label required>Class</Label>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow}>
              {classes.map(name => (
                <TouchableOpacity key={name} style={[s.chip, cls === name && s.chipActive]} onPress={() => { setCls(name); setDirty(true); }}>
                  <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.chipText, cls === name && s.chipTextActive]}>{classLabel(name)}</Text>
                </TouchableOpacity>
              ))}
              {classes.length === 0 && <Text style={s.muted}>No classes found for your school.</Text>}
            </ScrollView>

            <Label>Subjects</Label>
            <View style={s.wrapRow}>
              {subjects.map(name => {
                const on = chosenSubjects.includes(name);
                return (
                  <TouchableOpacity key={name} style={[s.chip, on && s.chipActive]} onPress={() => toggleSubject(name)}>
                    {on ? <MaterialIcons name="check" size={14} color="#fff" style={{ marginRight: 4 }} /> : null}
                    <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.chipText, on && s.chipTextActive]}>{name}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Label required>Due</Label>
            {Platform.OS === 'web' ? (
              <input
                type="datetime-local"
                value={toLocalInput(deadline)}
                onChange={e => { if (e.target.value) { setDeadline(new Date(e.target.value)); setDirty(true); } }}
                style={{ padding: 12, borderRadius: 10, border: `1px solid ${c.border}`, background: c.cardAlt, color: c.text, fontSize: 15 }}
              />
            ) : (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity style={[s.input, s.pickerButton, { flex: 3 }]} onPress={() => setPicker('date')}>
                  <MaterialIcons name="event" size={18} color={c.primary} />
                  <Text style={s.inputText}>{deadline.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[s.input, s.pickerButton, { flex: 2 }]} onPress={() => setPicker('time')}>
                  <MaterialIcons name="schedule" size={18} color={c.primary} />
                  <Text style={s.inputText}>{`${pad2(deadline.getHours())}:${pad2(deadline.getMinutes())}`}</Text>
                </TouchableOpacity>
              </View>
            )}
            {picker && Platform.OS !== 'web' && (
              <DateTimePicker value={deadline} mode={picker} display="default" onChange={onPick} />
            )}

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Label>Points</Label>
                <TextInput
                  style={s.input}
                  value={points}
                  onChangeText={v => { setPoints(v.replace(/[^0-9]/g, '')); setDirty(true); }}
                  keyboardType="number-pad"
                  placeholder="Optional"
                  placeholderTextColor={c.muted}
                  maxLength={4}
                />
              </View>
            </View>

            <Label>How students hand it in</Label>
            <View style={s.wrapRow}>
              {SUBMISSION_TYPES.map(t => (
                <TouchableOpacity key={t.key} style={[s.chip, submissionType === t.key && s.chipActive]} onPress={() => { setSubmissionType(t.key); setDirty(true); }}>
                  <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.chipText, submissionType === t.key && s.chipTextActive]}>{t.label}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <Label>Attachments</Label>
            {files.map(file => (
              <View key={file.id ?? file.file_url} style={s.fileRow}>
                <TouchableOpacity style={s.fileMain} onPress={() => open(file)}>
                  <MaterialIcons name={fileIcon(file)} size={22} color={c.primary} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.fileName} numberOfLines={1}>{file.file_name || 'File'}</Text>
                    {file.file_size ? <Text style={s.muted}>{formatSize(file.file_size)}</Text> : null}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => removeExisting(file)} style={s.iconButton} accessibilityLabel={`Remove ${file.file_name}`}>
                  <MaterialIcons name="close" size={20} color={c.danger} />
                </TouchableOpacity>
              </View>
            ))}
            {uploads.map(u => (
              <View key={u.key} style={s.fileRow}>
                <View style={s.fileMain}>
                  {u.status === 'uploading' ? <ActivityIndicator size="small" color={c.primary} />
                    : u.status === 'error' ? <MaterialIcons name="error-outline" size={22} color={c.danger} />
                    : <MaterialIcons name="check-circle" size={22} color="#2E7D32" />}
                  <View style={{ flex: 1 }}>
                    <Text style={s.fileName} numberOfLines={1}>{u.name}</Text>
                    <Text style={[s.muted, u.status === 'error' && { color: c.danger }]} numberOfLines={2}>
                      {u.status === 'uploading' ? 'Uploading…' : u.status === 'error' ? u.error : `Uploaded${u.size ? ` · ${formatSize(u.size)}` : ''}`}
                    </Text>
                  </View>
                </View>
                {u.status === 'error' && (
                  <TouchableOpacity onPress={() => startUpload(u)} style={s.iconButton} accessibilityLabel="Retry upload">
                    <MaterialIcons name="refresh" size={20} color={c.primary} />
                  </TouchableOpacity>
                )}
                {u.status !== 'uploading' && (
                  <TouchableOpacity onPress={() => removeUpload(u)} style={s.iconButton} accessibilityLabel={`Remove ${u.name}`}>
                    <MaterialIcons name="close" size={20} color={c.danger} />
                  </TouchableOpacity>
                )}
              </View>
            ))}
            {removedFiles.length > 0 && (
              <Text style={s.muted}>{removedFiles.length} file(s) will be removed when you save.</Text>
            )}
            <TouchableOpacity style={s.addFile} onPress={pickFiles}>
              <MaterialIcons name="attach-file" size={20} color={c.primary} />
              <Text style={s.addFileText}>Add files</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>

        <View style={s.footer}>
          {!isPublishedEdit && (
            <TouchableOpacity style={[s.secondary, saving && { opacity: 0.5 }]} onPress={() => save(DRAFT)} disabled={saving}>
              <Text style={s.secondaryText}>Save draft</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[s.primary, (saving || busyUploading) && { opacity: 0.5 }]} onPress={() => save(isPublishedEdit ? (initial.status || PUBLISHED) : PUBLISHED)} disabled={saving || busyUploading}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>{busyUploading ? 'Uploading…' : primaryLabel}</Text>}
          </TouchableOpacity>
        </View>
      </View>
    </ModalScreen>
  );
}

const makeStyles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.card },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 56, borderBottomWidth: 1, borderBottomColor: c.border },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: c.text },
  body: { padding: 16, paddingBottom: 32, gap: 6, maxWidth: 760, width: '100%', alignSelf: 'center' },
  label: { color: c.text, fontWeight: '700', fontSize: 14, marginTop: 12, marginBottom: 4 },
  input: { minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.cardAlt, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 15 },
  inputText: { color: c.text, fontSize: 15 },
  pickerButton: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  muted: { color: c.muted, fontSize: 12 },
  chipRow: { gap: 8, paddingVertical: 2 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: c.primary, backgroundColor: c.card },
  chipActive: { backgroundColor: c.primary },
  chipText: { color: c.primary, fontWeight: '600' },
  chipTextActive: { color: '#fff' },
  fileRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, borderWidth: 1, borderColor: c.border, marginBottom: 6, paddingLeft: 10 },
  fileMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
  fileName: { color: c.text, fontWeight: '600' },
  addFile: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', borderColor: c.primary, marginTop: 4 },
  addFileText: { color: c.primary, fontWeight: '700' },
  footer: { flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: c.border },
  secondary: { flex: 1, minHeight: 50, borderRadius: 10, borderWidth: 1, borderColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: c.primary, fontWeight: '700', fontSize: 16 },
  primary: { flex: 2, minHeight: 50, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
