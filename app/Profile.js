// Student profile: identity (read-only), school info, emergency contacts and
// account settings.
//
// Emergency contacts live in the `parents` table, one row per contact. Some of
// those rows are parent *accounts* (they carry the parent's name/school/login
// email); students may add their own contact rows too. Removing a contact
// therefore only deletes rows the student could have created, and clears the
// emergency fields on account rows. Only contact columns are ever selected, so
// account data such as password_hash never reaches this screen.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Image,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Pressable,
  Modal,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Linking,
  RefreshControl,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from './ThemeContext';
import supabase from './supabase';
import { signOutOfApp } from './utils/signOut';
import profileUpload from './profileUpload';
import Screen from '../components/layout/Screen';
import AppSettings from '../components/settings/AppSettings';
import { notify, confirmAsync, initials } from '../utils/classroom';
import { unregisterPushNotifications } from '../utils/pushNotifications';

const RELATIONSHIPS = ['Father', 'Mother', 'Guardian', 'Sibling', 'Grandparent', 'Other'];

const CONTACT_FIELDS = [
  'id',
  'name',
  'grade',
  'school',
  'email',
  'emergency_contact_full_name',
  'emergency_contact_relationship',
  'emergency_contact_phone_number',
  'emergency_contact_alternate_phone',
  'emergency_contact_is_primary',
].join(', ');

const EMPTY_FORM = {
  fullName: '',
  relationship: '',
  phone: '',
  altPhone: '',
  email: '',
  isPrimary: false,
};

// A parents row that belongs to a parent account (created by the school or at
// sign-up) rather than one the student added just to hold a contact.
const isAccountRow = (row) => !!(row.name || row.grade || row.school);

const hasContact = (row) => !!(row.emergency_contact_full_name || row.emergency_contact_phone_number);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ---------------------------------------------------------------------------
// Phone numbers
// ---------------------------------------------------------------------------

/** Normalise to E.164-ish digits with a leading +. Kenyan local numbers (07…, 01…) get +254. */
function normalisePhone(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('254')) return `+${digits}`;
  if (/^0[17]\d{8}$/.test(digits)) return `+254${digits.slice(1)}`;
  if (/^[17]\d{8}$/.test(digits)) return `+254${digits}`;
  return `+${digits}`;
}

/** Kenyan numbers must be +254 7xx/1xx xxx xxx; others just need a plausible length. */
function isValidPhone(normalised) {
  const digits = normalised.replace(/\D/g, '');
  if (digits.startsWith('254')) return /^254[17]\d{8}$/.test(digits);
  // Country codes never start with 0, so "+08…" is a mistyped local number.
  return /^[1-9]\d{7,14}$/.test(digits);
}

function displayPhone(normalised) {
  const m = /^\+254(\d{3})(\d{3})(\d{3})$/.exec(normalised || '');
  return m ? `+254 ${m[1]} ${m[2]} ${m[3]}` : normalised;
}

const settle = (promise) =>
  promise.then(value => ({ value }), error => {
    console.error('Profile section failed:', error?.message || error);
    return { error: true };
  });

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const Profile = ({ navigation }) => {
  const { isDarkMode } = useTheme();
  const c = useMemo(() => palette(isDarkMode), [isDarkMode]);
  const styles = useMemo(() => getStyles(c), [c]);

  const [user, setUser] = useState(null);
  const [student, setStudent] = useState(null);
  const [schoolName, setSchoolName] = useState({});
  const [classTeacher, setClassTeacher] = useState({});
  const [contacts, setContacts] = useState({});
  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestRef = useRef(0);

  // Avatar sheet
  const [avatarSheet, setAvatarSheet] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  // Contact sheet: null when closed, otherwise { row | null }
  const [contactSheet, setContactSheet] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [savingContact, setSavingContact] = useState(false);

  // Account sheets: 'email' | 'password' | null
  const [accountSheet, setAccountSheet] = useState(null);
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [accountError, setAccountError] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);

  // --- Loading ------------------------------------------------------------------

  const fetchContacts = useCallback(async (admNo) => {
    const { data, error } = await supabase
      .from('parents')
      .select(CONTACT_FIELDS)
      .eq('adm_no', admNo)
      .order('emergency_contact_is_primary', { ascending: false })
      .order('id', { ascending: true });
    if (error) throw error;
    return (data || []).filter(hasContact);
  }, []);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    try {
      const { data: { user: authUser }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!authUser) throw new Error('You are not signed in.');
      const admNo = authUser.user_metadata?.adm_no;
      if (!admNo) throw new Error('Your account has no admission number. Please contact the school office.');

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('name, class, adm_no, school_id, profile_image, pickup_point, drop_off_point')
        .eq('adm_no', admNo)
        .single();
      if (studentError) throw studentError;

      const [contactsRes, schoolRes, teacherRes] = await Promise.all([
        settle(fetchContacts(admNo)),
        settle(
          studentData.school_id
            ? supabase.from('schools').select('school_name').eq('id', studentData.school_id).maybeSingle()
              .then(({ data, error }) => { if (error) throw error; return data?.school_name || ''; })
            : Promise.resolve(''),
        ),
        settle(
          studentData.school_id && studentData.class
            ? supabase
              .from('teachers')
              .select('name')
              .eq('school_id', studentData.school_id)
              .eq('class_teacher', studentData.class)
              .limit(1)
              .then(({ data, error }) => { if (error) throw error; return data?.[0]?.name || ''; })
            : Promise.resolve(''),
        ),
      ]);
      if (requestId !== requestRef.current) return;

      setUser(authUser);
      setStudent(studentData);
      setContacts(contactsRes);
      setSchoolName(schoolRes);
      setClassTeacher(teacherRes);
      setFatalError(null);
    } catch (error) {
      if (requestId !== requestRef.current) return;
      console.error('Error loading profile:', error?.message || error);
      setFatalError(/admission number|not signed in/i.test(error?.message || '')
        ? error.message
        : "We couldn't load your profile.");
    }
  }, [fetchContacts]);

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const retry = useCallback(async () => {
    setLoading(true);
    await load();
    setLoading(false);
  }, [load]);

  const reloadContacts = async () => {
    setContacts(await settle(fetchContacts(student.adm_no)));
  };

  // --- Avatar -----------------------------------------------------------------------

  const openAvatarSheet = async () => {
    setAvatarSheet(true);
    if (avatars.length) return;
    setLoadingAvatars(true);
    try {
      const { data, error } = await supabase.storage
        .from('avatars')
        .list('students', { limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw error;
      setAvatars(
        (data || [])
          .filter(f => f.name && !f.name.startsWith('.'))
          .map(f => ({
            name: f.name,
            uri: supabase.storage.from('avatars').getPublicUrl(`students/${f.name}`).data.publicUrl,
          })),
      );
    } catch (error) {
      console.error('Error fetching avatars:', error);
    } finally {
      setLoadingAvatars(false);
    }
  };

  // students.profile_image is what every student/parent screen shows.
  const saveProfileImage = async (url) => {
    const { data, error } = await supabase
      .from('students')
      .update({ profile_image: url })
      .eq('adm_no', student.adm_no)
      .select('adm_no');
    if (error) throw error;
    if (!data?.length) throw new Error('You are not allowed to change this profile picture.');
    setStudent(s => ({ ...s, profile_image: url }));
    setAvatarSheet(false);
  };

  const chooseAvatar = async (uri) => {
    if (savingAvatar) return;
    setSavingAvatar(true);
    try {
      await saveProfileImage(uri);
    } catch (error) {
      notify('Error', `Couldn't update your avatar: ${error?.message || 'unknown error'}`);
    } finally {
      setSavingAvatar(false);
    }
  };

  const uploadPhoto = async (source) => {
    if (savingAvatar) return;
    setSavingAvatar(true);
    try {
      const result = await profileUpload.uploadWithBlob(student.adm_no, source);
      if (result.canceled) return;
      if (!result.success) throw new Error(result.error);
      await saveProfileImage(result.publicUrl);
    } catch (error) {
      notify('Error', `Couldn't upload your photo: ${error?.message || 'unknown error'}`);
    } finally {
      setSavingAvatar(false);
    }
  };

  // --- Emergency contacts ---------------------------------------------------------

  const contactRows = contacts.value || [];

  const openContactSheet = (row = null) => {
    setForm(row ? {
      fullName: row.emergency_contact_full_name || '',
      relationship: row.emergency_contact_relationship || '',
      phone: row.emergency_contact_phone_number || '',
      altPhone: row.emergency_contact_alternate_phone || '',
      email: row.email || '',
      isPrimary: !!row.emergency_contact_is_primary,
    } : { ...EMPTY_FORM, isPrimary: contactRows.length === 0 });
    setFormErrors({});
    setContactSheet({ row });
  };

  const validateContact = () => {
    const errors = {};
    const phone = normalisePhone(form.phone);
    const altPhone = normalisePhone(form.altPhone);
    if (!form.fullName.trim()) errors.fullName = 'Enter the contact’s full name.';
    if (!form.relationship) errors.relationship = 'Choose a relationship.';
    if (!phone) errors.phone = 'Enter a phone number.';
    else if (!isValidPhone(phone)) errors.phone = 'Enter a valid number, e.g. 0712 345 678 or +254 712 345 678.';
    if (altPhone && !isValidPhone(altPhone)) errors.altPhone = 'Enter a valid alternate number.';
    if (altPhone && altPhone === phone) errors.altPhone = 'Alternate number is the same as the main number.';
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) errors.email = 'Enter a valid email address.';
    setFormErrors(errors);
    return Object.keys(errors).length ? null : { phone, altPhone };
  };

  const saveContact = async () => {
    const valid = validateContact();
    if (!valid || !contactSheet) return;
    const { row } = contactSheet;
    const admNo = student.adm_no;
    setSavingContact(true);
    try {
      const fields = {
        emergency_contact_full_name: form.fullName.trim(),
        emergency_contact_relationship: form.relationship,
        emergency_contact_phone_number: valid.phone,
        emergency_contact_alternate_phone: valid.altPhone || null,
        emergency_contact_is_primary: form.isPrimary,
      };
      // Never touch the login email of a parent account.
      if (!row || !isAccountRow(row)) fields.email = form.email.trim() || null;

      let savedId = row?.id;
      if (row) {
        const { error } = await supabase.from('parents').update(fields).eq('id', row.id).eq('adm_no', admNo);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from('parents').insert({ adm_no: admNo, ...fields }).select('id').single();
        if (error) throw error;
        savedId = data.id;
      }

      // Only one primary contact at a time.
      if (form.isPrimary) {
        const { error } = await supabase
          .from('parents')
          .update({ emergency_contact_is_primary: false })
          .eq('adm_no', admNo)
          .neq('id', savedId);
        if (error) console.warn('Could not clear other primary contacts:', error.message);
      }

      setContactSheet(null);
      await reloadContacts();
    } catch (error) {
      console.error('Error saving contact:', error);
      notify('Error', `Couldn't save the contact: ${error?.message || 'unknown error'}`);
    } finally {
      setSavingContact(false);
    }
  };

  const removeContact = async (row) => {
    const ok = await confirmAsync(
      'Remove contact',
      `Remove ${row.emergency_contact_full_name || 'this contact'} from your emergency contacts?`,
      'Remove',
      true,
    );
    if (!ok) return;
    try {
      const admNo = student.adm_no;
      const query = isAccountRow(row)
        // Keep the parent's account; just clear the contact details on it.
        ? supabase.from('parents').update({
          emergency_contact_full_name: null,
          emergency_contact_relationship: null,
          emergency_contact_phone_number: null,
          emergency_contact_alternate_phone: null,
          emergency_contact_is_primary: false,
        })
        : supabase.from('parents').delete();
      const { error } = await query.eq('id', row.id).eq('adm_no', admNo);
      if (error) throw error;

      // Promote another contact if the primary one was removed.
      const remaining = contactRows.filter(r => r.id !== row.id);
      if (row.emergency_contact_is_primary && remaining.length) {
        await supabase.from('parents').update({ emergency_contact_is_primary: true })
          .eq('id', remaining[0].id).eq('adm_no', admNo);
      }
      await reloadContacts();
    } catch (error) {
      console.error('Error removing contact:', error);
      notify('Error', `Couldn't remove the contact: ${error?.message || 'unknown error'}`);
    }
  };

  const call = async (phone) => {
    try {
      await Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
    } catch {
      notify('Calling not available', phone);
    }
  };

  // --- Account ------------------------------------------------------------------------

  const openAccountSheet = (kind) => {
    setAccountError('');
    setNewEmail('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setAccountSheet(kind);
  };

  const saveEmail = async () => {
    const value = newEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) return setAccountError('Enter a valid email address.');
    if (value === (user?.email || '').toLowerCase()) return setAccountError('That is already your email address.');
    setSavingAccount(true);
    try {
      const { error } = await supabase.auth.updateUser({ email: value });
      if (error) throw error;
      setAccountSheet(null);
      notify(
        'Confirm your new email',
        `We sent a confirmation link to ${value}. Your email changes once you open that link.`,
      );
    } catch (error) {
      setAccountError(error?.message || "Couldn't change your email.");
    } finally {
      setSavingAccount(false);
    }
  };

  const savePassword = async () => {
    if (!currentPassword) return setAccountError('Enter your current password.');
    if (newPassword.length < 8) return setAccountError('New password must be at least 8 characters.');
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return setAccountError('Use both letters and numbers in your new password.');
    }
    if (newPassword !== confirmPassword) return setAccountError('New passwords do not match.');
    if (newPassword === currentPassword) return setAccountError('New password must be different from the current one.');
    if (!user?.email) return setAccountError('Your account has no email, so the password must be reset by the school office.');
    setSavingAccount(true);
    try {
      // Re-check the current password before changing it.
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: currentPassword,
      });
      if (verifyError) throw new Error('Your current password is incorrect.');
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setAccountSheet(null);
      notify('Password changed', 'Use your new password next time you sign in.');
    } catch (error) {
      setAccountError(error?.message || "Couldn't change your password.");
    } finally {
      setSavingAccount(false);
    }
  };

  const signOut = async () => {
    const ok = await confirmAsync('Sign out', 'Are you sure you want to sign out?', 'Sign out', true);
    if (!ok) return;
    await unregisterPushNotifications();
    await signOutOfApp();
    if (Platform.OS === 'web') window.location.reload();
    else navigation.replace('SignIn');
  };

  // --- Screen states --------------------------------------------------------------------

  const wrap = (children) => (
    <Screen maxWidth={900} background={c.gradient[0]} topColor={c.gradient[0]}>
      <LinearGradient colors={c.gradient} style={styles.fill}>{children}</LinearGradient>
    </Screen>
  );

  if (loading) {
    return wrap(
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#FFFFFF" />
      </View>,
    );
  }

  if (fatalError || !student) {
    return wrap(
      <View style={styles.center}>
        <Icon name="account-alert-outline" size={48} color="#FFFFFF" />
        <Text style={styles.centerText}>{fatalError || "We couldn't load your profile."}</Text>
        <Pressable onPress={retry} style={styles.primaryButton} accessibilityRole="button">
          <Text style={styles.primaryButtonText}>Try again</Text>
        </Pressable>
      </View>,
    );
  }

  // --- Pieces -----------------------------------------------------------------------------

  const infoRow = (icon, label, value) => (
    <View style={styles.infoRow} key={label}>
      <Icon name={icon} size={20} color={c.accent} />
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue} numberOfLines={2}>{value}</Text>
    </View>
  );

  const iconButton = (icon, label, onPress, color = c.accent) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, pressed && { opacity: 0.5 }]}
    >
      <Icon name={icon} size={22} color={color} />
    </Pressable>
  );

  const sheet = (visible, onClose, title, children) => (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.sheetBackdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>{title}</Text>
            {iconButton('close', 'Close', onClose, c.muted)}
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 8 }}>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );

  const field = ({ label, value, onChangeText, error, hint, ...inputProps }) => (
    <View key={label}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        style={[styles.input, error && { borderColor: c.danger }, inputProps.editable === false && styles.inputDisabled]}
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        {...inputProps}
      />
      {error ? <Text style={styles.fieldError}>{error}</Text> : hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );

  const editingRow = contactSheet?.row;
  const emailLocked = !!editingRow && isAccountRow(editingRow);

  // --- Render -------------------------------------------------------------------------------

  return wrap(
    <>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FFFFFF" />}
      >
        {/* 1. Identity (read-only) */}
        <View style={styles.card}>
          <View style={styles.identity}>
            <Pressable
              onPress={openAvatarSheet}
              accessibilityRole="button"
              accessibilityLabel="Change profile picture"
              style={styles.avatarWrap}
            >
              {student.profile_image ? (
                <Image source={{ uri: student.profile_image }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarFallback]}>
                  <Text style={styles.avatarInitials}>{initials(student.name)}</Text>
                </View>
              )}
              <View style={styles.avatarBadge}>
                <Icon name="pencil" size={14} color={c.accent} />
              </View>
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={2}>{student.name}</Text>
              <Text style={styles.subtle}>Class {student.class || '—'} · ADM {student.adm_no}</Text>
              {schoolName.value ? <Text style={styles.subtle} numberOfLines={2}>{schoolName.value}</Text> : null}
            </View>
          </View>
          <Text style={styles.footnote}>
            Your name and class are managed by the school. Contact the school office if anything is wrong.
          </Text>
        </View>

        {/* 2. School info */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>School</Text>
          {infoRow('account-tie', 'Class teacher',
            classTeacher.error ? 'Unavailable' : classTeacher.value || 'Not assigned')}
          {infoRow('home-export-outline', 'Pickup point', student.pickup_point || 'Not set')}
          {infoRow('home-import-outline', 'Drop-off point', student.drop_off_point || 'Not set')}
          {Platform.OS !== 'web' ? (
            <Pressable
              onPress={() => navigation.navigate('TripMonitor')}
              accessibilityRole="button"
              style={({ pressed }) => [styles.settingRow, { borderBottomWidth: 0, minHeight: 44 }, pressed && { opacity: 0.6 }]}
            >
              <Icon name="map-marker-radius" size={20} color={c.accent} />
              <Text style={[styles.settingTitle, { flex: 1, color: c.accent }]}>
                {student.pickup_point || student.drop_off_point ? 'Change pickup & drop-off points' : 'Set pickup & drop-off points'}
              </Text>
              <Icon name="chevron-right" size={22} color={c.muted} />
            </Pressable>
          ) : null}
        </View>

        {/* 3. Emergency contacts */}
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { marginBottom: 0 }]}>Emergency contacts</Text>
            <Pressable
              onPress={() => openContactSheet()}
              accessibilityRole="button"
              style={({ pressed }) => [styles.addButton, pressed && { opacity: 0.7 }]}
            >
              <Icon name="plus" size={18} color="#FFFFFF" />
              <Text style={styles.addButtonText}>Add</Text>
            </Pressable>
          </View>

          {contacts.error ? (
            <Text style={styles.muted}>Couldn't load your contacts. Pull down to try again.</Text>
          ) : contactRows.length === 0 ? (
            <Text style={styles.muted}>
              No emergency contacts yet. Add at least one so the school can reach your family.
            </Text>
          ) : (
            contactRows.map((row, i) => (
              <View key={String(row.id)} style={[styles.contact, i === contactRows.length - 1 && { borderBottomWidth: 0 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={styles.contactTitleRow}>
                    <Text style={styles.contactName} numberOfLines={1}>{row.emergency_contact_full_name || 'Unnamed'}</Text>
                    {row.emergency_contact_is_primary ? (
                      <View style={styles.primaryBadge}><Text style={styles.primaryBadgeText}>PRIMARY</Text></View>
                    ) : null}
                  </View>
                  <Text style={styles.subtleDark}>{row.emergency_contact_relationship || 'Contact'}</Text>
                  {row.emergency_contact_phone_number ? (
                    <Text style={styles.contactLine}>{displayPhone(row.emergency_contact_phone_number)}</Text>
                  ) : null}
                  {row.emergency_contact_alternate_phone ? (
                    <Text style={styles.contactLineMuted}>Alt: {displayPhone(row.emergency_contact_alternate_phone)}</Text>
                  ) : null}
                  {row.email ? <Text style={styles.contactLineMuted} numberOfLines={1}>{row.email}</Text> : null}
                </View>
                <View style={styles.contactActions}>
                  {row.emergency_contact_phone_number
                    ? iconButton('phone', `Call ${row.emergency_contact_full_name}`, () => call(row.emergency_contact_phone_number))
                    : null}
                  {iconButton('pencil', `Edit ${row.emergency_contact_full_name}`, () => openContactSheet(row))}
                  {iconButton('trash-can-outline', `Remove ${row.emergency_contact_full_name}`, () => removeContact(row), c.danger)}
                </View>
              </View>
            ))
          )}
        </View>

        {/* 4. Account */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Account</Text>
          <Pressable
            onPress={() => openAccountSheet('email')}
            accessibilityRole="button"
            accessibilityLabel="Change email"
            style={({ pressed }) => [styles.settingRow, pressed && { opacity: 0.6 }]}
          >
            <Icon name="email-outline" size={20} color={c.accent} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.settingTitle}>Email</Text>
              <Text style={styles.subtleDark} numberOfLines={1}>{user?.email || 'Not set'}</Text>
            </View>
            <Icon name="chevron-right" size={22} color={c.muted} />
          </Pressable>
          <Pressable
            onPress={() => openAccountSheet('password')}
            accessibilityRole="button"
            accessibilityLabel="Change password"
            style={({ pressed }) => [styles.settingRow, { borderBottomWidth: 0 }, pressed && { opacity: 0.6 }]}
          >
            <Icon name="lock-outline" size={20} color={c.accent} />
            <View style={{ flex: 1 }}>
              <Text style={styles.settingTitle}>Password</Text>
              <Text style={styles.subtleDark}>Change your password</Text>
            </View>
            <Icon name="chevron-right" size={22} color={c.muted} />
          </Pressable>
        </View>

        {/* Language + data saver */}
        <AppSettings />

        {/* 5. Sign out */}
        <Pressable
          onPress={signOut}
          accessibilityRole="button"
          style={({ pressed }) => [styles.signOut, pressed && { opacity: 0.8 }]}
        >
          <Icon name="logout" size={20} color={c.danger} />
          <Text style={styles.signOutText}>Sign out</Text>
        </Pressable>
      </ScrollView>

      {/* Avatar sheet */}
      {sheet(avatarSheet, () => setAvatarSheet(false), 'Profile picture', (
        <>
          <View style={styles.photoActions}>
            <Pressable
              onPress={() => uploadPhoto('gallery')}
              disabled={savingAvatar}
              accessibilityRole="button"
              style={({ pressed }) => [styles.primaryButton, styles.photoAction, (pressed || savingAvatar) && { opacity: 0.7 }]}
            >
              <Icon name="image-multiple" size={20} color="#FFFFFF" />
              <Text style={styles.primaryButtonText}>Choose from gallery</Text>
            </Pressable>
            {Platform.OS !== 'web' ? (
              <Pressable
                onPress={() => uploadPhoto('camera')}
                disabled={savingAvatar}
                accessibilityRole="button"
                style={({ pressed }) => [styles.secondaryButton, styles.photoAction, (pressed || savingAvatar) && { opacity: 0.7 }]}
              >
                <Icon name="camera" size={20} color={c.accent} />
                <Text style={styles.secondaryButtonText}>Take a photo</Text>
              </Pressable>
            ) : null}
          </View>
          {savingAvatar ? <ActivityIndicator color={c.accent} /> : null}
          <Text style={styles.muted}>Or pick an avatar</Text>
          {loadingAvatars ? (
            <ActivityIndicator style={{ marginVertical: 24 }} color={c.accent} />
          ) : avatars.length === 0 ? (
            <Text style={styles.muted}>No avatars available right now.</Text>
          ) : (
            <FlatList
              data={avatars}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyExtractor={item => item.name}
              contentContainerStyle={{ gap: 12, paddingVertical: 8 }}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => chooseAvatar(item.uri)}
                  disabled={savingAvatar}
                  accessibilityRole="button"
                  accessibilityLabel={`Avatar ${item.name}`}
                  style={({ pressed }) => [pressed && { opacity: 0.6 }]}
                >
                  <Image
                    source={{ uri: item.uri }}
                    style={[styles.avatarOption, student.profile_image === item.uri && { borderColor: c.good }]}
                  />
                </Pressable>
              )}
            />
          )}
        </>
      ))}

      {/* Contact sheet */}
      {sheet(!!contactSheet, () => setContactSheet(null), editingRow ? 'Edit contact' : 'Add emergency contact', (
        <>
          {field({
            label: 'Full name',
            value: form.fullName,
            onChangeText: t => setForm(f => ({ ...f, fullName: t })),
            error: formErrors.fullName,
            placeholder: 'e.g. Jane Wanjiru',
            autoCapitalize: 'words',
            textContentType: 'name',
          })}
          <View>
            <Text style={styles.fieldLabel}>Relationship</Text>
            <View style={styles.chips}>
              {RELATIONSHIPS.map(r => {
                const selected = form.relationship === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setForm(f => ({ ...f, relationship: r }))}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    style={[styles.chip, selected && styles.chipSelected]}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{r}</Text>
                  </Pressable>
                );
              })}
            </View>
            {formErrors.relationship ? <Text style={styles.fieldError}>{formErrors.relationship}</Text> : null}
          </View>
          {field({
            label: 'Phone number',
            value: form.phone,
            onChangeText: t => setForm(f => ({ ...f, phone: t })),
            error: formErrors.phone,
            hint: 'Kenyan numbers can start with 07 or 01. Use + for other countries.',
            placeholder: '0712 345 678',
            keyboardType: 'phone-pad',
            textContentType: 'telephoneNumber',
          })}
          {field({
            label: 'Alternate phone (optional)',
            value: form.altPhone,
            onChangeText: t => setForm(f => ({ ...f, altPhone: t })),
            error: formErrors.altPhone,
            placeholder: '0712 345 678',
            keyboardType: 'phone-pad',
          })}
          {field({
            label: 'Email (optional)',
            value: form.email,
            onChangeText: t => setForm(f => ({ ...f, email: t })),
            error: formErrors.email,
            hint: emailLocked ? "This is the parent's sign-in email and can't be changed here." : null,
            editable: !emailLocked,
            placeholder: 'name@example.com',
            keyboardType: 'email-address',
            autoCapitalize: 'none',
            autoCorrect: false,
          })}
          <Pressable
            onPress={() => setForm(f => ({ ...f, isPrimary: !f.isPrimary }))}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: form.isPrimary }}
            style={styles.checkboxRow}
          >
            <Icon name={form.isPrimary ? 'checkbox-marked' : 'checkbox-blank-outline'} size={24} color={c.accent} />
            <Text style={styles.checkboxText}>Primary contact (called first)</Text>
          </Pressable>
          <Pressable
            onPress={saveContact}
            disabled={savingContact}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, styles.sheetButton, (pressed || savingContact) && { opacity: 0.7 }]}
          >
            {savingContact
              ? <ActivityIndicator color="#FFFFFF" />
              : <Text style={styles.primaryButtonText}>{editingRow ? 'Save changes' : 'Add contact'}</Text>}
          </Pressable>
        </>
      ))}

      {/* Email sheet */}
      {sheet(accountSheet === 'email', () => setAccountSheet(null), 'Change email', (
        <>
          <Text style={styles.muted}>Current: {user?.email || 'Not set'}</Text>
          {field({
            label: 'New email',
            value: newEmail,
            onChangeText: t => { setNewEmail(t); setAccountError(''); },
            placeholder: 'name@example.com',
            keyboardType: 'email-address',
            autoCapitalize: 'none',
            autoCorrect: false,
            textContentType: 'emailAddress',
          })}
          <Text style={styles.fieldHint}>We'll send a confirmation link to the new address.</Text>
          {accountError ? <Text style={styles.fieldError}>{accountError}</Text> : null}
          <Pressable
            onPress={saveEmail}
            disabled={savingAccount}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, styles.sheetButton, (pressed || savingAccount) && { opacity: 0.7 }]}
          >
            {savingAccount ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Send confirmation</Text>}
          </Pressable>
        </>
      ))}

      {/* Password sheet */}
      {sheet(accountSheet === 'password', () => setAccountSheet(null), 'Change password', (
        <>
          {field({
            label: 'Current password',
            value: currentPassword,
            onChangeText: t => { setCurrentPassword(t); setAccountError(''); },
            secureTextEntry: !showPasswords,
            autoCapitalize: 'none',
            textContentType: 'password',
          })}
          {field({
            label: 'New password',
            value: newPassword,
            onChangeText: t => { setNewPassword(t); setAccountError(''); },
            secureTextEntry: !showPasswords,
            autoCapitalize: 'none',
            textContentType: 'newPassword',
            hint: 'At least 8 characters, with letters and numbers.',
          })}
          {field({
            label: 'Confirm new password',
            value: confirmPassword,
            onChangeText: t => { setConfirmPassword(t); setAccountError(''); },
            secureTextEntry: !showPasswords,
            autoCapitalize: 'none',
            textContentType: 'newPassword',
          })}
          <Pressable
            onPress={() => setShowPasswords(v => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: showPasswords }}
            style={styles.checkboxRow}
          >
            <Icon name={showPasswords ? 'checkbox-marked' : 'checkbox-blank-outline'} size={24} color={c.accent} />
            <Text style={styles.checkboxText}>Show passwords</Text>
          </Pressable>
          {accountError ? <Text style={styles.fieldError}>{accountError}</Text> : null}
          <Pressable
            onPress={savePassword}
            disabled={savingAccount}
            accessibilityRole="button"
            style={({ pressed }) => [styles.primaryButton, styles.sheetButton, (pressed || savingAccount) && { opacity: 0.7 }]}
          >
            {savingAccount ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Change password</Text>}
          </Pressable>
        </>
      ))}
    </>,
  );
};

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const palette = (dark) => ({
  // Same background gradient as the student Home and Fees screens.
  gradient: dark ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8'],
  card: dark ? '#23262F' : '#FFFFFF',
  inset: dark ? '#1C1F26' : '#F3F6F7',
  border: dark ? '#3A3F4B' : '#DDE3E7',
  text: dark ? '#F5F6FA' : '#1F2933',
  muted: dark ? '#A0A4AE' : '#5F6B76',
  accent: dark ? '#0984e3' : '#037f8c',
  good: dark ? '#4ADE80' : '#2E7D32',
  danger: dark ? '#FF6B6B' : '#C62828',
});

const getStyles = (c) => StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 },
  centerText: { color: '#FFFFFF', fontSize: 16, textAlign: 'center' },
  content: { padding: 16, paddingBottom: 40, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' },

  card: {
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 12 },
  cardTitle: { fontSize: 18, fontWeight: '800', color: c.text, marginBottom: 8 },
  muted: { fontSize: 14, color: c.muted, lineHeight: 20 },
  subtle: { fontSize: 14, color: c.muted, marginTop: 2 },
  subtleDark: { fontSize: 13, color: c.muted, marginTop: 1 },
  footnote: { fontSize: 12, color: c.muted, marginTop: 12, lineHeight: 17 },

  identity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatarWrap: { width: 76, height: 76 },
  avatar: { width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: c.accent },
  avatarFallback: { backgroundColor: c.accent, justifyContent: 'center', alignItems: 'center' },
  avatarInitials: { color: '#FFFFFF', fontSize: 26, fontWeight: '800' },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  name: { fontSize: 20, fontWeight: '800', color: c.text },
  avatarOption: { width: 64, height: 64, borderRadius: 32, borderWidth: 3, borderColor: c.accent },

  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, flexWrap: 'wrap' },
  infoLabel: { fontSize: 14, color: c.muted, width: 110 },
  infoValue: { flex: 1, minWidth: 120, fontSize: 15, fontWeight: '600', color: c.text },

  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: c.accent,
    borderRadius: 18,
    paddingHorizontal: 14,
    minHeight: 36,
  },
  addButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  contact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  contactTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  contactName: { fontSize: 16, fontWeight: '700', color: c.text, flexShrink: 1 },
  contactLine: { fontSize: 15, color: c.text, marginTop: 4 },
  contactLineMuted: { fontSize: 13, color: c.muted, marginTop: 2 },
  contactActions: { flexDirection: 'row', alignItems: 'center' },
  primaryBadge: { backgroundColor: c.accent, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  primaryBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  iconButton: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },

  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  settingTitle: { fontSize: 15, fontWeight: '600', color: c.text },

  signOut: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 50,
    borderRadius: 14,
    backgroundColor: c.card,
    borderWidth: 1,
    borderColor: c.danger,
  },
  signOutText: { color: c.danger, fontSize: 16, fontWeight: '700' },

  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    backgroundColor: c.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 28,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  sheetTitle: { fontSize: 19, fontWeight: '800', color: c.text, flex: 1 },
  sheetButton: { marginTop: 4, alignSelf: 'stretch' },

  fieldLabel: { fontSize: 13, fontWeight: '700', color: c.muted, marginBottom: 6 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 16,
    color: c.text,
    backgroundColor: c.inset,
  },
  inputDisabled: { opacity: 0.6 },
  fieldError: { fontSize: 13, color: c.danger, marginTop: 4 },
  fieldHint: { fontSize: 12, color: c.muted, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.inset,
  },
  chipSelected: { backgroundColor: c.accent, borderColor: c.accent },
  chipText: { fontSize: 14, color: c.text, fontWeight: '600' },
  chipTextSelected: { color: '#FFFFFF' },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  checkboxText: { fontSize: 15, color: c.text },

  primaryButton: {
    minHeight: 48,
    paddingHorizontal: 24,
    borderRadius: 12,
    backgroundColor: c.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  secondaryButton: {
    minHeight: 48,
    paddingHorizontal: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: c.accent,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: { color: c.accent, fontSize: 16, fontWeight: '700' },
  photoActions: { gap: 10 },
  photoAction: { flexDirection: 'row', gap: 8 },
});

export default Profile;
