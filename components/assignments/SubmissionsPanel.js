// Teacher: who handed in an assignment, and grading.
//
// Lists every student in the assignment's class with their status
// (Missing / Handed in / Late / Returned / Graded). Tapping a student opens
// their work (written answer and/or file) with a grade + feedback form.
// Grades for work handed in on paper can be recorded for "missing" students.
// Writes go through grade_submission / return_submission (migration …0009),
// which check the teacher's school and notify the student.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, FlatList, StyleSheet, ActivityIndicator, RefreshControl,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import supabase from '../../app/supabase';
import { notify, palette, classLabel } from '../../utils/classroom';
import { openAssignmentFile, fileIcon, formatSize, formatDeadline } from '../../utils/assignments';
import ModalScreen from '../layout/ModalScreen';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'tograde', label: 'To grade' },
  { key: 'graded', label: 'Graded' },
  { key: 'missing', label: 'Missing' },
];

// submissions.submitted_at is "timestamp without time zone" holding UTC.
const parseTs = (v) => (v ? new Date(/(Z|[+-]\d\d:?\d\d)$/.test(String(v)) ? v : `${v}Z`) : null);

function statusOf(sub, deadline) {
  if (!sub || sub.status === 'Not started') return { key: 'missing', label: 'Missing' };
  if (sub.status === 'Graded') return { key: 'graded', label: `Graded${sub.grade ? `: ${sub.grade}` : ''}` };
  if (sub.status === 'In progress') return { key: 'returned', label: 'Returned' };
  const at = parseTs(sub.submitted_at);
  const late = at && deadline && at > deadline;
  return { key: 'tograde', label: late ? 'Handed in late' : 'Handed in', late };
}

export default function SubmissionsPanel({ assignment, schoolId, isDarkMode, onClose }) {
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const [roster, setRoster] = useState([]);
  const [subs, setSubs] = useState({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState(null); // adm_no

  const sid = assignment.school_id || schoolId;

  const load = useCallback(async () => {
    setError(null);
    try {
      if (!sid) throw new Error('This assignment is not linked to a school.');
      const [rosterRes, subsRes] = await Promise.all([
        supabase.from('students').select('adm_no, name').eq('school_id', sid).eq('class', assignment.class).order('name'),
        supabase.from('submissions').select('*').eq('assignment_id', assignment.id),
      ]);
      if (rosterRes.error) throw rosterRes.error;
      if (subsRes.error) throw subsRes.error;
      setRoster(rosterRes.data || []);
      setSubs(Object.fromEntries((subsRes.data || []).map(x => [x.student_adm_no, x])));
    } catch (e) {
      setError(e.message || 'Could not load submissions.');
    }
  }, [sid, assignment.id, assignment.class]);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const rows = useMemo(() => roster.map(st => ({ ...st, sub: subs[st.adm_no], status: statusOf(subs[st.adm_no], assignment.deadline) })), [roster, subs, assignment.deadline]);
  const counts = useMemo(() => ({
    all: rows.length,
    tograde: rows.filter(r => r.status.key === 'tograde').length,
    graded: rows.filter(r => r.status.key === 'graded').length,
    missing: rows.filter(r => r.status.key === 'missing' || r.status.key === 'returned').length,
  }), [rows]);
  const shown = rows.filter(r =>
    filter === 'all' ? true
      : filter === 'missing' ? (r.status.key === 'missing' || r.status.key === 'returned')
        : r.status.key === filter);

  const badgeColors = {
    missing: { bg: c.dangerSoft, fg: c.danger },
    returned: { bg: '#FFF3E0', fg: '#B45F06' },
    tograde: { bg: c.primarySoft, fg: c.primary },
    graded: { bg: isDarkMode ? '#14321F' : '#DCFCE7', fg: isDarkMode ? '#4ADE80' : '#166534' },
  };

  const selectedRow = rows.find(r => r.adm_no === selected) || null;

  return (
    <ModalScreen visible animationType="slide" onRequestClose={selectedRow ? () => setSelected(null) : onClose} background={c.card}>
      <View style={s.container}>
        <View style={s.header}>
          <TouchableOpacity
            onPress={selectedRow ? () => setSelected(null) : onClose}
            style={s.iconButton}
            accessibilityRole="button"
            accessibilityLabel="Back"
          >
            <MaterialIcons name="arrow-back" size={24} color={c.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.headerTitle} numberOfLines={1}>{selectedRow ? selectedRow.name : 'Submissions'}</Text>
            <Text style={s.headerSub} numberOfLines={1}>{assignment.name} · {classLabel(assignment.class)}</Text>
          </View>
        </View>

        {loading ? (
          <View style={s.center}><ActivityIndicator size="large" color={c.primary} /></View>
        ) : error ? (
          <View style={s.center}>
            <MaterialIcons name="error-outline" size={40} color={c.muted} />
            <Text style={s.muted}>{error}</Text>
            <TouchableOpacity style={s.primary} onPress={() => { setLoading(true); load().finally(() => setLoading(false)); }}>
              <Text style={s.primaryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : selectedRow ? (
          <GradeView
            row={selectedRow}
            assignment={assignment}
            c={c}
            s={s}
            badge={badgeColors[selectedRow.status.key]}
            onSaved={async () => { await load(); setSelected(null); }}
          />
        ) : (
          <>
            <View style={s.summary}>
              <Text style={s.summaryText}>
                Due {formatDeadline(assignment.deadline)} · {counts.all - counts.missing} of {counts.all} handed in
              </Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={s.filters}>
              {FILTERS.map(f => {
                const on = filter === f.key;
                return (
                  <TouchableOpacity
                    key={f.key}
                    onPress={() => setFilter(f.key)}
                    style={[s.chip, on && s.chipOn]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[s.chipText, on && s.chipTextOn]}>{f.label} ({counts[f.key]})</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <FlatList
              data={shown}
              keyExtractor={r => r.adm_no}
              contentContainerStyle={s.list}
              refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
              ListEmptyComponent={<Text style={[s.muted, { textAlign: 'center', marginTop: 24 }]}>
                {roster.length ? 'Nobody in this list.' : 'No students found in this class.'}
              </Text>}
              renderItem={({ item: r }) => {
                const b = badgeColors[r.status.key];
                return (
                  <TouchableOpacity
                    style={s.row}
                    onPress={() => setSelected(r.adm_no)}
                    accessibilityRole="button"
                    accessibilityLabel={`${r.name}, ${r.status.label}`}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.rowName} numberOfLines={1}>{r.name || r.adm_no}</Text>
                      <Text style={s.muted} numberOfLines={1}>
                        ADM {r.adm_no}
                        {r.sub?.submitted_at ? ` · ${parseTs(r.sub.submitted_at).toLocaleDateString()}` : ''}
                      </Text>
                    </View>
                    <View style={[s.badge, { backgroundColor: b.bg }]}>
                      <Text style={[s.badgeText, { color: b.fg }]}>{r.status.label}</Text>
                    </View>
                    <MaterialIcons name="chevron-right" size={22} color={c.muted} />
                  </TouchableOpacity>
                );
              }}
            />
          </>
        )}
      </View>
    </ModalScreen>
  );
}

function GradeView({ row, assignment, c, s, badge, onSaved }) {
  const sub = row.sub;
  const [grade, setGrade] = useState(sub?.status === 'Graded' ? sub.grade || '' : '');
  const [feedback, setFeedback] = useState(sub?.status === 'Graded' ? sub.feedback || '' : '');
  const [busy, setBusy] = useState(null); // 'grade' | 'return'
  const [formError, setFormError] = useState('');
  const [opening, setOpening] = useState(false);
  const handedIn = sub && (sub.status === 'Submitted' || sub.status === 'Graded');

  const save = async () => {
    const g = grade.trim();
    if (!g) return setFormError('Enter a grade.');
    if (/^\d+(\.\d+)?$/.test(g) && assignment.points != null && Number(g) > Number(assignment.points)) {
      return setFormError(`The grade can't be more than ${assignment.points} points.`);
    }
    setBusy('grade');
    setFormError('');
    const { error } = await supabase.rpc('grade_submission', {
      p_assignment_id: assignment.id, p_adm_no: row.adm_no, p_grade: g, p_feedback: feedback.trim() || null,
    });
    setBusy(null);
    if (error) {
      return setFormError(error.code === 'PGRST202' ? 'Grading is still being set up (database migration …0009).' : error.message);
    }
    notify('Grade saved', `${row.name} has been notified.`);
    onSaved();
  };

  const giveBack = async () => {
    const note = feedback.trim();
    if (!note) return setFormError('Write what the student should change in the feedback box first.');
    setBusy('return');
    setFormError('');
    const { error } = await supabase.rpc('return_submission', {
      p_assignment_id: assignment.id, p_adm_no: row.adm_no, p_note: note,
    });
    setBusy(null);
    if (error) {
      return setFormError(error.code === 'PGRST202' ? 'Grading is still being set up (database migration …0009).' : error.message);
    }
    notify('Returned', `${row.name} can now change their work and hand it in again.`);
    onSaved();
  };

  const openFile = async () => {
    setOpening(true);
    try {
      await openAssignmentFile({ file_url: sub.attachment_url, file_name: sub.file_name });
    } catch (e) {
      notify('Could not open file', e.message);
    } finally {
      setOpening(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
      <View style={[s.badge, { backgroundColor: badge.bg, alignSelf: 'flex-start' }]}>
        <Text style={[s.badgeText, { color: badge.fg }]}>{row.status.label}</Text>
      </View>
      <Text style={s.muted}>ADM {row.adm_no}</Text>

      <Text style={s.sectionTitle}>Work</Text>
      {sub?.submitted_at ? (
        <Text style={s.muted}>
          Handed in {parseTs(sub.submitted_at).toLocaleString()}{row.status.late ? ' · after the deadline' : ''}
        </Text>
      ) : null}
      {sub?.answer_text ? (
        <View style={s.answer}><Text style={s.answerText} selectable>{sub.answer_text}</Text></View>
      ) : null}
      {sub?.attachment_url ? (
        <TouchableOpacity style={s.fileRow} onPress={openFile} accessibilityRole="button">
          <MaterialIcons name={fileIcon({ file_type: sub.file_type, file_name: sub.file_name })} size={24} color={c.primary} />
          <View style={{ flex: 1 }}>
            <Text style={s.fileName} numberOfLines={1}>{sub.file_name || 'File'}</Text>
            {formatSize(sub.file_size) ? <Text style={s.muted}>{formatSize(sub.file_size)}</Text> : null}
          </View>
          {opening ? <ActivityIndicator color={c.primary} /> : <MaterialIcons name="open-in-new" size={20} color={c.muted} />}
        </TouchableOpacity>
      ) : null}
      {!handedIn ? (
        <Text style={s.muted}>
          {sub?.status === 'In progress'
            ? 'Returned for changes — waiting for the student to hand in again.'
            : assignment.submission_type === 'in class'
              ? 'Handed in on paper? Record the grade below.'
              : 'Nothing handed in yet. You can still record a grade (e.g. for work handed in on paper).'}
        </Text>
      ) : null}

      <Text style={s.sectionTitle}>Grade</Text>
      <TextInput
        value={grade}
        onChangeText={(t) => { setGrade(t); setFormError(''); }}
        placeholder={assignment.points != null ? `Score out of ${assignment.points}, or a letter` : 'e.g. A, B+, 18'}
        placeholderTextColor={c.muted}
        maxLength={20}
        style={s.input}
        accessibilityLabel="Grade"
      />
      <Text style={[s.sectionTitle, { marginTop: 12 }]}>Feedback</Text>
      <TextInput
        value={feedback}
        onChangeText={(t) => { setFeedback(t); setFormError(''); }}
        placeholder="What went well, what to improve…"
        placeholderTextColor={c.muted}
        multiline
        maxLength={5000}
        textAlignVertical="top"
        style={[s.input, { minHeight: 110 }]}
        accessibilityLabel="Feedback"
      />
      {formError ? <Text style={s.error}>{formError}</Text> : null}

      <View style={s.actions}>
        {handedIn ? (
          <TouchableOpacity style={s.secondary} onPress={giveBack} disabled={!!busy} accessibilityRole="button">
            {busy === 'return' ? <ActivityIndicator color={c.primary} /> : <Text style={s.secondaryText}>Return for changes</Text>}
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity style={s.primary} onPress={save} disabled={!!busy} accessibilityRole="button">
          {busy === 'grade' ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Save grade</Text>}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const makeStyles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.card },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 60, borderBottomWidth: 1, borderBottomColor: c.border, gap: 4 },
  headerTitle: { fontSize: 17, fontWeight: '700', color: c.text },
  headerSub: { fontSize: 13, color: c.muted },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  summary: { paddingHorizontal: 16, paddingTop: 12 },
  summaryText: { color: c.text, fontSize: 14, fontWeight: '600' },
  filters: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, borderWidth: 1, borderColor: c.border, justifyContent: 'center' },
  chipOn: { backgroundColor: c.primary, borderColor: c.primary },
  chipText: { color: c.text, fontWeight: '600', fontSize: 13 },
  chipTextOn: { color: '#fff' },
  list: { paddingHorizontal: 16, paddingBottom: 32, maxWidth: 760, width: '100%', alignSelf: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  rowName: { color: c.text, fontWeight: '700', fontSize: 15 },
  badge: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '800' },
  muted: { color: c.muted, fontSize: 13 },
  body: { padding: 16, paddingBottom: 40, gap: 8, maxWidth: 760, width: '100%', alignSelf: 'center' },
  sectionTitle: { color: c.text, fontSize: 16, fontWeight: '700', marginTop: 8 },
  answer: { backgroundColor: c.cardAlt, borderRadius: 10, padding: 12 },
  answerText: { color: c.text, fontSize: 15, lineHeight: 22 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border },
  fileName: { color: c.text, fontWeight: '600' },
  input: { minHeight: 48, borderWidth: 1, borderColor: c.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: c.text, backgroundColor: c.cardAlt },
  error: { color: c.danger, fontSize: 13 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primary: { flex: 1, minHeight: 50, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  secondary: { flex: 1, minHeight: 50, borderRadius: 10, borderWidth: 1, borderColor: c.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  secondaryText: { color: c.primary, fontWeight: '700', fontSize: 15 },
});
