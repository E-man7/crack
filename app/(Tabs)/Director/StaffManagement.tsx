// Director's staff screen: who holds which admin role, assigning/removing
// roles, and school-wide announcements.
import { PageSkeleton } from '../../../components/ui/kit';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';
import { notify, confirmAsync } from '../../../utils/classroom';
import { useDirector, DIRECTOR_ROLE } from '../../../utils/director';

type Teacher = { id: number; name: string; tsc_number: string; role?: string; role_id?: string };
type RoleRow = { id: string; name: string; teacher_tsc_number: string | null; role: string };
type Announcement = { id: string; title: string; content: string; created_at: string };

// Roles a director can give. The value is what's stored in admin_roles.role;
// "Academic Dean" and "Transport Manager" open their own tools, the others
// open the admin panel. (Class teachers are set on the teacher record, not here.)
const ASSIGNABLE_ROLES = [
  'Academic Dean',
  'Transport Manager',
  'Exam Officer',
  'Head of Department',
  'Discipline Master',
  'Sports Coordinator',
  // Exams office, messaging and boarding (school-ops module)
  'Director of Studies',
  'Deputy Principal',
  'Principal',
  'Boarding Master',
  'Boarding Mistress',
  'Patron',
  // Library and stores
  'Librarian',
  'Storekeeper',
  // Discipline, welfare and health
  'Dean of Students',
  'Guidance & Counselling',
  'Nurse',
];

const StaffManagement = () => {
  const { isDarkMode } = useTheme();
  const { schoolId, director } = useDirector();
  const [teachersWithRoles, setTeachersWithRoles] = useState<Teacher[]>([]);
  const [teachersWithoutRoles, setTeachersWithoutRoles] = useState<Teacher[]>([]);
  const [nonTeachingAdmins, setNonTeachingAdmins] = useState<{ id: string; name: string; role: string }[]>([]);
  const [selectedTeacher, setSelectedTeacher] = useState<string>('');
  const [selectedRole, setSelectedRole] = useState<string>('');
  const [title, setTitle] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [sentAnnouncements, setSentAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const bgColor = isDarkMode ? '#1E293B' : '#FFFFFF';
  const borderColor = isDarkMode ? '#334155' : '#E2E8F0';
  const textColor = isDarkMode ? '#E2E8F0' : '#1E293B';
  const mutedColor = isDarkMode ? '#94A3B8' : '#64748B';

  const fetchStaffData = useCallback(async () => {
    setLoadError(null);
    try {
      const [teachersRes, rolesRes, sentRes] = await Promise.all([
        supabase.from('teachers').select('id, name, tsc_number').eq('school_id', schoolId).order('name'),
        supabase.from('admin_roles').select('id, name, teacher_tsc_number, role').eq('school_id', schoolId),
        supabase
          .from('notifications')
          .select('id, title, content, created_at')
          .eq('school_id', schoolId)
          .eq('created_by', director.tsc_number)
          .eq('recipient_type', 'all')
          .order('created_at', { ascending: false })
          .limit(5),
      ]);
      if (teachersRes.error) throw teachersRes.error;
      if (rolesRes.error) throw rolesRes.error;
      if (sentRes.error) throw sentRes.error;

      const teachers = teachersRes.data || [];
      const roles: RoleRow[] = rolesRes.data || [];
      const teacherTscSet = new Set(teachers.map((t) => t.tsc_number));

      const withRoles: Teacher[] = [];
      const withoutRoles: Teacher[] = [];
      teachers.forEach((teacher) => {
        const assigned = roles.find((r) => r.teacher_tsc_number === teacher.tsc_number);
        const base = { id: teacher.id, name: teacher.name || 'Unnamed', tsc_number: teacher.tsc_number };
        if (assigned) withRoles.push({ ...base, role: assigned.role || '—', role_id: assigned.id });
        else withoutRoles.push(base);
      });

      setTeachersWithRoles(withRoles);
      setTeachersWithoutRoles(withoutRoles);
      setNonTeachingAdmins(roles
        .filter((r) => !r.teacher_tsc_number || !teacherTscSet.has(r.teacher_tsc_number))
        .map((r) => ({ id: r.id, name: r.name || 'Unnamed admin', role: r.role || '—' })));
      setSentAnnouncements(sentRes.data || []);
    } catch (err: any) {
      console.error('Staff fetch error:', err);
      setLoadError(err?.message || 'Failed to load staff data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [schoolId, director.tsc_number]);

  useEffect(() => { fetchStaffData(); }, [fetchStaffData]);

  const handleAssignRole = async () => {
    const teacher = teachersWithoutRoles.find((t) => t.tsc_number === selectedTeacher);
    if (!teacher || !ASSIGNABLE_ROLES.includes(selectedRole)) {
      notify('Missing info', 'Please select a teacher and a role.');
      return;
    }
    setAssigning(true);
    try {
      const { error } = await supabase.from('admin_roles').insert({
        school_id: schoolId,
        teacher_tsc_number: teacher.tsc_number,
        name: teacher.name, // admin_roles.name is the person's name
        role: selectedRole,
      });
      if (error) throw error;
      notify('Role assigned', `${teacher.name} is now ${selectedRole}.`);
      setSelectedTeacher('');
      setSelectedRole('');
      fetchStaffData();
    } catch (err: any) {
      console.error('Assign role error:', err);
      notify('Error', err?.message || 'Failed to assign role');
    } finally {
      setAssigning(false);
    }
  };

  const handleRemoveRole = async (teacher: Teacher) => {
    if (!teacher.role_id || teacher.role === DIRECTOR_ROLE) return;
    if (!(await confirmAsync('Remove role?', `${teacher.name} will no longer be ${teacher.role}.`, 'Remove', true))) return;
    setRemovingId(teacher.role_id);
    try {
      const { error } = await supabase.from('admin_roles').delete().eq('id', teacher.role_id).eq('school_id', schoolId);
      if (error) throw error;
      fetchStaffData();
    } catch (err: any) {
      console.error('Remove role error:', err);
      notify('Error', err?.message || 'Failed to remove role');
    } finally {
      setRemovingId(null);
    }
  };

  const handleSendAnnouncement = async () => {
    const t = title.trim();
    const body = announcement.trim();
    if (!t || !body) {
      notify('Missing info', 'Add a title and a message.');
      return;
    }
    if (!(await confirmAsync('Send announcement?', `"${t}" will go to every student and parent at the school.`, 'Send'))) return;
    setSending(true);
    try {
      const { error } = await supabase.from('notifications').insert({
        title: t,
        content: body,
        recipient_type: 'all',
        recipient_id: null,
        created_by: director.tsc_number,
        school_id: schoolId,
        notification_type: 'announcement',
      });
      if (error) throw error;
      setTitle('');
      setAnnouncement('');
      notify('Sent', 'Your announcement is now in every student and parent’s notifications.');
      fetchStaffData();
    } catch (err: any) {
      console.error('Announcement error:', err);
      notify('Error', err?.message || 'Failed to send announcement');
    } finally {
      setSending(false);
    }
  };

  const pageBg = isDarkMode ? '#0f172a' : '#f8fafc';
  if (loading) {
    return (
      <Screen maxWidth={900} background={pageBg}>
        <PageSkeleton />
      </Screen>
    );
  }

  const section = [styles.section, { backgroundColor: bgColor, borderColor }];
  const pickerStyle = [styles.picker, { color: textColor, backgroundColor: isDarkMode ? '#334155' : '#F8FAFC' }];
  const inputStyle = [styles.input, { color: textColor, borderColor, backgroundColor: isDarkMode ? '#334155' : '#F8FAFC' }];

  return (
    <Screen maxWidth={900} background={pageBg} keyboard>
      <ScrollView
        style={[styles.container, { backgroundColor: pageBg }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchStaffData(); }} />}
      >
        <Text style={[styles.heading, { color: isDarkMode ? '#49AAAE' : '#037f8c' }]}>Staff Management</Text>
        {loadError ? (
          <TouchableOpacity onPress={() => { setLoading(true); fetchStaffData(); }} style={styles.errorBox}>
            <Text style={styles.errorText}>⚠️ {loadError} · tap to retry</Text>
          </TouchableOpacity>
        ) : null}

        {/* Staff with roles */}
        <View style={section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.subheading, { color: textColor }]}>Staff with Assigned Roles</Text>
            <MaterialIcons name="admin-panel-settings" size={20} color="#037f8c" />
          </View>
          {teachersWithRoles.length > 0 ? (
            teachersWithRoles.map((teacher) => (
              <View key={teacher.tsc_number} style={[styles.teacherCard, { borderBottomColor: borderColor }]}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={[styles.teacherName, { color: textColor }]}>{teacher.name}</Text>
                  <Text style={[styles.teacherTsc, { color: mutedColor }]}>TSC: {teacher.tsc_number}</Text>
                </View>
                <View style={styles.roleBadge}>
                  <Text style={styles.roleText}>{teacher.role}</Text>
                </View>
                {teacher.role !== DIRECTOR_ROLE ? (
                  <TouchableOpacity
                    accessibilityLabel={`Remove ${teacher.role} role from ${teacher.name}`}
                    onPress={() => handleRemoveRole(teacher)}
                    disabled={removingId === teacher.role_id}
                    style={styles.removeButton}
                  >
                    {removingId === teacher.role_id
                      ? <ActivityIndicator size="small" color="#EF4444" />
                      : <MaterialIcons name="remove-circle-outline" size={22} color="#EF4444" />}
                  </TouchableOpacity>
                ) : null}
              </View>
            ))
          ) : (
            <Text style={[styles.emptyText, { color: mutedColor }]}>No staff with roles yet.</Text>
          )}
        </View>

        {nonTeachingAdmins.length > 0 && (
          <View style={section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.subheading, { color: textColor }]}>Non-Teaching Admins</Text>
              <MaterialIcons name="supervisor-account" size={20} color="#8B5CF6" />
            </View>
            {nonTeachingAdmins.map((admin) => (
              <View key={admin.id} style={[styles.teacherCard, { borderBottomColor: borderColor }]}>
                <View>
                  <Text style={[styles.teacherName, { color: textColor }]}>{admin.name}</Text>
                  <Text style={[styles.teacherTsc, { color: mutedColor }]}>Role: {admin.role}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Assign a role */}
        <View style={section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.subheading, { color: textColor }]}>Assign a Role</Text>
            <MaterialIcons name="person-add-alt" size={20} color="#10B981" />
          </View>
          {teachersWithoutRoles.length > 0 ? (
            <>
              <View style={styles.assignRow}>
                <View style={styles.pickerWrapper}>
                  <Picker selectedValue={selectedTeacher} onValueChange={(v) => setSelectedTeacher(String(v))} style={pickerStyle} dropdownIconColor="#037f8c">
                    <Picker.Item label="Select teacher" value="" />
                    {teachersWithoutRoles.map((t) => (
                      <Picker.Item key={t.tsc_number} label={t.name} value={t.tsc_number} />
                    ))}
                  </Picker>
                </View>
                <View style={styles.pickerWrapper}>
                  <Picker selectedValue={selectedRole} onValueChange={(v) => setSelectedRole(String(v))} style={pickerStyle} dropdownIconColor="#037f8c">
                    <Picker.Item label="Select role" value="" />
                    {ASSIGNABLE_ROLES.map((r) => <Picker.Item key={r} label={r} value={r} />)}
                  </Picker>
                </View>
                <TouchableOpacity
                  style={[styles.assignButton, (assigning || !selectedTeacher || !selectedRole) && { opacity: 0.6 }]}
                  onPress={handleAssignRole}
                  disabled={assigning || !selectedTeacher || !selectedRole}
                >
                  {assigning ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.assignButtonText}>Assign</Text>}
                </TouchableOpacity>
              </View>
              <Text style={[styles.hint, { color: mutedColor }]}>
                Academic Dean and Transport Manager open their own tools; other roles open the admin panel.
                A teacher holds one role at a time — remove it above to change it.
              </Text>
              <Text style={[styles.listTitle, { color: mutedColor }]}>Teachers without a role ({teachersWithoutRoles.length})</Text>
              {teachersWithoutRoles.map((teacher) => (
                <View key={teacher.tsc_number} style={[styles.teacherRow, { borderBottomColor: borderColor }]}>
                  <Text style={[styles.teacherName, { color: textColor }]} numberOfLines={1}>{teacher.name}</Text>
                  <Text style={[styles.teacherTsc, { color: mutedColor }]} numberOfLines={1}>TSC: {teacher.tsc_number}</Text>
                </View>
              ))}
            </>
          ) : (
            <Text style={[styles.emptyText, { color: mutedColor }]}>Every teacher already has a role.</Text>
          )}
        </View>

        {/* Announcements */}
        <View style={section}>
          <Text style={[styles.subheading, { color: textColor }]}>School Announcement</Text>
          <Text style={[styles.hint, { color: mutedColor, marginTop: 4 }]}>Goes to every student and parent at the school.</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Title"
            placeholderTextColor="#94A3B8"
            maxLength={120}
            style={[inputStyle, { marginTop: 12 }]}
          />
          <View style={styles.announcementRow}>
            <TextInput
              value={announcement}
              onChangeText={setAnnouncement}
              placeholder="Message..."
              placeholderTextColor="#94A3B8"
              multiline
              style={[inputStyle, { flex: 1, minHeight: 70, textAlignVertical: 'top' }]}
            />
            <TouchableOpacity
              accessibilityLabel="Send announcement"
              style={[styles.sendButton, sending && { opacity: 0.6 }]}
              onPress={handleSendAnnouncement}
              disabled={sending}
            >
              {sending ? <ActivityIndicator size="small" color="#fff" /> : <MaterialIcons name="send" size={20} color="#fff" />}
            </TouchableOpacity>
          </View>
          {sentAnnouncements.length ? (
            <Text style={[styles.listTitle, { color: mutedColor }]}>Recently sent</Text>
          ) : null}
          {sentAnnouncements.map((msg) => (
            <View key={msg.id} style={styles.announcementBubble}>
              <Text style={[styles.announcementText, { fontWeight: '700' }]}>{msg.title}</Text>
              <Text style={styles.announcementText}>{msg.content}</Text>
              <Text style={styles.announcementDate}>{new Date(msg.created_at).toLocaleString()}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  heading: { fontSize: 24, fontWeight: '800', marginBottom: 20, textAlign: 'center' },
  errorBox: { marginBottom: 12, padding: 12, borderRadius: 10, backgroundColor: '#FEE2E2' },
  errorText: { color: '#B91C1C', textAlign: 'center' },
  section: {
    marginBottom: 20, borderRadius: 16, borderWidth: 1, padding: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 12, gap: 8 },
  subheading: { fontSize: 18, fontWeight: '700' },
  teacherCard: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1 },
  teacherRow: { paddingVertical: 10, borderBottomWidth: 1 },
  teacherName: { fontSize: 16, fontWeight: '600' },
  teacherTsc: { fontSize: 13, marginTop: 2 },
  roleBadge: { backgroundColor: '#dbeafe', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20 },
  roleText: { color: '#1d4ed8', fontWeight: '600', fontSize: 13 },
  removeButton: { marginLeft: 8, padding: 4, minWidth: 30, alignItems: 'center' },
  emptyText: { fontStyle: 'italic', textAlign: 'center', paddingVertical: 12 },
  hint: { fontSize: 13 },
  listTitle: { fontSize: 13, fontWeight: '700', marginTop: 16, marginBottom: 4, textTransform: 'uppercase' },
  assignRow: { flexDirection: 'row', gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'flex-start' },
  pickerWrapper: { flex: 1, minWidth: 140, minHeight: 50, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, justifyContent: 'center', overflow: 'hidden' },
  picker: { minHeight: 50, width: '100%' },
  assignButton: {
    backgroundColor: '#037f8c', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10,
    justifyContent: 'center', minWidth: 80, minHeight: 50, alignItems: 'center',
  },
  assignButtonText: { color: '#fff', fontWeight: '600' },
  announcementRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 8 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 15 },
  sendButton: { backgroundColor: '#037f8c', width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  announcementBubble: { backgroundColor: '#dbeafe', padding: 12, borderRadius: 12, marginTop: 10, alignSelf: 'stretch' },
  announcementText: { color: '#1e3a8a', fontSize: 14 },
  announcementDate: { color: '#475569', fontSize: 12, marginTop: 4 },
});

export default StaffManagement;
