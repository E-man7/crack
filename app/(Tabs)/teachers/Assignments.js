// Teacher "Assignments" tab.
//  Tabs: Upcoming / Closed / Drafts, a class filter and search.
//  Tap a card for details; ⋮ for Edit / Remind / Select / Delete.
//  Deletes wait a few seconds so they can be undone, then remove the
//  assignment, its file rows and its stored files.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, TextInput, ScrollView, Modal, ActivityIndicator, Platform, RefreshControl, useWindowDimensions, Pressable } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import AssignmentForm from '../../../components/assignments/AssignmentForm';
import AssignmentDetail, { toneColors } from '../../../components/assignments/AssignmentDetail';
import RemindModal from '../../../components/assignments/RemindModal';
import { notify, confirmAsync, palette, classLabel } from '../../../utils/classroom';
import {
  normalizeAssignment, deleteAssignmentsFully, dueInfo, isDraft, PUBLISHED, formatDeadline,
} from '../../../utils/assignments';
import Screen from '../../../components/layout/Screen';
import { MAX_SCALE } from '../../../constants/typography';

const TABS = [
  { key: 'upcoming', label: 'Upcoming', icon: 'event' },
  { key: 'closed', label: 'Closed', icon: 'event-busy' },
  { key: 'drafts', label: 'Drafts', icon: 'edit-note' },
];
const UNDO_MS = 6000;

const AssignmentsScreen = () => {
  const { isDarkMode } = useTheme();
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);
  const { width } = useWindowDimensions();
  const columns = Platform.OS === 'web' && width >= 900 ? 2 : 1;

  // Who am I
  const [userId, setUserId] = useState(null);
  const [tscNumber, setTscNumber] = useState(null);
  const [schoolId, setSchoolId] = useState(null);

  // Data
  const [assignments, setAssignments] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);

  // View state
  const [tab, setTab] = useState('upcoming');
  const [classFilter, setClassFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [menuFor, setMenuFor] = useState(null);
  const [detail, setDetail] = useState(null);
  const [formState, setFormState] = useState({ visible: false, initial: null });
  const [remindFor, setRemindFor] = useState(null);

  // Delayed delete with undo
  const pendingRef = useRef(null); // { items, timer }
  const [hiddenIds, setHiddenIds] = useState([]);
  const [undoInfo, setUndoInfo] = useState(null); // { text }

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('You are signed out. Please sign in again.');
      setUserId(user.id);
      const tsc = user.user_metadata?.tsc_number || null;
      setTscNumber(tsc);

      let sid = null;
      if (tsc) {
        const { data: teacher } = await supabase.from('teachers').select('school_id').eq('tsc_number', tsc).maybeSingle();
        sid = teacher?.school_id || null;
      }
      setSchoolId(sid);

      const [assignRes, subjectsRes, classesRes] = await Promise.all([
        supabase.from('assignments').select('*').eq('created_by', user.id).order('deadline', { ascending: true }),
        supabase.from('subjects').select('subject_name').order('subject_name'),
        // Only this school's classes (the old query downloaded every student in every school).
        sid
          ? supabase.from('students').select('class').eq('school_id', sid).not('class', 'is', null)
          : Promise.resolve({ data: [] }),
      ]);
      if (assignRes.error) throw assignRes.error;
      if (subjectsRes.error) console.error('Subjects error:', subjectsRes.error);
      if (classesRes.error) console.error('Classes error:', classesRes.error);

      const rows = assignRes.data || [];
      // All files in one query instead of one per assignment.
      let fileRows = [];
      if (rows.length) {
        const { data, error } = await supabase.from('assignment_files').select('*').in('assignment_id', rows.map(r => r.id));
        if (error) console.error('Assignment files error:', error);
        fileRows = data || [];
      }
      setAssignments(rows.map(r => normalizeAssignment(r, fileRows.filter(f => f.assignment_id === r.id))));
      setSubjects([...new Set((subjectsRes.data || []).map(x => x.subject_name).filter(Boolean))]);
      setClasses([...new Set((classesRes.data || []).map(x => x.class).filter(x => typeof x === 'string' && x))].sort());
    } catch (error) {
      console.error('Error loading assignments:', error);
      setLoadError(error.message || 'Failed to load assignments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  // ---------------------------------------------------------------------------
  // Derived lists
  // ---------------------------------------------------------------------------
  const visible = useMemo(() => assignments.filter(a => !hiddenIds.includes(a.id)), [assignments, hiddenIds]);
  const now = new Date();
  const inTab = (a, key) => {
    if (key === 'drafts') return isDraft(a);
    if (isDraft(a)) return false;
    const closed = a.deadline && a.deadline < now;
    return key === 'closed' ? closed : !closed;
  };
  const counts = useMemo(() => {
    const out = {};
    TABS.forEach(t => { out[t.key] = visible.filter(a => inTab(a, t.key)).length; });
    return out;
  }, [visible]);
  const usedClasses = useMemo(() => [...new Set(visible.map(a => a.class).filter(Boolean))].sort(), [visible]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    const items = visible
      .filter(a => inTab(a, tab))
      .filter(a => classFilter === 'all' || a.class === classFilter)
      .filter(a => !q || `${a.name} ${a.description || ''} ${a.subjects.join(' ')}`.toLowerCase().includes(q));
    // Upcoming: soonest first. Closed: most recent first. Drafts: newest first.
    return items.sort((a, b) => {
      if (tab === 'upcoming') return (a.deadline || 0) - (b.deadline || 0);
      if (tab === 'closed') return (b.deadline || 0) - (a.deadline || 0);
      return new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0);
    });
  }, [visible, tab, classFilter, search]);

  // ---------------------------------------------------------------------------
  // Delete with undo
  // ---------------------------------------------------------------------------
  const commitPending = async () => {
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    clearTimeout(pending.timer);
    setUndoInfo(null);
    const ids = pending.items.map(a => a.id);
    try {
      await deleteAssignmentsFully(pending.items);
      setAssignments(prev => prev.filter(a => !ids.includes(a.id)));
    } catch (error) {
      console.error('Error deleting assignments:', error);
      notify('Could not delete', error.message || 'The assignment was restored.');
    } finally {
      setHiddenIds(prev => prev.filter(id => !ids.includes(id)));
    }
  };

  const scheduleDelete = (items) => {
    if (pendingRef.current) commitPending(); // finish the previous delete first
    const ids = items.map(a => a.id);
    setHiddenIds(prev => [...prev, ...ids]);
    pendingRef.current = { items, timer: setTimeout(commitPending, UNDO_MS) };
    setUndoInfo({ text: items.length === 1 ? `"${items[0].name}" deleted` : `${items.length} assignments deleted` });
  };

  const undoDelete = () => {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    const ids = pending.items.map(a => a.id);
    setHiddenIds(prev => prev.filter(id => !ids.includes(id)));
    setUndoInfo(null);
  };

  // Leaving the screen completes a pending delete.
  useEffect(() => () => {
    const pending = pendingRef.current;
    if (pending) {
      clearTimeout(pending.timer);
      deleteAssignmentsFully(pending.items).catch(e => console.error('Error deleting assignments:', e));
    }
  }, []);

  const askDelete = async (items) => {
    if (!items.length) return;
    const fileCount = items.reduce((n, a) => n + a.files.length, 0);
    const what = items.length === 1 ? `"${items[0].name}"` : `${items.length} assignments`;
    const ok = await confirmAsync(
      `Delete ${items.length === 1 ? 'assignment' : 'assignments'}?`,
      `${what}${fileCount ? ` and ${fileCount} attached file(s)` : ''} will be deleted. You can undo for a few seconds.`,
      'Delete',
      true,
    );
    if (!ok) return;
    setDetail(null);
    setSelectMode(false);
    setSelectedIds([]);
    scheduleDelete(items);
  };

  // ---------------------------------------------------------------------------
  // Other actions
  // ---------------------------------------------------------------------------
  const openCreate = () => setFormState({ visible: true, initial: null });
  const openEdit = (a) => { setDetail(null); setFormState({ visible: true, initial: a }); };
  const openRemind = (a) => {
    if (isDraft(a)) return notify('Draft', 'Publish the assignment before reminding the class.');
    setDetail(null);
    setRemindFor(a);
  };

  const onSaved = (saved, { created, wasDraft }) => {
    setAssignments(prev => (created ? [saved, ...prev] : prev.map(a => (a.id === saved.id ? saved : a))));
    setFormState({ visible: false, initial: null });
    const published = !isDraft(saved);
    setTab(isDraft(saved) ? 'drafts' : saved.deadline < new Date() ? 'closed' : 'upcoming');
    notify(
      created ? (published ? 'Assignment published' : 'Draft saved') : wasDraft && published ? 'Assignment published' : 'Changes saved',
      published ? `Students in ${classLabel(saved.class)} can now see it.` : 'Only you can see drafts.',
    );
  };

  const publish = async (a) => {
    if (a.deadline && a.deadline < new Date() &&
        !(await confirmAsync('Deadline has passed', `The due date (${formatDeadline(a.deadline)}) is in the past. Publish anyway?`, 'Publish'))) {
      return;
    }
    const { error } = await supabase.from('assignments').update({ status: PUBLISHED }).eq('id', a.id);
    if (error) return notify('Could not publish', error.message);
    const updated = { ...a, status: PUBLISHED };
    setAssignments(prev => prev.map(x => (x.id === a.id ? updated : x)));
    setDetail(null);
    setTab(a.deadline && a.deadline < new Date() ? 'closed' : 'upcoming');
    notify('Assignment published', `Students in ${classLabel(a.class)} can now see it.`);
  };

  const toggleSelected = (id) =>
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const startSelect = (a) => { setSelectMode(true); setSelectedIds(a ? [a.id] : []); };
  const cancelSelect = () => { setSelectMode(false); setSelectedIds([]); };

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  const renderCard = ({ item: a }) => {
    const due = dueInfo(a, now);
    const tone = toneColors(c)[due.tone];
    const selected = selectedIds.includes(a.id);
    return (
      <View style={{ flex: 1 / columns, padding: 6 }}>
        <Pressable
          onPress={() => (selectMode ? toggleSelected(a.id) : setDetail(a))}
          onLongPress={() => !selectMode && startSelect(a)}
          style={({ pressed }) => [s.card, selected && s.cardSelected, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={`${a.name}, ${due.label}`}
        >
          <View style={s.cardTop}>
            {selectMode && (
              <MaterialIcons name={selected ? 'check-box' : 'check-box-outline-blank'} size={24} color={selected ? c.primary : c.muted} />
            )}
            <View style={[s.badge, { backgroundColor: tone.bg }]}>
              <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.badgeText, { color: tone.fg }]}>{due.label}</Text>
            </View>
            <View style={{ flex: 1 }} />
            {!selectMode && (
              <TouchableOpacity onPress={() => setMenuFor(a)} style={s.menuButton} accessibilityLabel={`More actions for ${a.name}`}>
                <MaterialIcons name="more-vert" size={22} color={c.muted} />
              </TouchableOpacity>
            )}
          </View>
          <Text style={s.cardTitle} numberOfLines={2}>{a.name}</Text>
          {a.description ? <Text style={s.cardDescription} numberOfLines={2}>{a.description}</Text> : null}
          <View style={s.cardMeta}>
            <View style={s.metaItem}>
              <MaterialIcons name="groups" size={16} color={c.muted} />
              <Text style={s.metaText}>{classLabel(a.class)}</Text>
            </View>
            {a.deadline && (
              <View style={s.metaItem}>
                <MaterialIcons name="event" size={16} color={c.muted} />
                <Text style={s.metaText}>{formatDeadline(a.deadline)}</Text>
              </View>
            )}
            {a.files.length > 0 && (
              <View style={s.metaItem}>
                <MaterialIcons name="attach-file" size={16} color={c.muted} />
                <Text style={s.metaText}>{a.files.length}</Text>
              </View>
            )}
          </View>
          {a.subjects.length > 0 && (
            <View style={s.subjectRow}>
              {a.subjects.slice(0, 3).map(name => (
                <View key={name} style={s.subjectTag}><Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.subjectTagText}>{name}</Text></View>
              ))}
              {a.subjects.length > 3 && <Text style={s.metaText}>+{a.subjects.length - 3}</Text>}
            </View>
          )}
        </Pressable>
      </View>
    );
  };

  const emptyMessages = {
    upcoming: { icon: 'event-available', title: 'Nothing due', text: 'Assignments you publish with a future due date appear here.' },
    closed: { icon: 'event-busy', title: 'No closed assignments', text: 'Assignments move here after their due date.' },
    drafts: { icon: 'edit-note', title: 'No drafts', text: 'Use "Save draft" to keep an assignment private until it is ready.' },
  };

  const renderEmpty = () => {
    if (loading) {
      return (
        <View>
          {[0, 1, 2].map(i => (
            <View key={i} style={[s.card, { margin: 6, gap: 10 }]}>
              <View style={[s.skeleton, { width: 90, height: 20, borderRadius: 10 }]} />
              <View style={[s.skeleton, { width: '70%', height: 16 }]} />
              <View style={[s.skeleton, { width: '45%', height: 12 }]} />
            </View>
          ))}
        </View>
      );
    }
    if (loadError) {
      return (
        <View style={s.empty}>
          <MaterialIcons name="cloud-off" size={44} color={c.muted} />
          <Text style={s.emptyTitle}>Couldn't load assignments</Text>
          <Text style={s.emptyText}>{loadError}</Text>
          <TouchableOpacity style={s.secondaryButton} onPress={() => { setLoading(true); load(); }}>
            <Text style={s.secondaryButtonText}>Try again</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (search || classFilter !== 'all') {
      return (
        <View style={s.empty}>
          <MaterialIcons name="search-off" size={44} color={c.muted} />
          <Text style={s.emptyTitle}>No matches</Text>
          <TouchableOpacity style={s.secondaryButton} onPress={() => { setSearch(''); setClassFilter('all'); }}>
            <Text style={s.secondaryButtonText}>Clear filters</Text>
          </TouchableOpacity>
        </View>
      );
    }
    const m = emptyMessages[tab];
    return (
      <View style={s.empty}>
        <MaterialIcons name={m.icon} size={44} color={c.muted} />
        <Text style={s.emptyTitle}>{m.title}</Text>
        <Text style={s.emptyText}>{m.text}</Text>
        <TouchableOpacity style={s.primaryButton} onPress={openCreate}>
          <MaterialIcons name="add" size={20} color="#fff" />
          <Text style={s.primaryButtonText}>New assignment</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const header = (
    <View style={{ padding: 6 }}>
      {selectMode ? (
        <View style={[s.headerRow, s.selectBar]}>
          <TouchableOpacity onPress={cancelSelect} style={s.iconButton} accessibilityLabel="Cancel selection">
            <MaterialIcons name="close" size={24} color={c.text} />
          </TouchableOpacity>
          <Text style={[s.title, { fontSize: 18, color: c.text, flex: 1 }]}>{selectedIds.length} selected</Text>
          <TouchableOpacity
            onPress={() => setSelectedIds(selectedIds.length === list.length ? [] : list.map(a => a.id))}
            style={s.textButton}
          >
            <Text style={s.textButtonText}>{selectedIds.length === list.length && list.length ? 'None' : 'All'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => askDelete(assignments.filter(a => selectedIds.includes(a.id)))}
            disabled={!selectedIds.length}
            style={[s.deleteButton, !selectedIds.length && { opacity: 0.4 }]}
          >
            <MaterialIcons name="delete-outline" size={20} color="#fff" />
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.deleteButtonText}>Delete</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={s.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Assignments</Text>
            <Text style={s.subtitle}>{counts.upcoming} upcoming · {counts.drafts} draft{counts.drafts === 1 ? '' : 's'}</Text>
          </View>
          {Platform.OS === 'web' && (
            <TouchableOpacity onPress={onRefresh} style={s.iconButton} accessibilityLabel="Refresh">
              {refreshing ? <ActivityIndicator color="#fff" /> : <MaterialIcons name="refresh" size={24} color="#fff" />}
            </TouchableOpacity>
          )}
          <TouchableOpacity style={s.newButton} onPress={openCreate}>
            <MaterialIcons name="add" size={22} color={c.primary} />
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.newButtonText}>New</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={s.tabs}>
        {TABS.map(t => (
          <TouchableOpacity key={t.key} style={[s.tab, tab === t.key && s.tabActive]} onPress={() => { setTab(t.key); setSelectedIds([]); }}>
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.tabText, tab === t.key && s.tabTextActive]}>{t.label}{counts[t.key] ? ` (${counts[t.key]})` : ''}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={s.searchBox}>
        <MaterialIcons name="search" size={20} color={c.muted} />
        <TextInput style={s.searchInput} value={search} onChangeText={setSearch} placeholder="Search assignments" placeholderTextColor={c.muted} />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')} accessibilityLabel="Clear search">
            <MaterialIcons name="close" size={18} color={c.muted} />
          </TouchableOpacity>
        ) : null}
      </View>

      {usedClasses.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterRow}>
          {['all', ...usedClasses].map(name => (
            <TouchableOpacity key={name} style={[s.filterChip, classFilter === name && s.filterChipActive]} onPress={() => setClassFilter(name)}>
              <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[s.filterChipText, classFilter === name && s.filterChipTextActive]}>{name === 'all' ? 'All classes' : classLabel(name)}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </View>
  );

  const menuActions = menuFor ? [
    { icon: 'visibility', label: 'Open', run: () => setDetail(menuFor) },
    { icon: 'edit', label: 'Edit', run: () => openEdit(menuFor) },
    isDraft(menuFor)
      ? { icon: 'publish', label: 'Publish', run: () => publish(menuFor) }
      : { icon: 'notifications-active', label: 'Remind class', run: () => openRemind(menuFor) },
    { icon: 'check-box', label: 'Select', run: () => startSelect(menuFor) },
    { icon: 'delete-outline', label: 'Delete', danger: true, run: () => askDelete([menuFor]) },
  ] : [];

  return (
    <Screen background={c.screen} maxWidth={1280}>
      <FlatList
        key={`cols-${columns}`}
        data={loading || loadError ? [] : list}
        numColumns={columns}
        keyExtractor={a => String(a.id)}
        renderItem={renderCard}
        ListHeaderComponent={header}
        ListEmptyComponent={renderEmpty}
        contentContainerStyle={s.listContent}
        refreshControl={Platform.OS === 'web' ? undefined : <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        keyboardShouldPersistTaps="handled"
      />

      {undoInfo && (
        <View style={s.snackbar}>
          <Text style={s.snackbarText} numberOfLines={1}>{undoInfo.text}</Text>
          <TouchableOpacity onPress={undoDelete} style={s.snackbarAction}>
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={s.snackbarActionText}>UNDO</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ⋮ action sheet */}
      <Modal visible={!!menuFor} transparent animationType="fade" onRequestClose={() => setMenuFor(null)}>
        <Pressable style={s.sheetBackdrop} onPress={() => setMenuFor(null)}>
          <Pressable style={s.sheet} onPress={() => {}}>
            <Text style={s.sheetTitle} numberOfLines={1}>{menuFor?.name}</Text>
            {menuActions.map(action => (
              <TouchableOpacity
                key={action.label}
                style={s.sheetItem}
                onPress={() => { setMenuFor(null); action.run(); }}
              >
                <MaterialIcons name={action.icon} size={22} color={action.danger ? c.danger : c.text} />
                <Text style={[s.sheetItemText, action.danger && { color: c.danger }]}>{action.label}</Text>
              </TouchableOpacity>
            ))}
          </Pressable>
        </Pressable>
      </Modal>

      {detail && (
        <AssignmentDetail
          assignment={detail}
          schoolId={schoolId}
          isDarkMode={isDarkMode}
          onClose={() => setDetail(null)}
          onEdit={() => openEdit(detail)}
          onRemind={() => openRemind(detail)}
          onDelete={() => askDelete([detail])}
          onPublish={() => publish(detail)}
        />
      )}

      <AssignmentForm
        visible={formState.visible}
        initial={formState.initial}
        classes={classes}
        subjects={subjects}
        defaultClass={classFilter !== 'all' ? classFilter : ''}
        userId={userId}
        schoolId={schoolId}
        isDarkMode={isDarkMode}
        onClose={() => setFormState({ visible: false, initial: null })}
        onSaved={onSaved}
      />

      <RemindModal
        assignment={remindFor}
        tscNumber={tscNumber}
        schoolId={schoolId}
        isDarkMode={isDarkMode}
        onClose={() => setRemindFor(null)}
      />
    </Screen>
  );
};

const makeStyles = (c) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: c.screen },
  listContent: { padding: 10, paddingBottom: 96, maxWidth: 1100, width: '100%', alignSelf: 'center' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  selectBar: { backgroundColor: c.card, borderRadius: 12, paddingRight: 8 },
  // Sits on the teal (light) or near-black (dark) screen background.
  title: { fontSize: 24, fontWeight: '800', color: '#fff' },
  subtitle: { color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 2 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  newButton: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: c.card },
  newButtonText: { color: c.primary, fontWeight: '800', fontSize: 15 },
  textButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  textButtonText: { color: c.primary, fontWeight: '700' },
  deleteButton: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, backgroundColor: c.danger },
  deleteButtonText: { color: '#fff', fontWeight: '700' },
  tabs: { flexDirection: 'row', backgroundColor: c.card, borderRadius: 12, padding: 4, marginBottom: 10 },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  tabActive: { backgroundColor: c.primary },
  tabText: { color: c.muted, fontWeight: '700', fontSize: 13 },
  tabTextActive: { color: '#fff' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: c.card, marginBottom: 8 },
  searchInput: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 },
  filterRow: { gap: 8, paddingVertical: 2, paddingBottom: 6 },
  filterChip: { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 18, backgroundColor: c.card, borderWidth: 1, borderColor: c.border },
  filterChipActive: { backgroundColor: c.primary, borderColor: c.primary },
  filterChipText: { color: c.text, fontWeight: '600', fontSize: 13 },
  filterChipTextActive: { color: '#fff' },
  card: {
    backgroundColor: c.card, borderRadius: 14, padding: 14, gap: 6, borderWidth: 1, borderColor: c.border,
    shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  cardSelected: { borderColor: c.primary, borderWidth: 2, backgroundColor: c.primarySoft },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgeText: { fontWeight: '700', fontSize: 12 },
  menuButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginRight: -8, marginTop: -6 },
  cardTitle: { color: c.text, fontSize: 17, fontWeight: '700' },
  cardDescription: { color: c.muted, fontSize: 14 },
  cardMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metaText: { color: c.muted, fontSize: 13 },
  subjectRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 4 },
  subjectTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, backgroundColor: c.cardAlt },
  subjectTagText: { color: c.text, fontSize: 12 },
  skeleton: { backgroundColor: c.skeleton, borderRadius: 6 },
  empty: { alignItems: 'center', gap: 8, padding: 28, margin: 6, borderRadius: 14, backgroundColor: c.card },
  emptyTitle: { color: c.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: c.muted, textAlign: 'center' },
  primaryButton: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 46, paddingHorizontal: 18, borderRadius: 10, backgroundColor: c.primary, marginTop: 8 },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  secondaryButton: { minHeight: 44, paddingHorizontal: 18, borderRadius: 10, borderWidth: 1, borderColor: c.primary, justifyContent: 'center', marginTop: 8 },
  secondaryButtonText: { color: c.primary, fontWeight: '700' },
  snackbar: {
    position: 'absolute', left: 16, right: 16, bottom: 24, maxWidth: 560, alignSelf: 'center',
    flexDirection: 'row', alignItems: 'center', paddingLeft: 16, borderRadius: 10, backgroundColor: '#323232', elevation: 6,
  },
  snackbarText: { flex: 1, color: '#fff' },
  snackbarAction: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  snackbarActionText: { color: '#90CAF9', fontWeight: '800' },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: c.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingVertical: 8, paddingBottom: 24, width: '100%', maxWidth: 560, alignSelf: 'center' },
  sheetTitle: { color: c.muted, fontWeight: '700', paddingHorizontal: 20, paddingVertical: 10 },
  sheetItem: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 52, paddingHorizontal: 20 },
  sheetItemText: { color: c.text, fontSize: 16 },
});

export default AssignmentsScreen;
