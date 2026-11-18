// Student assignments.
//
// * Only the student's own school and class (assignments.school_id + class);
//   teachers' drafts are hidden.
// * Each student sees THEIR status, from their own row in `submissions`
//   (not the assignment's status, which belongs to the teacher).
// * Students hand work in from here: a written answer and/or a file, per the
//   assignment's submission type, through submit_assignment() (migration …0009).
//   Work can be changed until the teacher grades it.
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  FlatList,
  ScrollView,
  Pressable,
  ActivityIndicator,
  RefreshControl,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { LinearGradient } from 'expo-linear-gradient';
import * as DocumentPicker from 'expo-document-picker';
import { useFocusEffect } from '@react-navigation/native';
import supabase from '../../supabase';
import Screen from '../../../components/layout/Screen';
import { useTheme } from '../../ThemeContext';
import { notify } from '../../../utils/classroom';
import {
  normalizeAssignment,
  openAssignmentFile,
  uploadAssignmentFile,
  fileIcon,
  formatSize,
  formatDeadline,
  SUBMISSION_TYPES,
  MAX_FILE_MB,
} from '../../../utils/assignments';

type TabKey = 'todo' | 'overdue' | 'done';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'todo', label: 'To do' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'done', label: 'Done' },
];

const pad2 = (n: number) => String(n).padStart(2, '0');
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

/** Student-facing due label and tone. */
function dueLabel(deadline: Date | null, now = new Date()) {
  if (!deadline) return { text: 'No deadline', tone: 'muted' as const };
  const days = Math.round((startOfDay(deadline).getTime() - startOfDay(now).getTime()) / 86400000);
  if (deadline < now) {
    const late = Math.max(0, -days);
    return { text: late === 0 ? 'Due earlier today' : `Overdue by ${late} day${late === 1 ? '' : 's'}`, tone: 'danger' as const };
  }
  if (days === 0) return { text: `Due today ${pad2(deadline.getHours())}:${pad2(deadline.getMinutes())}`, tone: 'warn' as const };
  if (days === 1) return { text: 'Due tomorrow', tone: 'warn' as const };
  if (days <= 7) return { text: `Due in ${days} days`, tone: 'info' as const };
  return { text: `Due ${deadline.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, tone: 'muted' as const };
}

const submissionTypeLabel = (key?: string | null) =>
  SUBMISSION_TYPES.find((t: any) => t.key === key)?.label ?? null;

const isSubmitted = (sub: any) => sub && (sub.status === 'Submitted' || sub.status === 'Graded');

// submissions.submitted_at is "timestamp without time zone" holding UTC; read it as UTC.
const parseTs = (v: any): Date | null =>
  v ? new Date(/(Z|[+-]\d\d:?\d\d)$/.test(String(v)) ? v : `${v}Z`) : null;

// ---------------------------------------------------------------------------

const AssignmentScreen = () => {
  const { isDarkMode } = useTheme();
  const c = useMemo(() => palette(isDarkMode), [isDarkMode]);
  const styles = useMemo(() => getStyles(c), [c]);

  const [student, setStudent] = useState<any>(null);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [submissions, setSubmissions] = useState<Record<string, any>>({});
  const [submissionsReady, setSubmissionsReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('todo');
  const [openId, setOpenId] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      const admNo = user?.user_metadata?.adm_no;
      if (!admNo) throw new Error('Your account has no admission number. Please contact the school office.');

      const { data: st, error: stError } = await supabase
        .from('students').select('adm_no, name, class, school_id').eq('adm_no', admNo).single();
      if (stError) throw stError;
      if (!st.school_id || !st.class) {
        throw new Error('Your class or school is not set. Please contact the school office.');
      }

      const { data: rows, error: aError } = await supabase
        .from('assignments')
        .select('id, name, description, content, deadline, status, points, category, submission_type, subjects, class, attachments, created_at, updated_at')
        .eq('school_id', st.school_id)
        .eq('class', st.class)
        .neq('status', 'Draft')
        .order('deadline', { ascending: true });
      if (aError) throw aError;

      const ids = (rows || []).map((r: any) => r.id);
      let fileRows: any[] = [];
      let subRows: any[] = [];
      let subsOk = true;
      if (ids.length) {
        const [filesRes, subsRes] = await Promise.all([
          supabase.from('assignment_files')
            .select('id, assignment_id, file_url, public_url, file_name, file_type, file_size, teacher_comments')
            .in('assignment_id', ids),
          supabase.from('submissions').select('*').eq('student_adm_no', admNo).in('assignment_id', ids),
        ]);
        if (filesRes.error) throw filesRes.error;
        fileRows = filesRes.data || [];
        if (subsRes.error) {
          console.warn('Submissions unavailable:', subsRes.error.message);
          subsOk = false;
        } else subRows = subsRes.data || [];
      }

      if (requestId !== requestRef.current) return;
      const filesBy: Record<string, any[]> = {};
      fileRows.forEach(f => { (filesBy[f.assignment_id] ||= []).push(f); });
      setStudent(st);
      setAssignments((rows || []).map((r: any) => normalizeAssignment(r, filesBy[r.id] || [])));
      setSubmissions(Object.fromEntries(subRows.map(s => [s.assignment_id, s])));
      setSubmissionsReady(subsOk);
      setError(null);
    } catch (e: any) {
      if (requestId !== requestRef.current) return;
      console.error('Error loading assignments:', e?.message || e);
      setError(/admission number|class or school/i.test(e?.message || '') ? e.message : "We couldn't load your assignments.");
    }
  }, []);

  // Reload whenever the tab comes into view (new work may have been posted).
  useFocusEffect(useCallback(() => {
    load().finally(() => setLoading(false));
  }, [load]));

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  // --- Tabs ------------------------------------------------------------------

  const now = new Date();
  const grouped = useMemo(() => {
    const g: Record<TabKey, any[]> = { todo: [], overdue: [], done: [] };
    assignments.forEach(a => {
      const sub = submissions[a.id];
      if (isSubmitted(sub)) g.done.push(a);
      else if (a.deadline && a.deadline < now) g.overdue.push(a);
      else g.todo.push(a);
    });
    const t = (d: Date | null) => (d ? d.getTime() : Infinity);
    g.todo.sort((x, y) => t(x.deadline) - t(y.deadline));                  // soonest first
    g.overdue.sort((x, y) => t(y.deadline) - t(x.deadline));               // most recent first
    g.done.sort((x, y) =>
      (parseTs(submissions[y.id]?.submitted_at)?.getTime() ?? 0) - (parseTs(submissions[x.id]?.submitted_at)?.getTime() ?? 0));
    return g;
  }, [assignments, submissions]); // eslint-disable-line react-hooks/exhaustive-deps

  const openAssignment = assignments.find(a => a.id === openId) || null;

  // --- States --------------------------------------------------------------------

  const wrap = (children: React.ReactNode) => (
    <Screen maxWidth={900} background={c.gradient[0]} topColor={c.gradient[0]} keyboard>
      <LinearGradient colors={c.gradient} style={styles.fill}>{children}</LinearGradient>
    </Screen>
  );

  const header = <Text style={styles.headerTitle} accessibilityRole="header">Assignments</Text>;

  if (loading) {
    return wrap(<>{header}<View style={styles.center}><ActivityIndicator size="large" color="#FFFFFF" /></View></>);
  }

  if (error) {
    return wrap(
      <>
        {header}
        <View style={styles.center}>
          <Icon name="error-outline" size={48} color="#FFFFFF" />
          <Text style={styles.centerText}>{error}</Text>
          <Pressable
            onPress={() => { setLoading(true); load().finally(() => setLoading(false)); }}
            accessibilityRole="button"
            style={styles.primaryButton}
          >
            <Text style={styles.primaryButtonText}>Try again</Text>
          </Pressable>
        </View>
      </>,
    );
  }

  const list = grouped[tab];
  const toneColor = { danger: c.danger, warn: c.warn, info: c.accent, muted: c.muted };

  const renderCard = ({ item: a }: { item: any }) => {
    const sub = submissions[a.id];
    const due = dueLabel(a.deadline, now);
    const late = !!(sub?.submitted_at && a.deadline && (parseTs(sub.submitted_at) as Date) > a.deadline);
    return (
      <Pressable
        onPress={() => setOpenId(a.id)}
        accessibilityRole="button"
        accessibilityLabel={`${a.name}. ${isSubmitted(sub) ? 'Submitted' : due.text}`}
        style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
      >
        <View style={styles.cardTop}>
          <Text style={styles.cardTitle} numberOfLines={2}>{a.name}</Text>
          {a.points != null ? <Text style={styles.points}>{a.points} pts</Text> : null}
        </View>
        {a.subjects?.length ? <Text style={styles.subjects} numberOfLines={1}>{a.subjects.join(' · ')}</Text> : null}
        {a.description ? <Text style={styles.cardBody} numberOfLines={2}>{a.description}</Text> : null}
        <View style={styles.cardFooter}>
          {sub?.status === 'Graded' ? (
            <View style={[styles.badge, { backgroundColor: c.goodBg }]}>
              <Icon name="grade" size={14} color={c.good} />
              <Text style={[styles.badgeText, { color: c.good }]}>Graded{sub.grade ? `: ${sub.grade}` : ''}</Text>
            </View>
          ) : sub?.status === 'In progress' ? (
            <View style={[styles.badge, { backgroundColor: c.warnBg }]}>
              <Icon name="replay" size={14} color={c.warn} />
              <Text style={[styles.badgeText, { color: c.warn }]}>Returned — hand in again</Text>
            </View>
          ) : isSubmitted(sub) ? (
            <View style={[styles.badge, { backgroundColor: c.goodBg }]}>
              <Icon name="check-circle" size={14} color={c.good} />
              <Text style={[styles.badgeText, { color: c.good }]}>Submitted{late ? ' late' : ''}</Text>
            </View>
          ) : (
            <View style={styles.dueRow}>
              <Icon name="event" size={14} color={toneColor[due.tone]} />
              <Text style={[styles.dueText, { color: toneColor[due.tone] }]}>{due.text}</Text>
            </View>
          )}
          {a.files?.length ? (
            <View style={styles.dueRow}>
              <Icon name="attach-file" size={14} color={c.muted} />
              <Text style={styles.meta}>{a.files.length}</Text>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  return wrap(
    <>
      {header}
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map(t => {
          const selected = tab === t.key;
          const count = grouped[t.key].length;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              style={[styles.tab, selected && styles.tabSelected]}
            >
              <Text style={[styles.tabText, selected && styles.tabTextSelected]}>
                {t.label}{count ? ` (${count})` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <FlatList
        data={list}
        keyExtractor={(a) => a.id}
        renderItem={renderCard}
        contentContainerStyle={styles.listContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FFFFFF" />}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Icon name={tab === 'overdue' ? 'celebration' : 'assignment'} size={40} color="#FFFFFF" />
            <Text style={styles.centerText}>
              {tab === 'todo' ? 'Nothing due right now.' : tab === 'overdue' ? 'Nothing overdue. Well done!' : 'Nothing handed in yet.'}
            </Text>
          </View>
        }
      />
      {openAssignment ? (
        <AssignmentSheet
          assignment={openAssignment}
          submission={submissions[openAssignment.id]}
          submissionsReady={submissionsReady}
          admNo={student?.adm_no}
          onClose={() => setOpenId(null)}
          onSubmitted={load}
          c={c}
          styles={styles}
        />
      ) : null}
    </>,
  );
};

// ---------------------------------------------------------------------------
// Detail + submission sheet
// ---------------------------------------------------------------------------

function AssignmentSheet({ assignment: a, submission: sub, submissionsReady, admNo, onClose, onSubmitted, c, styles }: any) {
  const [editing, setEditing] = useState(!isSubmitted(sub));
  const [text, setText] = useState(sub?.answer_text || '');
  const [asset, setAsset] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [openingFile, setOpeningFile] = useState<string | null>(null);

  const type = a.submission_type || null;
  const inClass = type === 'in class';
  const wantsText = type === 'text' || !type;
  const wantsFile = type === 'file' || !type;
  const graded = sub?.status === 'Graded';
  const late = !!(sub?.submitted_at && a.deadline && (parseTs(sub.submitted_at) as Date) > a.deadline);

  const openFile = async (file: any) => {
    setOpeningFile(file.file_url);
    try {
      await openAssignmentFile(file);
    } catch (e: any) {
      notify("Couldn't open file", e?.message || file.file_name);
    } finally {
      setOpeningFile(null);
    }
  };

  const pickFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
    if (result.canceled || !result.assets?.length) return;
    const picked = result.assets[0];
    if (picked.size && picked.size > MAX_FILE_MB * 1024 * 1024) {
      setFormError(`${picked.name} is larger than ${MAX_FILE_MB} MB.`);
      return;
    }
    setAsset(picked);
    setFormError('');
  };

  const submit = async () => {
    const answer = text.trim();
    const keepFile = !asset && sub?.attachment_url;
    if (type === 'text' && !answer) return setFormError('Write your answer before submitting.');
    if (type === 'file' && !asset && !keepFile) return setFormError('Attach a file before submitting.');
    if (!answer && !asset && !keepFile) return setFormError('Write an answer or attach a file.');

    setBusy(true);
    setFormError('');
    try {
      let file: any = keepFile
        ? { file_url: sub.attachment_url, file_name: sub.file_name, file_type: sub.file_type, file_size: sub.file_size }
        : null;
      if (asset) file = await uploadAssignmentFile(asset, null, `submissions/${admNo}/${a.id}`);
      const { data, error } = await supabase.rpc('submit_assignment', {
        p_assignment_id: a.id,
        p_text: answer || null,
        p_file_url: file?.file_url ?? null,
        p_file_name: file?.file_name ?? null,
        p_file_type: file?.file_type ?? null,
        p_file_size: file?.file_size ?? null,
      });
      if (error) throw error;
      await onSubmitted();
      setEditing(false);
      setAsset(null);
      notify(data?.late ? 'Submitted late' : 'Submitted', `"${a.name}" has been handed in.`);
    } catch (e: any) {
      setFormError(e?.code === 'PGRST202'
        ? 'Handing in through the app is still being set up by the school.'
        : e?.message || "Couldn't submit. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const detail = (label: string, value: any) =>
    value === null || value === undefined || value === '' ? null : (
      <View style={styles.detailRow} key={label}>
        <Text style={styles.detailLabel}>{label}</Text>
        <Text style={styles.detailValue}>{String(value)}</Text>
      </View>
    );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <KeyboardAvoidingView style={styles.sheetBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{a.name}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} style={styles.iconButton}>
              <Icon name="close" size={24} color={c.muted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
            <View style={styles.dueRow}>
              <Icon name="event" size={16} color={c.muted} />
              <Text style={styles.meta}>Due {formatDeadline(a.deadline)}</Text>
            </View>

            {detail('Points', a.points)}
            {detail('Subjects', a.subjects?.length ? a.subjects.join(', ') : null)}
            {detail('How to hand in', submissionTypeLabel(type))}
            {a.description ? <Text style={styles.body}>{a.description}</Text> : null}
            {a.content ? (
              <View style={styles.instructions}>
                <Text style={styles.detailLabel}>Instructions</Text>
                <Text style={styles.body} selectable>{a.content}</Text>
              </View>
            ) : null}

            {a.files?.length ? (
              <View style={{ gap: 8 }}>
                <Text style={styles.detailLabel}>Files from your teacher</Text>
                {a.files.map((f: any) => (
                  <Pressable
                    key={f.file_url}
                    onPress={() => openFile(f)}
                    disabled={openingFile === f.file_url}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${f.file_name}`}
                    style={({ pressed }) => [styles.fileRow, pressed && { opacity: 0.7 }]}
                  >
                    <Icon name={fileIcon(f)} size={22} color={c.accent} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.fileName} numberOfLines={1}>{f.file_name}</Text>
                      {formatSize(f.file_size) ? <Text style={styles.meta}>{formatSize(f.file_size)}</Text> : null}
                      {f.teacher_comments ? <Text style={styles.meta}>Note: {f.teacher_comments}</Text> : null}
                    </View>
                    {openingFile === f.file_url
                      ? <ActivityIndicator size="small" color={c.accent} />
                      : <Icon name="open-in-new" size={20} color={c.accent} />}
                  </Pressable>
                ))}
              </View>
            ) : null}

            {/* ---- My work ---- */}
            <View style={styles.workBox}>
              <Text style={styles.workTitle}>My work</Text>

              {graded ? (
                <View style={{ gap: 6 }}>
                  <Text style={[styles.body, { color: c.good, fontWeight: '800' }]}>Grade: {sub.grade || '—'}</Text>
                  {sub.feedback ? <Text style={styles.body}>Feedback: {sub.feedback}</Text> : null}
                </View>
              ) : null}

              {sub?.status === 'In progress' && sub.feedback ? (
                <View style={[styles.instructions, { backgroundColor: c.warnBg }]}>
                  <Text style={[styles.detailLabel, { color: c.warn }]}>Returned by your teacher</Text>
                  <Text style={styles.body}>{sub.feedback}</Text>
                </View>
              ) : null}

              {isSubmitted(sub) && !editing ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.meta}>
                    Handed in {parseTs(sub.submitted_at)?.toLocaleString()}{late ? ' · late' : ''}
                  </Text>
                  {sub.answer_text ? <Text style={styles.body} selectable>{sub.answer_text}</Text> : null}
                  {sub.attachment_url ? (
                    <Pressable
                      onPress={() => openFile({ file_url: sub.attachment_url, file_name: sub.file_name })}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.fileRow, pressed && { opacity: 0.7 }]}
                    >
                      <Icon name={fileIcon({ file_type: sub.file_type, file_name: sub.file_name })} size={22} color={c.accent} />
                      <Text style={[styles.fileName, { flex: 1 }]} numberOfLines={1}>{sub.file_name || 'My file'}</Text>
                      <Icon name="open-in-new" size={20} color={c.accent} />
                    </Pressable>
                  ) : null}
                  {!graded && !inClass ? (
                    <Pressable
                      onPress={() => { setText(sub.answer_text || ''); setAsset(null); setEditing(true); }}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.7 }]}
                    >
                      <Text style={styles.secondaryButtonText}>Change my work</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {inClass && !isSubmitted(sub) ? (
                <Text style={styles.body}>Hand this in on paper in class. Your teacher will record it.</Text>
              ) : null}

              {!inClass && editing && !graded ? (
                !submissionsReady ? (
                  <Text style={styles.meta}>Handing in through the app is still being set up by the school.</Text>
                ) : (
                  <View style={{ gap: 10 }}>
                    {wantsText ? (
                      <TextInput
                        value={text}
                        onChangeText={(t) => { setText(t); setFormError(''); }}
                        placeholder={type === 'text' ? 'Write your answer…' : 'Write your answer (optional)…'}
                        placeholderTextColor={c.muted}
                        multiline
                        maxLength={20000}
                        textAlignVertical="top"
                        style={styles.answerInput}
                        accessibilityLabel="Your answer"
                      />
                    ) : null}
                    {wantsFile ? (
                      <Pressable
                        onPress={pickFile}
                        disabled={busy}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.fileRow, styles.pickRow, pressed && { opacity: 0.7 }]}
                      >
                        <Icon name={asset ? fileIcon({ file_name: asset.name, file_type: asset.mimeType }) : 'upload-file'} size={22} color={c.accent} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.fileName} numberOfLines={1}>
                            {asset ? asset.name : sub?.attachment_url ? `Keep: ${sub.file_name || 'current file'}` : 'Attach a file'}
                          </Text>
                          <Text style={styles.meta}>
                            {asset ? formatSize(asset.size) : `PDF, Word, images… up to ${MAX_FILE_MB} MB`}
                          </Text>
                        </View>
                        <Text style={styles.link}>{asset || sub?.attachment_url ? 'Change' : 'Choose'}</Text>
                      </Pressable>
                    ) : null}
                    {formError ? <Text style={styles.error}>{formError}</Text> : null}
                    <View style={styles.buttonRow}>
                      {isSubmitted(sub) ? (
                        <Pressable
                          onPress={() => { setEditing(false); setAsset(null); setFormError(''); }}
                          disabled={busy}
                          accessibilityRole="button"
                          style={({ pressed }) => [styles.secondaryButton, { flex: 1 }, pressed && { opacity: 0.7 }]}
                        >
                          <Text style={styles.secondaryButtonText}>Cancel</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        onPress={submit}
                        disabled={busy}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.primaryButton, { flex: 1 }, (pressed || busy) && { opacity: 0.7 }]}
                      >
                        {busy ? <ActivityIndicator color="#FFFFFF" /> : (
                          <Text style={styles.primaryButtonText}>{isSubmitted(sub) ? 'Hand in again' : 'Hand in'}</Text>
                        )}
                      </Pressable>
                    </View>
                    {a.deadline && a.deadline < new Date() ? (
                      <Text style={[styles.meta, { color: c.warn }]}>The deadline has passed — this will be marked late.</Text>
                    ) : null}
                  </View>
                )
              ) : null}
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const palette = (dark: boolean) => ({
  // Same background gradient as the other student screens.
  gradient: (dark ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8']) as [string, string],
  card: dark ? '#23262F' : '#FFFFFF',
  inset: dark ? '#1C1F26' : '#F3F6F7',
  border: dark ? '#3A3F4B' : '#DDE3E7',
  text: dark ? '#F5F6FA' : '#1F2933',
  muted: dark ? '#A0A4AE' : '#5F6B76',
  accent: dark ? '#0984e3' : '#037f8c',
  good: dark ? '#4ADE80' : '#2E7D32',
  goodBg: dark ? '#14321F' : '#DCFCE7',
  warn: dark ? '#FBBF24' : '#B45309',
  warnBg: dark ? '#3A3315' : '#FEF3C7',
  danger: dark ? '#FF6B6B' : '#C62828',
});

const getStyles = (c: ReturnType<typeof palette>) => StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 },
  centerText: { color: '#FFFFFF', fontSize: 16, textAlign: 'center' },
  headerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    paddingTop: 12,
    paddingBottom: 8,
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 4,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.25)',
    alignSelf: 'stretch',
    maxWidth: 720,
    width: '100%',
    alignItems: 'stretch',
  },
  tab: { flex: 1, minHeight: 40, borderRadius: 10, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 4 },
  tabSelected: { backgroundColor: c.card },
  tabText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  tabTextSelected: { color: c.accent },
  listContent: { padding: 16, paddingTop: 8, paddingBottom: 40, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center', flexGrow: 1 },
  empty: { alignItems: 'center', gap: 10, paddingTop: 60 },

  card: {
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 16,
    gap: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  cardTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: c.text },
  points: { fontSize: 12, fontWeight: '800', color: c.accent, backgroundColor: c.inset, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  subjects: { fontSize: 13, fontWeight: '600', color: c.accent },
  cardBody: { fontSize: 14, color: c.muted, lineHeight: 20 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, gap: 8, flexWrap: 'wrap' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 },
  badgeText: { fontSize: 12, fontWeight: '800' },
  dueRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  dueText: { fontSize: 13, fontWeight: '700' },
  meta: { fontSize: 13, color: c.muted },

  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    backgroundColor: c.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 28,
    maxHeight: '92%',
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 4 },
  sheetTitle: { flex: 1, fontSize: 20, fontWeight: '800', color: c.text },
  iconButton: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', marginTop: -8, marginRight: -8 },
  detailRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  detailLabel: { fontSize: 13, fontWeight: '800', color: c.muted },
  detailValue: { flex: 1, minWidth: 120, fontSize: 14, color: c.text },
  body: { fontSize: 15, color: c.text, lineHeight: 22 },
  instructions: { backgroundColor: c.inset, borderRadius: 12, padding: 12, gap: 4 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pickRow: { borderStyle: 'dashed', borderColor: c.accent },
  fileName: { fontSize: 15, fontWeight: '600', color: c.text },
  link: { fontSize: 14, fontWeight: '700', color: c.accent },
  workBox: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 12, gap: 10 },
  workTitle: { fontSize: 17, fontWeight: '800', color: c.text },
  answerInput: {
    minHeight: 140,
    maxHeight: 320,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    color: c.text,
    backgroundColor: c.inset,
  },
  error: { fontSize: 13, color: c.danger },
  buttonRow: { flexDirection: 'row', gap: 10 },
  primaryButton: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: c.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryButton: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: { color: c.accent, fontSize: 16, fontWeight: '700' },
});

export default AssignmentScreen;
