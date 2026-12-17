// Student home: profile, term attendance, latest scores and fee summary.
//
// Layout is measured (onLayout), not derived from the window size, so cards fit
// the space they actually get: phones, tablets, split-screen, and web with a
// side navigation all work. Below WIDE_BREAKPOINT everything stacks in one
// column; above it the performance chart and the fee/links column sit side by
// side.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  ScrollView,
  ActivityIndicator,
  Pressable,
  Linking,
  RefreshControl,
  Alert,
  Modal,
  FlatList,
  Animated,
  useWindowDimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { t, useT } from '../../../utils/i18n';
import supabase from '../../supabase';
import { useUser } from '../../context/UserContext';
import { useTheme } from '../../ThemeContext';
import profileUpload from '../../profileUpload';
import FocusAwareStatusBar from '../../../components/layout/FocusAwareStatusBar';
import Screen from '../../../components/layout/Screen';
import { BoardingCard } from '../../../components/school/Boarding';
import { fetchSchoolTerms, pickCurrentTerm, fetchTermAttendance } from '../../../utils/studentTerms';

const WIDE_BREAKPOINT = 840;   // content width at which we switch to two columns
const MAX_CONTENT_WIDTH = 1100;

const palette = (dark) => ({
  accent: dark ? '#0984e3' : '#037f8c',
  card: dark ? '#23262F' : '#FFFFFF',
  inset: dark ? '#181A20' : '#F3F6F7',
  text: dark ? '#F5F6FA' : '#1F2933',
  muted: dark ? '#A0A4AE' : '#5F6B76',
  grid: dark ? 'rgba(255,255,255,0.08)' : 'rgba(3,127,140,0.14)',
  bar: dark ? '#0984e3' : '#037f8c',
  barTop: dark ? '#4AA8F0' : '#2FA3AE',
  danger: dark ? '#FF6B6B' : '#C62828',
  good: dark ? '#4ADE80' : '#2E7D32',
  track: dark ? '#353945' : '#E3E9EC',
  gradient: dark ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8'],
});

const formatKsh = (n) => `Ksh ${Math.round(n).toLocaleString()}`;

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

/** Current-term attendance (same rule as the teacher's class overview). */
async function loadAttendance(admNo, schoolId) {
  const term = pickCurrentTerm(await fetchSchoolTerms(schoolId));
  if (!term) return null;
  return { term, ...(await fetchTermAttendance(admNo, term)) };
}

/** Latest score per subject the student actually has a score for. */
async function loadScores(admNo) {
  const { data, error } = await supabase
    .from('scores')
    .select('subject_id, score, created_at, subjects:subject_id (subject_name)')
    .eq('adm_no', admNo)
    .order('created_at', { ascending: false });
  if (error) throw error;

  const latest = new Map();
  (data || []).forEach(row => {
    if (!row.subject_id || latest.has(row.subject_id)) return;
    const score = Number(row.score);
    if (!Number.isFinite(score)) return;
    latest.set(row.subject_id, {
      label: row.subjects?.subject_name || 'Subject',
      score: Math.max(0, Math.min(100, Math.round(score))),
    });
  });
  return [...latest.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Totals across all of the student's fee records (same as the Fee screen and teacher view). */
async function loadFees(admNo) {
  const { data, error } = await supabase
    .from('fees')
    .select('total_fees, paid_fees')
    .eq('adm_no', admNo);
  if (error) throw error;
  if (!data?.length) return null;
  return data.reduce(
    (sum, row) => ({
      total: sum.total + (Number(row.total_fees) || 0),
      paid: sum.paid + (Number(row.paid_fees) || 0),
    }),
    { total: 0, paid: 0 },
  );
}

async function loadSchoolLink(schoolId) {
  if (!schoolId) return '';
  const { data, error } = await supabase.from('schools').select('link').eq('id', schoolId).maybeSingle();
  if (error) throw error;
  return data?.link || '';
}

// Settle a section: { value } or { error }, so one failure never blanks the screen.
const settle = (promise) =>
  promise.then(value => ({ value }), error => {
    console.error('Home section failed:', error?.message || error);
    return { error: true };
  });

// ---------------------------------------------------------------------------
// Presentational pieces
// ---------------------------------------------------------------------------

function Card({ children, style, styles }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

function PressableCard({ children, onPress, accessibilityLabel, style, styles }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed, hovered }) => [
        styles.card,
        hovered && styles.cardHovered,
        pressed && styles.cardPressed,
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}

function SectionMessage({ text, colors }) {
  return <Text style={{ color: colors.muted, fontSize: 14, paddingVertical: 12 }}>{text}</Text>;
}

/**
 * Bar chart of scores (0–100). Sizes itself from the width it is given; when
 * there are too many subjects to fit, it scrolls horizontally instead of
 * squashing the labels.
 */
function ScoreChart({ data, width, height, colors }) {
  const progress = useRef(new Animated.Value(0)).current;
  const dataKey = data.map(d => `${d.label}:${d.score}`).join('|');

  useEffect(() => {
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 450, useNativeDriver: false }).start();
  }, [dataKey, progress]);

  const yAxisWidth = 34;
  const labelHeight = 34;
  const valueLabelSpace = 20;
  const plotHeight = height - labelHeight - valueLabelSpace;
  const available = Math.max(0, width - yAxisWidth);
  const slot = Math.max(56, available / Math.max(1, data.length));
  const plotWidth = slot * data.length;
  const barWidth = Math.min(36, slot * 0.55);
  const ticks = [0, 25, 50, 75, 100];
  const yFor = (v) => valueLabelSpace + plotHeight * (1 - v / 100);

  const summary = data.map(d => `${d.label} ${d.score}%`).join(', ');

  return (
    <View
      style={{ flexDirection: 'row', height }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Latest scores: ${summary}`}
    >
      {/* Fixed y-axis so it stays visible while the bars scroll */}
      <View style={{ width: yAxisWidth, height }}>
        {ticks.map(t => (
          <Text
            key={t}
            style={{
              position: 'absolute',
              right: 6,
              top: yFor(t) - 7,
              fontSize: 10,
              lineHeight: 14,
              color: colors.muted,
            }}
          >
            {t}
          </Text>
        ))}
      </View>

      <ScrollView
        horizontal
        scrollEnabled={plotWidth > available}
        showsHorizontalScrollIndicator={plotWidth > available}
        style={{ flex: 1 }}
        contentContainerStyle={{ width: Math.max(plotWidth, available), height }}
      >
        {ticks.map(t => (
          <View
            key={t}
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: yFor(t),
              height: StyleSheet.hairlineWidth,
              backgroundColor: colors.grid,
            }}
          />
        ))}

        {data.map((d, i) => {
          const barHeight = progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, (d.score / 100) * plotHeight],
          });
          return (
            <View
              key={`${d.label}-${i}`}
              style={{ position: 'absolute', left: i * slot, width: slot, top: 0, height }}
            >
              <View
                style={{
                  position: 'absolute',
                  top: valueLabelSpace,
                  height: plotHeight,
                  left: 0,
                  right: 0,
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 4 }}>
                  {d.score}
                </Text>
                <Animated.View
                  style={{
                    width: barWidth,
                    height: barHeight,
                    borderTopLeftRadius: 6,
                    borderTopRightRadius: 6,
                    overflow: 'hidden',
                  }}
                >
                  <LinearGradient colors={[colors.barTop, colors.bar]} style={StyleSheet.absoluteFill} />
                </Animated.View>
              </View>
              <Text
                numberOfLines={2}
                style={{
                  position: 'absolute',
                  top: valueLabelSpace + plotHeight + 4,
                  left: 2,
                  right: 2,
                  textAlign: 'center',
                  fontSize: 11,
                  lineHeight: 14,
                  color: colors.muted,
                }}
              >
                {d.label}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const Home = ({ navigation }) => {
  useT(); // re-render when the language changes
  const { isDarkMode } = useTheme();
  const colors = useMemo(() => palette(isDarkMode), [isDarkMode]);
  const styles = useMemo(() => getStyles(colors), [colors]);
  const { fontScale } = useWindowDimensions();

  const { session } = useUser();
  const uid = session?.user?.id;
  const admNo = session?.user?.user_metadata?.adm_no;
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['student-home', uid], [uid]);

  // Cached on the phone (see app/queryClient.js): opens with the last data
  // straight away, works offline, refreshes in the background when online.
  const homeQuery = useQuery({
    queryKey,
    enabled: !!uid,
    queryFn: async () => {
      if (!admNo) throw new Error('Admission number missing from account');

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('name, class, adm_no, school_id, profile_image')
        .eq('adm_no', admNo)
        .single();
      if (studentError) throw studentError;

      const [attendance, scores, fees, link] = await Promise.all([
        settle(loadAttendance(admNo, studentData.school_id)),
        settle(loadScores(admNo)),
        settle(loadFees(admNo)),
        settle(loadSchoolLink(studentData.school_id)),
      ]);

      // A section that failed this time keeps its last good value instead of
      // replacing it with "Couldn't load".
      const prev = queryClient.getQueryData(queryKey)?.sections ?? {};
      const keep = (now, key) => (now.error && prev[key] && !prev[key].error ? prev[key] : now);

      return {
        student: studentData,
        sections: {
          attendance: keep(attendance, 'attendance'),
          scores: keep(scores, 'scores'),
          fees: keep(fees, 'fees'),
          link: keep(link, 'link'),
        },
      };
    },
  });

  const student = homeQuery.data?.student ?? null;
  const sections = homeQuery.data?.sections ?? { attendance: {}, scores: {}, fees: {}, link: {} };
  // No saved data and the first load failed, or is waiting for a connection.
  const fatalError = !homeQuery.data && (homeQuery.isError || homeQuery.fetchStatus === 'paused');
  const loading = !homeQuery.data && !fatalError;
  const [refreshing, setRefreshing] = useState(false);

  const setStudent = useCallback(
    (update) => queryClient.setQueryData(queryKey, (old) => old && { ...old, student: update(old.student) }),
    [queryClient, queryKey],
  );

  const [contentWidth, setContentWidth] = useState(0);
  const [chartWidth, setChartWidth] = useState(0);

  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await homeQuery.refetch();
    setRefreshing(false);
  }, [homeQuery.refetch]);

  const retry = useCallback(() => {
    homeQuery.refetch();
  }, [homeQuery.refetch]);

  // --- Avatar picker -------------------------------------------------------

  const openAvatarPicker = async () => {
    setShowAvatarModal(true);
    if (avatars.length) return;
    setLoadingAvatars(true);
    try {
      const { data, error } = await supabase.storage
        .from('avatars')
        .list('students', { limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw error;
      setAvatars(
        (data || [])
          .filter(file => file.name && !file.name.startsWith('.'))
          .map(file => ({
            name: file.name,
            uri: supabase.storage.from('avatars').getPublicUrl(`students/${file.name}`).data.publicUrl,
          })),
      );
    } catch (error) {
      console.error('Error fetching avatars:', error);
    } finally {
      setLoadingAvatars(false);
    }
  };

  const chooseAvatar = async (uri) => {
    if (!student || savingAvatar) return;
    setSavingAvatar(true);
    try {
      const result = await profileUpload.selectAvatar(student.adm_no, uri, 'student');
      if (!result.success) throw new Error(result.error);
      // selectAvatar only updates auth metadata; this screen reads students.profile_image.
      const { error } = await supabase
        .from('students')
        .update({ profile_image: result.publicUrl })
        .eq('adm_no', student.adm_no);
      if (error) throw error;
      setStudent(s => ({ ...s, profile_image: result.publicUrl }));
      queryClient.invalidateQueries({ queryKey: ['student-header'] }); // tab bar photo
      setShowAvatarModal(false);
    } catch (error) {
      console.error('Error selecting avatar:', error);
      Alert.alert('Error', `Couldn't update your avatar: ${error?.message || 'unknown error'}`);
    } finally {
      setSavingAvatar(false);
    }
  };

  const openWebsite = async (url) => {
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    try {
      await Linking.openURL(href);
    } catch {
      Alert.alert('Error', "Couldn't open the school website.");
    }
  };

  // --- Loading / fatal error ----------------------------------------------

  if (loading) {
    return (
      <Screen maxWidth={900}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.accent} />
        </View>
      </Screen>
    );
  }

  if (fatalError || !student) {
    return (
      <Screen maxWidth={900}>
        <ScrollView
          contentContainerStyle={styles.center}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        >
          <Icon name="cloud-off" size={48} color={colors.muted} />
          <Text style={styles.errorText}>{t('home.loadError')}</Text>
          <Pressable onPress={retry} style={styles.primaryButton} accessibilityRole="button">
            <Text style={styles.primaryButtonText}>{t('common.retry')}</Text>
          </Pressable>
        </ScrollView>
      </Screen>
    );
  }

  // --- Derived values ------------------------------------------------------

  const isWide = contentWidth >= WIDE_BREAKPOINT;
  const gutter = contentWidth && contentWidth < 360 ? 12 : contentWidth >= 768 ? 24 : 16;
  const avatarSize = contentWidth && contentWidth < 360 ? 56 : 68;
  const chartHeight = Math.round((isWide ? 260 : 220) + 14 * Math.max(0, fontScale - 1));

  const att = sections.attendance;
  const attendancePct = att.value && att.value.total > 0
    ? Math.round((att.value.attended / att.value.total) * 100)
    : null;
  const attendanceSub = att.error
    ? "Couldn't load"
    : !att.value
      ? 'No term set up yet'
      : att.value.total === 0
        ? `${att.value.term.term_name} · no records yet`
        : `${att.value.term.term_name} · ${att.value.attended}/${att.value.total} sessions`;

  const scores = sections.scores.value || [];
  const average = scores.length
    ? Math.round(scores.reduce((sum, s) => sum + s.score, 0) / scores.length)
    : null;

  const fees = sections.fees.value;
  const feeBalance = fees ? fees.total - fees.paid : 0;
  const paidRatio = fees && fees.total > 0 ? Math.min(1, fees.paid / fees.total) : 0;

  const firstName = (student.name || '').trim().split(/\s+/)[0];
  const schoolLink = sections.link.value;

  // --- Sections ------------------------------------------------------------

  const statTiles = (
    <View style={[styles.statRow, { gap: gutter / 1.5 }]}>
      <PressableCard
        styles={styles}
        style={styles.statTile}
        onPress={() => navigation.navigate('Progress')}
        accessibilityLabel={`Attendance ${attendancePct != null ? `${attendancePct} percent` : 'not available'}. ${attendanceSub}. Opens progress.`}
      >
        <View style={styles.statHeader}>
          <Icon name="event-available" size={20} color={colors.accent} />
          <Text style={styles.statLabel}>{t('home.attendance')}</Text>
        </View>
        <Text style={styles.statValue}>{attendancePct != null ? `${attendancePct}%` : '—'}</Text>
        <Text style={styles.statSub} numberOfLines={2}>{attendanceSub}</Text>
      </PressableCard>

      <PressableCard
        styles={styles}
        style={styles.statTile}
        onPress={() => navigation.navigate('Progress')}
        accessibilityLabel={`Average score ${average != null ? `${average} percent` : 'not available'}. Opens progress.`}
      >
        <View style={styles.statHeader}>
          <Icon name="insights" size={20} color={colors.accent} />
          <Text style={styles.statLabel}>{t('home.average')}</Text>
        </View>
        <Text style={styles.statValue}>{average != null ? `${average}%` : '—'}</Text>
        <Text style={styles.statSub} numberOfLines={2}>
          {sections.scores.error
            ? "Couldn't load"
            : scores.length
              ? `Across ${scores.length} subject${scores.length === 1 ? '' : 's'}`
              : 'No scores yet'}
        </Text>
      </PressableCard>
    </View>
  );

  const performanceCard = (
    <Card styles={styles}>
      <Pressable
        onPress={() => navigation.navigate('Progress')}
        accessibilityRole="button"
        accessibilityLabel="Performance. View details"
        style={({ pressed }) => [styles.cardHeader, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.cardTitle}>{t('home.performance')}</Text>
        <View style={styles.linkInline}>
          <Text style={styles.linkText}>{t('home.details')}</Text>
          <Icon name="chevron-right" size={20} color={colors.accent} />
        </View>
      </Pressable>
      <View onLayout={e => setChartWidth(Math.floor(e.nativeEvent.layout.width))}>
        {sections.scores.error ? (
          <SectionMessage colors={colors} text="Couldn't load your scores. Pull down to try again." />
        ) : scores.length === 0 ? (
          <SectionMessage colors={colors} text="No scores have been recorded yet." />
        ) : chartWidth > 0 ? (
          <ScoreChart data={scores} width={chartWidth} height={chartHeight} colors={colors} />
        ) : (
          <View style={{ height: chartHeight }} />
        )}
      </View>
    </Card>
  );

  const feeCard = (
    <PressableCard
      styles={styles}
      onPress={() => navigation.navigate('Fee')}
      accessibilityLabel={
        fees
          ? `Fees. Paid ${formatKsh(fees.paid)} of ${formatKsh(fees.total)}. Opens fee details.`
          : 'Fees. Opens fee details.'
      }
    >
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{t('fee.title')}</Text>
        <Icon name="chevron-right" size={22} color={colors.accent} />
      </View>
      {sections.fees.error ? (
        <SectionMessage colors={colors} text="Couldn't load fee details." />
      ) : !fees ? (
        <SectionMessage colors={colors} text="No fee record yet." />
      ) : (
        <>
          <View style={[styles.feeRow, { gap: 8 }]}>
            <View style={styles.feeCell}>
              <Text style={styles.feeLabel}>{t('fee.billed')}</Text>
              <Text style={styles.feeValue} numberOfLines={1} adjustsFontSizeToFit>{formatKsh(fees.total)}</Text>
            </View>
            <View style={styles.feeCell}>
              <Text style={styles.feeLabel}>{t('fee.paid')}</Text>
              <Text style={[styles.feeValue, { color: colors.good }]} numberOfLines={1} adjustsFontSizeToFit>
                {formatKsh(fees.paid)}
              </Text>
            </View>
            <View style={styles.feeCell}>
              <Text style={styles.feeLabel}>{feeBalance < 0 ? t('fee.credit') : t('fee.balance')}</Text>
              <Text
                style={[styles.feeValue, { color: feeBalance > 0 ? colors.danger : colors.good }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {formatKsh(Math.abs(feeBalance))}
              </Text>
            </View>
          </View>
          <View
            style={styles.progressTrack}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(paidRatio * 100) }}
          >
            <View style={[styles.progressFill, { width: `${paidRatio * 100}%` }]} />
          </View>
          <Text style={styles.statSub}>{Math.round(paidRatio * 100)}% paid</Text>
        </>
      )}
    </PressableCard>
  );

  const linkRow = (icon, label, onPress) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="link"
      style={({ pressed, hovered }) => [styles.linkRow, (pressed || hovered) && { backgroundColor: colors.inset }]}
    >
      <Icon name={icon} size={22} color={colors.accent} />
      <Text style={styles.linkRowText}>{label}</Text>
      <Icon name="chevron-right" size={22} color={colors.muted} />
    </Pressable>
  );

  const linksCard = (
    <Card styles={styles} style={{ paddingVertical: 6, paddingHorizontal: 6 }}>
      {linkRow('notifications', 'Notifications', () => navigation.navigate('Notifications'))}
      {schoolLink ? linkRow('language', 'School website', () => openWebsite(schoolLink)) : null}
    </Card>
  );

  // --- Render --------------------------------------------------------------

  return (
    <LinearGradient colors={colors.gradient} style={styles.fill}>
      <FocusAwareStatusBar style={isDarkMode ? 'light' : 'dark'} />
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.fill}>
        <ScrollView
          style={styles.fill}
          contentContainerStyle={[styles.scrollContent, { paddingHorizontal: gutter }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        >
          <View
            style={[styles.content, { gap: gutter }]}
            onLayout={e => setContentWidth(Math.floor(e.nativeEvent.layout.width))}
          >
            <Text style={styles.welcomeText} accessibilityRole="header">
              Welcome back{firstName ? `, ${firstName}` : ''} 👋
            </Text>

            <View style={styles.profileCard}>
              <Pressable
                onPress={openAvatarPicker}
                accessibilityRole="button"
                accessibilityLabel="Change avatar"
                style={{ width: avatarSize, height: avatarSize }}
              >
                {student.profile_image ? (
                  <Image source={{ uri: student.profile_image }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarPlaceholder]}>
                    <Icon name="person" size={avatarSize * 0.55} color="#FFFFFF" />
                  </View>
                )}
                <View style={styles.avatarBadge}>
                  <Icon name="edit" size={12} color={colors.accent} />
                </View>
              </Pressable>
              <View style={styles.profileInfo}>
                <Text style={styles.profileName} numberOfLines={2}>{student.name}</Text>
                <View style={styles.profileMetaRow}>
                  <Text style={styles.profileMeta}>Class {student.class}</Text>
                  <Text style={styles.profileMeta}>ADM {student.adm_no}</Text>
                </View>
              </View>
            </View>

            {statTiles}

            {isWide ? (
              <View style={[styles.columns, { gap: gutter }]}>
                <View style={{ flex: 3, minWidth: 0 }}>{performanceCard}</View>
                <View style={{ flex: 2, minWidth: 0, gap: gutter }}>
                  {feeCard}
                  {linksCard}
                </View>
              </View>
            ) : (
              <>
                {performanceCard}
                {feeCard}
                {linksCard}
              </>
            )}
            <BoardingCard admNo={student.adm_no} />
          </View>
        </ScrollView>

        <Modal
          visible={showAvatarModal}
          transparent
          animationType="fade"
          supportedOrientations={['portrait', 'landscape']}
          onRequestClose={() => setShowAvatarModal(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setShowAvatarModal(false)}>
            {/* Inner Pressable swallows taps so they don't close the sheet */}
            <Pressable style={styles.modalContent} onPress={() => {}}>
              <Text style={styles.modalTitle}>{t('home.chooseAvatar')}</Text>
              {loadingAvatars ? (
                <ActivityIndicator style={{ marginVertical: 24 }} color={colors.accent} />
              ) : avatars.length === 0 ? (
                <SectionMessage colors={colors} text="No avatars available right now." />
              ) : (
                <FlatList
                  data={avatars}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyExtractor={item => item.name}
                  contentContainerStyle={styles.avatarList}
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
                        style={[
                          styles.avatarOption,
                          student.profile_image === item.uri && { borderColor: colors.good },
                        ]}
                      />
                    </Pressable>
                  )}
                />
              )}
              {savingAvatar ? <ActivityIndicator color={colors.accent} /> : null}
              <Pressable
                style={({ pressed }) => [styles.primaryButton, pressed && { opacity: 0.8 }]}
                onPress={() => setShowAvatarModal(false)}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>{t('common.cancel')}</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      </SafeAreaView>
    </LinearGradient>
  );
};

const shadow = {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.08,
  shadowRadius: 12,
  elevation: 3,
};

const getStyles = (c) => StyleSheet.create({
  fill: { flex: 1 },
  center: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    gap: 12,
  },
  errorText: { fontSize: 16, color: c.text, textAlign: 'center' },
  scrollContent: { paddingTop: 12, paddingBottom: 32 },
  content: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },

  welcomeText: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },

  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: c.accent,
    borderRadius: 24,
    padding: 16,
    gap: 16,
    ...shadow,
  },
  avatar: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
    borderWidth: 3,
    borderColor: '#FFFFFF',
  },
  avatarPlaceholder: {
    backgroundColor: 'rgba(255,255,255,0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileInfo: { flex: 1, minWidth: 0, gap: 4 },
  profileName: { fontSize: 20, fontWeight: '800', color: '#FFFFFF' },
  profileMetaRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 2 },
  profileMeta: { fontSize: 15, fontWeight: '600', color: 'rgba(255,255,255,0.9)' },

  card: {
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 16,
    ...shadow,
  },
  cardHovered: { shadowOpacity: 0.16, shadowRadius: 18 },
  cardPressed: { opacity: 0.85 },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    minHeight: 32,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: c.text },
  linkInline: { flexDirection: 'row', alignItems: 'center' },
  linkText: { fontSize: 14, fontWeight: '600', color: c.accent },

  statRow: { flexDirection: 'row', flexWrap: 'wrap' },
  // flexBasis lets the tiles sit side by side when there is room and stack on
  // very narrow screens or with large accessibility fonts.
  statTile: { flexGrow: 1, flexBasis: 150, minWidth: 0, gap: 4 },
  statHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statLabel: { fontSize: 14, fontWeight: '600', color: c.muted, flexShrink: 1 },
  statValue: { fontSize: 28, fontWeight: '800', color: c.text },
  statSub: { fontSize: 13, color: c.muted },

  columns: { flexDirection: 'row', alignItems: 'flex-start' },

  feeRow: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 12 },
  feeCell: {
    flexGrow: 1,
    flexBasis: 96,
    minWidth: 0,
    backgroundColor: c.inset,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  feeLabel: { fontSize: 12, fontWeight: '600', color: c.muted, marginBottom: 2 },
  feeValue: { fontSize: 15, fontWeight: '800', color: c.text },
  progressTrack: {
    height: 10,
    borderRadius: 5,
    backgroundColor: c.track,
    overflow: 'hidden',
    marginBottom: 6,
  },
  progressFill: { height: '100%', borderRadius: 5, backgroundColor: c.good },

  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  linkRowText: { flex: 1, fontSize: 16, fontWeight: '600', color: c.text },

  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    padding: 16,
  },
  modalContent: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 20,
    gap: 12,
  },
  modalTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center', color: c.accent },
  avatarList: { paddingVertical: 8, gap: 12 },
  avatarOption: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 3,
    borderColor: c.accent,
  },
  primaryButton: {
    marginTop: 4,
    paddingVertical: 12,
    paddingHorizontal: 24,
    backgroundColor: c.accent,
    borderRadius: 10,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});

export default Home;
