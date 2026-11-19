// Read-only view of one assignment with its actions.
import React, { useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { notify, palette, classLabel } from '../../utils/classroom';
import {
  openAssignmentFile, fileIcon, formatSize, formatDeadline, dueInfo, isDraft, SUBMISSION_TYPES,
} from '../../utils/assignments';
import ModalScreen from '../layout/ModalScreen';
import SubmissionsPanel from './SubmissionsPanel';
import { MAX_SCALE } from '../../constants/typography';

export default function AssignmentDetail({ assignment, schoolId, isDarkMode, onClose, onEdit, onRemind, onDelete, onPublish }) {
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);
  const [opening, setOpening] = useState(null);
  const [showSubmissions, setShowSubmissions] = useState(false);
  if (!assignment) return null;

  const due = dueInfo(assignment);
  const tone = toneColors(c)[due.tone];
  const draft = isDraft(assignment);
  const submission = SUBMISSION_TYPES.find(t => t.key === assignment.submission_type)?.label;

  const open = async (file) => {
    setOpening(file.file_url);
    try {
      await openAssignmentFile(file);
    } catch (e) {
      notify('Could not open file', e.message);
    } finally {
      setOpening(null);
    }
  };

  const Meta = ({ icon, children }) => (
    <View style={s.metaRow}>
      <MaterialIcons name={icon} size={18} color={c.muted} />
      <Text style={s.metaText}>{children}</Text>
    </View>
  );

  return (
    <ModalScreen visible animationType="slide" onRequestClose={onClose} background={c.card}>
      <View style={s.container}>
        <View style={s.header}>
          <TouchableOpacity onPress={onClose} style={s.iconButton} accessibilityLabel="Back">
            <MaterialIcons name="arrow-back" size={24} color={c.text} />
          </TouchableOpacity>
          <Text style={s.headerTitle} numberOfLines={1}>Assignment</Text>
          <TouchableOpacity onPress={onEdit} style={s.iconButton} accessibilityLabel="Edit">
            <MaterialIcons name="edit" size={22} color={c.primary} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={s.body}>
          <View style={[s.badge, { backgroundColor: tone.bg }]}>
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.badgeText, { color: tone.fg }]}>{due.label}</Text>
          </View>
          <Text style={s.title}>{assignment.name}</Text>
          {assignment.description ? <Text style={s.description}>{assignment.description}</Text> : null}

          <View style={s.metaBlock}>
            <Meta icon="event">Due {formatDeadline(assignment.deadline)}</Meta>
            <Meta icon="groups">{classLabel(assignment.class)}</Meta>
            {assignment.subjects.length > 0 && <Meta icon="menu-book">{assignment.subjects.join(', ')}</Meta>}
            {assignment.points != null && assignment.points !== '' && <Meta icon="star-outline">{assignment.points} points</Meta>}
            {submission && <Meta icon="assignment-turned-in">{submission}</Meta>}
          </View>

          {!draft && (
            <TouchableOpacity
              style={s.submissionsButton}
              onPress={() => setShowSubmissions(true)}
              accessibilityRole="button"
              accessibilityLabel="View and grade submissions"
            >
              <MaterialIcons name="fact-check" size={22} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text style={s.submissionsTitle}>Submissions & grading</Text>
                <Text style={s.muted}>See who handed in, open their work and grade it</Text>
              </View>
              <MaterialIcons name="chevron-right" size={22} color={c.muted} />
            </TouchableOpacity>
          )}

          <Text style={s.sectionTitle}>Instructions</Text>
          <Text style={s.content} selectable>{assignment.content || 'No instructions.'}</Text>

          <Text style={s.sectionTitle}>Attachments ({assignment.files.length})</Text>
          {assignment.files.length === 0 && <Text style={s.muted}>No files attached.</Text>}
          {assignment.files.map(file => (
            <TouchableOpacity key={file.id ?? file.file_url} style={s.fileRow} onPress={() => open(file)}>
              <MaterialIcons name={fileIcon(file)} size={24} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Text style={s.fileName} numberOfLines={1}>{file.file_name || 'File'}</Text>
                {file.file_size ? <Text style={s.muted}>{formatSize(file.file_size)}</Text> : null}
              </View>
              {opening === file.file_url ? <ActivityIndicator color={c.primary} /> : <MaterialIcons name="open-in-new" size={20} color={c.muted} />}
            </TouchableOpacity>
          ))}

          {draft && (
            <View style={s.note}>
              <MaterialIcons name="visibility-off" size={18} color={c.muted} />
              <Text style={s.noteText}>This is a draft. Students can't see it until you publish it.</Text>
            </View>
          )}
        </ScrollView>

        <View style={s.footer}>
          <TouchableOpacity style={s.footerAction} onPress={onDelete} accessibilityLabel="Delete">
            <MaterialIcons name="delete-outline" size={22} color={c.danger} />
            <Text style={[s.footerActionText, { color: c.danger }]}>Delete</Text>
          </TouchableOpacity>
          {draft ? (
            <TouchableOpacity style={s.primary} onPress={onPublish}>
              <MaterialIcons name="publish" size={20} color="#fff" />
              <Text style={s.primaryText}>Publish</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={s.primary} onPress={onRemind}>
              <MaterialIcons name="notifications-active" size={20} color="#fff" />
              <Text style={s.primaryText}>Remind class</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
      {/* Rendered inside this modal so it stacks correctly on iOS. */}
      {showSubmissions && (
        <SubmissionsPanel
          assignment={assignment}
          schoolId={schoolId}
          isDarkMode={isDarkMode}
          onClose={() => setShowSubmissions(false)}
        />
      )}
    </ModalScreen>
  );
}

export const toneColors = (c) => ({
  muted: { bg: c.cardAlt, fg: c.muted },
  danger: { bg: c.dangerSoft, fg: c.danger },
  warning: { bg: '#FFF3E0', fg: '#B45F06' },
  info: { bg: c.primarySoft, fg: c.primary },
  neutral: { bg: c.cardAlt, fg: c.text },
});

const makeStyles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.card },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 56, borderBottomWidth: 1, borderBottomColor: c.border },
  headerTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: c.text },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { padding: 16, paddingBottom: 32, maxWidth: 760, width: '100%', alignSelf: 'center' },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgeText: { fontWeight: '700', fontSize: 12 },
  title: { color: c.text, fontSize: 22, fontWeight: '800', marginTop: 8 },
  description: { color: c.muted, fontSize: 15, marginTop: 4 },
  metaBlock: { marginTop: 14, padding: 12, borderRadius: 10, backgroundColor: c.cardAlt, gap: 8 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaText: { color: c.text, fontSize: 14, flex: 1 },
  sectionTitle: { color: c.text, fontSize: 16, fontWeight: '700', marginTop: 20, marginBottom: 8 },
  content: { color: c.text, fontSize: 15, lineHeight: 22 },
  muted: { color: c.muted, fontSize: 13 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border, marginBottom: 8 },
  fileName: { color: c.text, fontWeight: '600' },
  note: { flexDirection: 'row', gap: 8, marginTop: 20, padding: 12, borderRadius: 10, backgroundColor: c.cardAlt },
  submissionsButton: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, marginTop: 16, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: c.primary, backgroundColor: c.primarySoft },
  submissionsTitle: { color: c.text, fontWeight: '700', fontSize: 15 },
  noteText: { flex: 1, color: c.muted },
  footer: { flexDirection: 'row', gap: 10, padding: 12, borderTopWidth: 1, borderTopColor: c.border },
  footerAction: { minHeight: 50, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  footerActionText: { fontWeight: '700' },
  primary: { flex: 1, flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
