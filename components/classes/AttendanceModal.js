// Mark Attendance form for one class.
//  - Everyone starts Present; tapping a student's chip cycles the status.
//  - Students already marked for the date/session are shown as such and can be
//    corrected with "Edit marked".
//  - The term is worked out from the date; the session defaults by time of day.
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TouchableOpacity, ScrollView, TextInput, ActivityIndicator, Platform, StyleSheet,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import supabase from '../../app/supabase';
import { saveAttendance, pendingRows, isNetworkError } from '../../utils/attendanceOutbox';
import {
  toLocalDateStr, parseLocalDate, formatShortDay, formatDay, formatTime, startOfToday,
  termForDate, defaultSession, STATUS_ORDER, STATUS_META, ATTENDED_STATUSES, nextStatus,
  REASON_PRESETS, matchesSearch, byName, initials, avatarColor, classLabel, csvCell,
  notify, confirmAsync, palette,
} from '../../utils/classroom';
import ModalScreen from '../layout/ModalScreen';
import { MAX_SCALE } from '../../constants/typography';

const SESSIONS = ['Morning', 'Afternoon'];

export default function AttendanceModal({
  visible, onClose, onSaved, students, className, schoolTerms, fallbackTerm, isDarkMode,
}) {
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);

  const [date, setDate] = useState(new Date());
  const [session, setSession] = useState(defaultSession());
  const [showSettings, setShowSettings] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [records, setRecords] = useState({}); // adm_no -> status
  const [reasons, setReasons] = useState({}); // adm_no -> text
  const [existing, setExisting] = useState({}); // adm_no -> saved row
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [editMarked, setEditMarked] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const sortedStudents = useMemo(() => [...students].sort(byName), [students]);
  const visibleStudents = sortedStudents.filter(st => matchesSearch(st, search));
  const term = termForDate(date, schoolTerms);
  const outsideTerm = schoolTerms.length > 0 && !term;
  const markedCount = Object.keys(existing).length;
  const allMarked = students.length > 0 && markedCount === students.length;
  const queuedCount = Object.values(existing).filter(r => r.pending).length;

  // Fresh form every time it opens.
  useEffect(() => {
    if (!visible) return;
    setDate(new Date());
    setSession(defaultSession());
    setRecords({});
    setReasons({});
    setEditMarked(false);
    setDirty(false);
    setSearch('');
    setShowSettings(false);
  }, [visible]);

  // Load what is already saved for this date + session.
  useEffect(() => {
    if (!visible || students.length === 0) return;
    let cancelled = false;
    const load = async () => {
      setLoadingExisting(true);
      const { data, error } = await supabase
        .from('attendance')
        .select('adm_no, status, reason, modified_at, teacher_tsc_number')
        .in('adm_no', students.map(st => st.adm_no))
        .eq('date', toLocalDateStr(date))
        .eq('session', session);
      // Attendance saved offline and not uploaded yet counts as marked too.
      const queued = await pendingRows(students.map(st => st.adm_no), toLocalDateStr(date), session).catch(() => []);
      if (cancelled) return;
      setLoadingExisting(false);
      if (error && !(isNetworkError(error) && queued.length)) {
        console.error('Error loading saved attendance:', error);
        setExisting({});
        return;
      }
      const map = {};
      (data || []).forEach(row => { map[row.adm_no] = row; });
      queued.forEach(row => { map[row.adm_no] = { ...map[row.adm_no], ...row }; });
      setExisting(map);
      setEditMarked(false);
      // Marked students show their saved values; others keep what was chosen.
      setRecords(prev => {
        const next = { ...prev };
        Object.values(map).forEach(row => { next[row.adm_no] = row.status; });
        return next;
      });
      setReasons(prev => {
        const next = { ...prev };
        Object.values(map).forEach(row => { next[row.adm_no] = row.reason || ''; });
        return next;
      });
    };
    load();
    return () => { cancelled = true; };
  }, [visible, date, session, students]);

  const statusOf = (admNo) => records[admNo] || 'present';
  const isLocked = (admNo) => !!existing[admNo] && !editMarked;

  const counts = useMemo(() => {
    const out = { present: 0, absent: 0, late: 0, excused: 0 };
    students.forEach(st => { out[statusOf(st.adm_no)]++; });
    return out;
  }, [students, records]);

  const lastSavedAt = useMemo(() => {
    const times = Object.values(existing).map(r => r.modified_at).filter(Boolean).sort();
    return times.length ? formatTime(times[times.length - 1]) : '';
  }, [existing]);

  const cycle = (admNo) => {
    if (isLocked(admNo)) return;
    setRecords(prev => ({ ...prev, [admNo]: nextStatus(prev[admNo] || 'present') }));
    setDirty(true);
  };
  const setReason = (admNo, text) => {
    setReasons(prev => ({ ...prev, [admNo]: text }));
    setDirty(true);
  };
  const markAllPresent = () => {
    setRecords(prev => {
      const next = { ...prev };
      students.forEach(st => { if (!isLocked(st.adm_no)) next[st.adm_no] = 'present'; });
      return next;
    });
    setDirty(true);
  };

  const requestClose = async () => {
    if (saving) return;
    if (dirty && !(await confirmAsync('Discard changes?', 'The attendance you marked has not been saved.', 'Discard', true))) return;
    onClose();
  };

  const buildRow = (student, user) => {
    const status = statusOf(student.adm_no);
    const reason = (reasons[student.adm_no] || '').trim();
    return {
      adm_no: student.adm_no,
      date: toLocalDateStr(date),
      status,
      reason: status !== 'present' && reason ? reason : null,
      month: date.toLocaleString('default', { month: 'long' }),
      year: date.getFullYear(),
      term: term ? term.term_name : fallbackTerm,
      school_calendar_id: term ? term.id : null,
      teacher_tsc_number: user.user_metadata?.tsc_number,
      attendance: ATTENDED_STATUSES.includes(status) ? 1 : 0,
      total_days: 1,
      session,
      notes: '',
      modified_at: new Date().toISOString(),
    };
  };

  const submit = async () => {
    if (toLocalDateStr(date) > toLocalDateStr(new Date())) {
      return notify('Invalid date', 'Attendance cannot be marked for future dates.');
    }
    if (outsideTerm) {
      return notify('Outside term', `${formatDay(toLocalDateStr(date))} is not inside any school term.`);
    }

    const newStudents = students.filter(st => !existing[st.adm_no]);
    const changedStudents = editMarked
      ? students.filter(st => {
          const row = existing[st.adm_no];
          if (!row) return false;
          const reason = statusOf(st.adm_no) !== 'present' ? (reasons[st.adm_no] || '').trim() : '';
          return row.status !== statusOf(st.adm_no) || (row.reason || '') !== reason;
        })
      : [];
    if (newStudents.length === 0 && changedStudents.length === 0) {
      return notify('Nothing to save', editMarked ? 'No changes were made.' : 'Everyone is already marked for this session.');
    }

    const affected = [...newStudents, ...changedStudents];
    const absent = affected.filter(st => statusOf(st.adm_no) === 'absent').map(st => st.name);
    const summary = [
      `${formatShortDay(date)} · ${session} · ${classLabel(className)}`,
      newStudents.length ? `New: ${newStudents.length} student(s)` : null,
      changedStudents.length ? `Corrected: ${changedStudents.length} student(s)` : null,
      absent.length ? `Absent (${absent.length}): ${absent.join(', ')}` : 'No absences.',
    ].filter(Boolean).join('\n');
    if (!(await confirmAsync('Save attendance?', summary, 'Save'))) return;

    setSaving(true);
    try {
      const { data: { user } } = await supabase.auth.getUser(); // works offline
      if (!user) throw new Error('You are signed out. Please sign in again.');

      const updates = changedStudents.map(st => {
        const row = buildRow(st, user);
        const prev = existing[st.adm_no];
        return {
          adm_no: st.adm_no,
          date: row.date,
          session,
          patch: { status: row.status, reason: row.reason, attendance: row.attendance, teacher_tsc_number: row.teacher_tsc_number, modified_at: row.modified_at },
          // The server record this correction was made against. If it is queued
          // offline and that record changes meanwhile, the upload keeps the newer one.
          // (Corrections of rows still waiting on this phone have none: they follow in order.)
          ...(prev && !prev.pending ? { expect: prev.modified_at ?? null } : {}),
        };
      });
      const { queued } = await saveAttendance({
        inserts: newStudents.map(st => buildRow(st, user)),
        updates,
        label: `${classLabel(className)} ${formatShortDay(date)} ${session}`,
      });

      setDirty(false);
      if (queued) {
        notify(
          'Saved on this phone',
          `No connection right now. Attendance for ${affected.length} student(s) will upload automatically as soon as you're back online.`,
        );
      } else {
        notify('Saved', `Attendance saved for ${affected.length} student(s).`);
      }
      onSaved?.();
      onClose();
    } catch (error) {
      console.error('Error saving attendance:', error);
      notify('Error', error.code === '23505'
        ? 'Attendance for this session was just marked from another device. Reopen the form to see who is left.'
        : error.message || 'Failed to save attendance');
    } finally {
      setSaving(false);
    }
  };

  const download = async () => {
    try {
      const dateStr = toLocalDateStr(date);
      const header = ['Admission No', 'Name', 'Status', 'Reason', 'Date', 'Class', 'Session'];
      const rows = sortedStudents.map(st => {
        const status = statusOf(st.adm_no);
        const reason = status !== 'present' ? (reasons[st.adm_no] || '').trim() : '';
        return [st.adm_no, st.name, status, reason, dateStr, className, session];
      });
      const csv = [header, ...rows].map(r => r.map(csvCell).join(',')).join('\n') + '\n';
      const fileName = `attendance_${String(className).replace(/[^\w-]+/g, '_')}_${dateStr}_${session}.csv`;

      if (Platform.OS === 'web') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        return;
      }
      const fileUri = FileSystem.documentDirectory + fileName;
      await FileSystem.writeAsStringAsync(fileUri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      await Sharing.shareAsync(fileUri, {
        mimeType: 'text/csv',
        dialogTitle: `Attendance - ${className} - ${formatShortDay(date)}`,
        UTI: 'public.comma-separated-values-text',
      });
    } catch (error) {
      console.error('Error downloading attendance sheet:', error);
      notify('Error', 'Failed to download attendance sheet');
    }
  };

  const onPickDate = (event, picked) => {
    setShowDatePicker(false);
    if (event?.type === 'dismissed' || !picked) return;
    setDate(picked);
  };

  const pendingCount = students.filter(st => !existing[st.adm_no]).length;
  const submitLabel = editMarked
    ? 'Save changes'
    : pendingCount === students.length
      ? `Save attendance (${students.length})`
      : `Save remaining (${pendingCount})`;
  const submitDisabled = saving || loadingExisting || outsideTerm || (allMarked && !editMarked);

  return (
    <ModalScreen visible={visible} animationType="slide" onRequestClose={requestClose} background={c.card}>
      <View style={s.container}>
        {/* Header */}
        <View style={s.header}>
          <TouchableOpacity onPress={requestClose} style={s.iconButton} accessibilityLabel="Close">
            <MaterialIcons name="close" size={24} color={c.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Mark Attendance</Text>
            <Text style={s.subtitle}>{classLabel(className)}</Text>
          </View>
          <TouchableOpacity onPress={download} style={s.iconButton} accessibilityLabel="Download sheet">
            <MaterialIcons name="file-download" size={24} color={c.primary} />
          </TouchableOpacity>
        </View>

        {/* One-line date / session summary */}
        <TouchableOpacity style={s.settingsLine} onPress={() => setShowSettings(v => !v)}>
          <MaterialIcons name="event" size={18} color={c.primary} />
          <Text style={s.settingsText}>
            {formatShortDay(date)} · {session}{term ? ` · ${term.term_name}` : ''}
          </Text>
          <MaterialIcons name={showSettings ? 'expand-less' : 'expand-more'} size={22} color={c.muted} />
        </TouchableOpacity>
        {showSettings && (
          <View style={s.settingsPanel}>
            {Platform.OS === 'web' ? (
              <input
                type="date"
                value={toLocalDateStr(date)}
                max={toLocalDateStr(new Date())}
                onChange={e => e.target.value && setDate(parseLocalDate(e.target.value))}
                style={{ padding: 10, borderRadius: 8, border: `1px solid ${c.border}`, background: c.card, color: c.text, fontSize: 15 }}
              />
            ) : (
              <TouchableOpacity style={s.dateButton} onPress={() => setShowDatePicker(true)}>
                <Text style={s.dateButtonText}>{date.toDateString()}</Text>
                <MaterialIcons name="calendar-today" size={18} color={c.primary} />
              </TouchableOpacity>
            )}
            <View style={s.segment}>
              {SESSIONS.map(opt => (
                <TouchableOpacity
                  key={opt}
                  style={[s.segmentItem, session === opt && s.segmentItemActive]}
                  onPress={() => setSession(opt)}
                >
                  <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.segmentText, session === opt && s.segmentTextActive]}>{opt}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {showDatePicker && (
              <DateTimePicker value={date} mode="date" display="default" onChange={onPickDate} maximumDate={startOfToday()} />
            )}
          </View>
        )}
        {outsideTerm && (
          <View style={[s.banner, { backgroundColor: c.dangerSoft }]}>
            <MaterialIcons name="warning" size={18} color={c.danger} />
            <Text style={[s.bannerText, { color: c.danger }]}>This date is outside every school term.</Text>
          </View>
        )}

        {/* Already-marked banner */}
        {markedCount > 0 && (
          <View style={s.banner}>
            <MaterialIcons name="check-circle" size={18} color={STATUS_META.present.color} />
            <Text style={s.bannerText}>
              {allMarked ? `${session} attendance taken` : `${markedCount} of ${students.length} already marked`}
              {lastSavedAt ? ` at ${lastSavedAt}` : ''}
              {queuedCount ? ` · ${queuedCount} waiting to upload` : ''}
            </Text>
            <TouchableOpacity onPress={() => setEditMarked(v => !v)} style={s.bannerAction}>
              <Text style={s.bannerActionText}>{editMarked ? 'Done' : 'Edit marked'}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Live counts (stays visible while the list scrolls) */}
        <View style={s.countsBar}>
          {STATUS_ORDER.map(key => (
            <View key={key} style={s.countItem}>
              <MaterialIcons name={STATUS_META[key].icon} size={16} color={STATUS_META[key].color} />
              <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.countText}>{counts[key]} {STATUS_META[key].label.toLowerCase()}</Text>
            </View>
          ))}
        </View>

        <View style={s.toolbar}>
          <View style={s.searchBox}>
            <MaterialIcons name="search" size={20} color={c.muted} />
            <TextInput
              style={s.searchInput}
              placeholder="Search name or adm no"
              placeholderTextColor={c.muted}
              value={search}
              onChangeText={setSearch}
            />
          </View>
          <TouchableOpacity onPress={markAllPresent} style={s.toolbarButton}>
            <Text style={s.toolbarButtonText}>All present</Text>
          </TouchableOpacity>
        </View>
        <Text style={s.hint}>Tap a student's status to change it.</Text>

        {loadingExisting ? (
          <ActivityIndicator style={{ marginTop: 24 }} color={c.primary} />
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
            {visibleStudents.map(st => {
              const status = statusOf(st.adm_no);
              const meta = STATUS_META[status];
              const locked = isLocked(st.adm_no);
              const saved = !!existing[st.adm_no];
              return (
                <View key={st.adm_no} style={[s.row, locked && { opacity: 0.6 }]}>
                  <View style={s.rowMain}>
                    <View style={[s.avatar, { backgroundColor: avatarColor(st.adm_no) }]}>
                      <Text style={s.avatarText}>{initials(st.name)}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.name} numberOfLines={1}>{st.name}</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                        <Text style={s.adm}>{st.adm_no}</Text>
                        {saved && (
                          <View style={s.savedBadge}>
                            <MaterialIcons name="done" size={12} color={STATUS_META.present.color} />
                            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.savedBadgeText}>Marked</Text>
                          </View>
                        )}
                      </View>
                    </View>
                    <TouchableOpacity
                      onPress={() => cycle(st.adm_no)}
                      disabled={locked}
                      style={[s.chip, { borderColor: meta.color, backgroundColor: status === 'present' ? 'transparent' : meta.color }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${st.name}: ${meta.label}. Tap to change.`}
                    >
                      <MaterialIcons name={meta.icon} size={18} color={status === 'present' ? meta.color : '#fff'} />
                      <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.chipText, { color: status === 'present' ? meta.color : '#fff' }]}>{meta.label}</Text>
                    </TouchableOpacity>
                  </View>
                  {status !== 'present' && !locked && (
                    <View style={s.reasonBlock}>
                      <View style={s.reasonChips}>
                        {REASON_PRESETS.map(preset => {
                          const active = (reasons[st.adm_no] || '') === preset;
                          return (
                            <TouchableOpacity
                              key={preset}
                              onPress={() => setReason(st.adm_no, active ? '' : preset)}
                              style={[s.reasonChip, active && s.reasonChipActive]}
                            >
                              <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.reasonChipText, active && { color: '#fff' }]}>{preset}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <TextInput
                        style={s.reasonInput}
                        placeholder="Or type a reason…"
                        placeholderTextColor={c.muted}
                        value={reasons[st.adm_no] || ''}
                        onChangeText={text => setReason(st.adm_no, text)}
                      />
                    </View>
                  )}
                  {locked && status !== 'present' && existing[st.adm_no]?.reason ? (
                    <Text style={[s.adm, { marginLeft: 56, marginTop: 4 }]}>Reason: {existing[st.adm_no].reason}</Text>
                  ) : null}
                </View>
              );
            })}
            {visibleStudents.length === 0 && (
              <Text style={s.empty}>{students.length ? 'No students match your search.' : 'There are no students in this class.'}</Text>
            )}
          </ScrollView>
        )}

        <View style={s.footer}>
          <TouchableOpacity
            style={[s.submit, submitDisabled && { opacity: 0.5 }]}
            onPress={submit}
            disabled={submitDisabled}
          >
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.submitText}>{submitLabel}</Text>}
          </TouchableOpacity>
        </View>
      </View>
    </ModalScreen>
  );
}

const makeStyles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.card },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '700', color: c.text },
  subtitle: { fontSize: 13, color: c.muted },
  settingsLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, minHeight: 44, backgroundColor: c.cardAlt },
  settingsText: { flex: 1, fontSize: 15, fontWeight: '600', color: c.text },
  settingsPanel: { padding: 12, gap: 10, backgroundColor: c.cardAlt, borderBottomWidth: 1, borderBottomColor: c.border },
  dateButton: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.card },
  dateButtonText: { color: c.text, fontSize: 15 },
  segment: { flexDirection: 'row', borderRadius: 8, borderWidth: 1, borderColor: c.primary, overflow: 'hidden' },
  segmentItem: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  segmentItemActive: { backgroundColor: c.primary },
  segmentText: { color: c.primary, fontWeight: '600' },
  segmentTextActive: { color: '#fff' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginTop: 10, padding: 10, borderRadius: 8, backgroundColor: c.primarySoft },
  bannerText: { flex: 1, color: c.text, fontSize: 14 },
  bannerAction: { minHeight: 32, paddingHorizontal: 10, justifyContent: 'center' },
  bannerActionText: { color: c.primary, fontWeight: '700' },
  countsBar: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', paddingVertical: 10, marginTop: 8, borderBottomWidth: 1, borderBottomColor: c.border },
  countItem: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4 },
  countText: { color: c.text, fontWeight: '600', fontSize: 13 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 10 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, backgroundColor: c.cardAlt },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 },
  toolbarButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: STATUS_META.present.color },
  toolbarButtonText: { color: STATUS_META.present.color, fontWeight: '700' },
  hint: { color: c.muted, fontSize: 12, paddingHorizontal: 14, paddingVertical: 6 },
  row: { paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border },
  rowMain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  name: { color: c.text, fontSize: 15, fontWeight: '600' },
  adm: { color: c.muted, fontSize: 12 },
  savedBadge: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: 8, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 10, backgroundColor: c.cardAlt },
  savedBadgeText: { fontSize: 11, color: STATUS_META.present.color, fontWeight: '600' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, minWidth: 108, paddingHorizontal: 10, borderRadius: 22, borderWidth: 1.5, justifyContent: 'center' },
  chipText: { fontWeight: '700', fontSize: 13 },
  reasonBlock: { marginLeft: 56, marginTop: 8, gap: 6 },
  reasonChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reasonChip: { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 16, borderWidth: 1, borderColor: c.border, backgroundColor: c.cardAlt },
  reasonChipActive: { backgroundColor: c.primary, borderColor: c.primary },
  reasonChipText: { color: c.text, fontSize: 13 },
  reasonInput: { minHeight: 40, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: c.border, color: c.text, backgroundColor: c.card },
  empty: { color: c.muted, textAlign: 'center', marginTop: 24 },
  footer: { padding: 12, borderTopWidth: 1, borderTopColor: c.border },
  submit: { minHeight: 50, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  submitText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
