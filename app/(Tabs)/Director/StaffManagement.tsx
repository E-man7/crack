// StaffManagement.jsx
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Picker } from '@react-native-picker/picker';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import supabase from '../../supabase';
import { getCurrentUserSchoolId } from '../../../utils/schoolFilter';
import { useTheme } from '../../ThemeContext';
import Screen from '../../../components/layout/Screen';

type Teacher = {
  id: number;
  name: string;
  tsc_number: string;
  role?: string;
  role_id?: string;
};

const StaffManagement = () => {
  const { isDarkMode } = useTheme();
  const [teachersWithRoles, setTeachersWithRoles] = useState<Teacher[]>([]);
  const [teachersWithoutRoles, setTeachersWithoutRoles] = useState<Teacher[]>([]);
  const [nonTeachingAdmins, setNonTeachingAdmins] = useState<{ name: string; role: string }[]>([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [selectedTeacher, setSelectedTeacher] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<string>('');
  const [announcement, setAnnouncement] = useState('');
  const [sentAnnouncements, setSentAnnouncements] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [assigning, setAssigning] = useState(false);

  const bgColor = isDarkMode ? '#1E293B' : '#FFFFFF';
  const borderColor = isDarkMode ? '#334155' : '#E2E8F0';
  const textColor = isDarkMode ? '#E2E8F0' : '#1E293B';

  const fetchStaffData = useCallback(async () => {
    try {
      const schoolId = await getCurrentUserSchoolId();
      if (!schoolId) throw new Error('No school assigned');

      // Fetch all teachers
      const { data: allTeachersData, error: teachersError } = await supabase
        .from('teachers')
        .select('id, name, tsc_number')
        .eq('school_id', schoolId);

      if (teachersError) throw teachersError;
      const safeTeachers = Array.isArray(allTeachersData) ? allTeachersData : [];
      const teacherTscSet = new Set(safeTeachers.map(t => t.tsc_number));

      // Fetch all admin roles
      const { data: rolesData, error: rolesError } = await supabase
        .from('admin_roles')
        .select('id, name, teacher_tsc_number, role')
        .eq('school_id', schoolId);

      if (rolesError) throw rolesError;
      const safeRoles = Array.isArray(rolesData) ? rolesData : [];

      // 1. Teachers WITH roles
      const teachersWithRolesList: Teacher[] = [];
      const teachersWithoutRolesList: Teacher[] = [];

      safeTeachers.forEach(teacher => {
        const assignedRole = safeRoles.find(r => r.teacher_tsc_number === teacher.tsc_number);
        if (assignedRole) {
          teachersWithRolesList.push({
            id: teacher.id,
            name: teacher.name || 'Unnamed',
            tsc_number: teacher.tsc_number,
            role: assignedRole.role || assignedRole.name || '—',
            role_id: assignedRole.id,
          });
        } else {
          teachersWithoutRolesList.push({
            id: teacher.id,
            name: teacher.name || 'Unnamed',
            tsc_number: teacher.tsc_number,
          });
        }
      });

      // 2. Non-teaching admins: roles with no matching teacher
      const nonTeaching = safeRoles
        .filter(role => !role.teacher_tsc_number || !teacherTscSet.has(role.teacher_tsc_number))
        .map(role => ({
          name: role.name || 'Unnamed Admin',
          role: role.role || role.name || '—',
        }));

      setTeachersWithRoles(teachersWithRolesList);
      setTeachersWithoutRoles(teachersWithoutRolesList);
      setNonTeachingAdmins(nonTeaching);

      // Set available roles for assignment (hardcoded list)
      const hardcodedRoles = [
        'Class Teacher',
        'Exam Officer',
        'Transport Manager',
        'Discipline Master',
        'Head of Department',
        'Sports Coordinator',
      ].map((name, i) => ({ id: i.toString(), name }));
      setRoles(hardcodedRoles);

    } catch (err) {
      console.error('Staff fetch error:', err);
      Alert.alert('Error', 'Failed to load staff data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStaffData();
  }, [fetchStaffData]);

  const handleAssignRole = async () => {
    if (!selectedTeacher || !selectedRole) {
      Alert.alert('Missing Info', 'Please select a teacher and a role');
      return;
    }

    setAssigning(true);
    try {
      const teacher = teachersWithoutRoles.find(t => t.tsc_number === selectedTeacher);
      if (!teacher) return;

      const selectedRoleObj = roles.find(r => r.id === selectedRole);
      if (!selectedRoleObj) return;

      const { error } = await supabase
        .from('admin_roles')
        .insert({
          school_id: await getCurrentUserSchoolId(),
          teacher_tsc_number: teacher.tsc_number,
          role: selectedRoleObj.name,
          name: selectedRoleObj.name,
        });

      if (error) throw error;

      Alert.alert('Success', 'Role assigned successfully');
      fetchStaffData(); // refresh
      setSelectedTeacher(null);
      setSelectedRole('');
    } catch (err) {
      console.error('Assign role error:', err);
      Alert.alert('Error', 'Failed to assign role');
    } finally {
      setAssigning(false);
    }
  };

  const handleSendAnnouncement = () => {
    if (announcement.trim()) {
      setSentAnnouncements(msgs => [...msgs, announcement]);
      setAnnouncement('');
    }
  };

  if (loading) {
    return (
      <Screen maxWidth={900}>
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#1976d2" />
        <Text style={{ marginTop: 12, color: textColor }}>Loading staff...</Text>
      </View>
      </Screen>
    );
  }

  return (
    <Screen maxWidth={900} background={isDarkMode ? '#0f172a' : '#f8fafc'} keyboard>
    <ScrollView style={[styles.container, { backgroundColor: isDarkMode ? '#0f172a' : '#f8fafc' }]}>
      <Text style={[styles.heading, { color: isDarkMode ? '#93C5FD' : '#1976d2' }]}>Staff Management</Text>

      {/* Teachers WITH Roles */}
      <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.subheading, { color: textColor }]}>Staff with Assigned Roles</Text>
          <MaterialIcons name="admin-panel-settings" size={20} color="#1976d2" />
        </View>
        {teachersWithRoles.length > 0 ? (
          teachersWithRoles.map(teacher => (
            <View key={teacher.tsc_number} style={styles.teacherCard}>
              <View>
                <Text style={[styles.teacherName, { color: textColor }]}>{teacher.name}</Text>
                <Text style={styles.teacherTsc}>TSC: {teacher.tsc_number}</Text>
              </View>
              <View style={styles.roleBadge}>
                <Text style={styles.roleText}>{teacher.role}</Text>
              </View>
            </View>
          ))
        ) : (
          <Text style={[styles.emptyText, { color: isDarkMode ? '#94A3B8' : '#64748B' }]}>
            No staff with roles yet.
          </Text>
        )}
      </View>

      {/* Non-Teaching Admins */}
      {nonTeachingAdmins.length > 0 && (
        <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.subheading, { color: textColor }]}>Non-Teaching Admins</Text>
            <MaterialIcons name="supervisor-account" size={20} color="#8B5CF6" />
          </View>
          {nonTeachingAdmins.map((admin, idx) => (
            <View key={idx} style={styles.teacherCard}>
              <View>
                <Text style={[styles.teacherName, { color: textColor }]}>{admin.name}</Text>
                <Text style={styles.teacherTsc}>Role: {admin.role}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {/* Teachers WITHOUT Roles */}
      <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.subheading, { color: textColor }]}>Teachers Without Roles</Text>
          <MaterialIcons name="person-off" size={20} color="#EF4444" />
        </View>
        {teachersWithoutRoles.length > 0 ? (
          <>
            <View style={styles.assignRow}>
              <View style={styles.pickerWrapper}>
                <Picker
                  selectedValue={selectedTeacher}
                  onValueChange={setSelectedTeacher}
                  style={styles.picker}
                  dropdownIconColor="#1976d2"
                >
                  <Picker.Item label="Select Teacher" value="" />
                  {teachersWithoutRoles.map(t => (
                    <Picker.Item key={t.tsc_number} label={t.name} value={t.tsc_number} />
                  ))}
                </Picker>
              </View>
              <View style={styles.pickerWrapper}>
                <Picker
                  selectedValue={selectedRole}
                  onValueChange={setSelectedRole}
                  style={styles.picker}
                  dropdownIconColor="#1976d2"
                >
                  <Picker.Item label="Select Role" value="" />
                  <Picker.Item label="Class Teacher" value="class_teacher" />
                  <Picker.Item label="Exam Officer" value="exam_officer" />
                  <Picker.Item label="Transport Manager" value="transport_manager" />
                  <Picker.Item label="Discipline Master" value="discipline_master" />
                  <Picker.Item label="Head of Department" value="hod" />
                  <Picker.Item label="Sports Coordinator" value="sports_coordinator" />
                </Picker>
              </View>
              <TouchableOpacity
                style={[styles.assignButton, assigning && { opacity: 0.6 }]}
                onPress={handleAssignRole}
                disabled={assigning}
              >
                {assigning ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.assignButtonText}>Assign</Text>
                )}
              </TouchableOpacity>
            </View>

            {/* Improved teacher list with full visibility */}
            <View style={styles.teacherList}>
              {teachersWithoutRoles.map(teacher => (
                <View key={teacher.tsc_number} style={styles.teacherRow}>
                  <View style={styles.teacherInfo}>
                    <Text
                      style={[styles.teacherName, { color: textColor }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                    >
                      {teacher.name}
                    </Text>
                    <Text
                      style={styles.teacherTsc}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                    >
                      TSC: {teacher.tsc_number}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </>
        ) : (
          <Text style={[styles.emptyText, { color: isDarkMode ? '#94A3B8' : '#64748B' }]}>
            All teachers have roles assigned.
          </Text>
        )}
      </View>

      {/* Announcements */}
      <View style={[styles.section, { backgroundColor: bgColor, borderColor }]}>
        <Text style={[styles.subheading, { color: textColor }]}>Send Announcement</Text>
        <View style={styles.announcementRow}>
          <TextInput
            value={announcement}
            onChangeText={setAnnouncement}
            placeholder="Type announcement..."
            placeholderTextColor={isDarkMode ? '#94A3B8' : '#94A3B8'}
            style={[styles.input, { color: textColor, backgroundColor: isDarkMode ? '#334155' : '#F8FAFC' }]}
          />
          <TouchableOpacity style={styles.sendButton} onPress={handleSendAnnouncement}>
            <MaterialIcons name="send" size={20} color="#fff" />
          </TouchableOpacity>
        </View>
        {sentAnnouncements.map((msg, idx) => (
          <View key={idx} style={styles.announcementBubble}>
            <Text style={styles.announcementText}>{msg}</Text>
          </View>
        ))}
      </View>
    </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  heading: {
    fontSize: 24,
    fontWeight: '800',
    marginBottom: 20,
    textAlign: 'center',
  },
  section: {
    marginBottom: 20,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 8,
  },
  subheading: {
    fontSize: 18,
    fontWeight: '700',
  },
  teacherCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  teacherList: {
    marginTop: 12,
  },
  teacherRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  teacherInfo: {
    flex: 1,
    paddingRight: 8,
  },
  teacherName: {
    fontSize: 16,
    fontWeight: '600',
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  teacherTsc: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 2,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  roleBadge: {
    backgroundColor: '#dbeafe',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
  },
  roleText: {
    color: '#1d4ed8',
    fontWeight: '600',
    fontSize: 13,
  },
  emptyText: {
    fontStyle: 'italic',
    textAlign: 'center',
    paddingVertical: 12,
  },
  assignRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
    flexWrap: 'wrap',
    alignItems: 'flex-start',
  },
  pickerWrapper: {
    flex: 1,
    minWidth: 140,
    minHeight: 50,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
  },
  picker: {
    minHeight: 50,
    width: '100%',
  },
  assignButton: {
    backgroundColor: '#1976d2',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 10,
    justifyContent: 'center',
    minWidth: 80,
    minHeight: 50,
    alignItems: 'center',
  },
  announcementRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
  },
  sendButton: {
    backgroundColor: '#1976d2',
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  announcementBubble: {
    backgroundColor: '#dbeafe',
    padding: 12,
    borderRadius: 12,
    marginTop: 10,
    alignSelf: 'flex-start',
    maxWidth: '90%',
  },
  announcementText: {
    color: '#1e3a8a',
    fontSize: 14,
  },
});

export default StaffManagement;