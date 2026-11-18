import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image, ScrollView, ActivityIndicator, TouchableOpacity, Linking, RefreshControl, useWindowDimensions, Alert, Platform, I18nManager } from 'react-native';
import supabase from '../../supabase';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { BarChart, ProgressChart } from 'react-native-chart-kit';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { Modal, FlatList } from 'react-native';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme
import profileUpload from '../../profileUpload';
import { Svg, Polyline, Circle, Path } from 'react-native-svg';
import { Animated } from 'react-native';
import FocusAwareStatusBar from '../../../components/layout/FocusAwareStatusBar';
import { SafeAreaView } from 'react-native-safe-area-context';
import Screen from '../../../components/layout/Screen';

const Home = ({ navigation }) => {
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [studentImage, setStudentImage] = useState(null);
  const [attendance, setAttendance] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [scoresData, setScoresData] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const { width } = useWindowDimensions();
  const [showImagePickerModal, setShowImagePickerModal] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [schoolWebsite, setSchoolWebsite] = useState('');
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode);

  // --- PerformanceChart ---
  const PerformanceChart = ({ data, chartWidth, chartHeight }) => {
    const [animatedValues] = useState(
      data.datasets[0].data.map(() => new Animated.Value(0))
    );
    const [animated, setAnimated] = useState(false); // track if animated
    // Change maxValue to 125 for scaling
    const maxValue = Math.max(...data.datasets[0].data, 125);
    const isRTL = I18nManager.isRTL;

    const barWidth = (chartWidth - 50) / data.labels.length;

    // Helper to get x position for LTR/RTL
    const getX = (index, offset = 0) => {
      return isRTL
        ? (data.labels.length - 1 - index) * barWidth + offset
        : index * barWidth + offset;
    };

    // Animate bars only once when component is mounted
    useEffect(() => {
      if (!animated) {
        animatedValues.forEach((value, index) => {
          const barHeight = (data.datasets[0].data[index] / maxValue) * (chartHeight - 45);
          Animated.timing(value, {
            toValue: barHeight,
            duration: 350,
            delay: index * 30,
            useNativeDriver: false,
          }).start();
        });
        setAnimated(true);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [animated]);

    // Calculate bar tops and line points
    const barTops = data.datasets[0].data.map((value, index) => {
      const barHeight = (value / maxValue) * (chartHeight - 45);
      // Place x at the center of the bar (middle at the top)
      const x = getX(index, barWidth * 0.5 + 25); // 25 is y-axis margin
      const y = chartHeight - 40 - barHeight;
      return { x, y, value, barHeight };
    });

    // Generate smooth Bézier curve path
    const generateSmoothPath = (points) => {
      let path = '';
      points.forEach((p, i) => {
        if (i === 0) {
          path += `M ${p.x} ${p.y}`;
        } else {
          const prev = points[i - 1];
          const cp1x = prev.x + (p.x - prev.x) / 2;
          const cp1y = prev.y;
          const cp2x = p.x - (p.x - prev.x) / 2;
          const cp2y = p.y;
          path += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p.x} ${p.y}`;
        }
      });
      return path;
    };

    const smoothPath = generateSmoothPath(barTops);

    // Grid lines: 0, 25, 50, 75, 100, 125
    const gridPercentages = [0, 25, 50, 75, 100, 125];
    const renderGridLines = () => {
      return gridPercentages.map((value, index) => (
        <View
          key={`grid-${index}`}
          style={[
            styles.gridLine,
            {
              top: ((125 - value) / 125) * (chartHeight - 40),
              width: chartWidth - 10,
            },
          ]}
        />
      ));
    };

    return (
      <View
        style={[styles.chartContainer, { width: chartWidth, height: chartHeight }]}
        accessibilityLabel="Performance chart showing scores across subjects"
        accessibilityRole="image"
      >
        {/* Background grid */}
        <View style={styles.graphPaper}>{renderGridLines()}</View>

        {/* Y-axis labels */}
        <View style={styles.yAxis}>
          {gridPercentages.map((value) =>
            value === 125 ? null : (
              <Text
                key={`y-label-${value}`}
                style={[
                  styles.yAxisLabel,
                  { top: ((125 - value) / 125) * (chartHeight - 40) },
                ]}
              >
                {value}%
              </Text>
            )
          )}
        </View>

        {/* Bars */}
        <View style={styles.barsContainer}>
          {barTops.map((bar, index) => {
            const barLeft = getX(index, barWidth * 0.2);
            return (
              <View
                key={`bar-${index}`}
                style={[
                  styles.barContainer,
                  isRTL
                    ? { right: barLeft, width: barWidth * 0.6 }
                    : { left: barLeft, width: barWidth * 0.6 },
                ]}
              >
                <Animated.View
                  style={[
                    styles.barMain,
                    { height: animatedValues[index] },
                  ]}
                >
                  <LinearGradient
                    colors={['#0A71F2', '#054AA0']}
                    style={StyleSheet.absoluteFill}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0, y: 1 }}
                  >
                    <View style={styles.barTopLight} />
                  </LinearGradient>
                </Animated.View>

                {/* Score label above bar */}
                <Text
                  style={{
                    position: 'absolute',
                    top: -32, // was -22, move up by 10px
                    left: '50%',
                    transform: [{ translateX: -18 }],
                    fontSize: 14,
                    fontWeight: 'bold',
                    color: '#FF6347',
                    backgroundColor: 'rgba(255,255,255,0.9)',
                    borderRadius: 6,
                    paddingHorizontal: 6,
                    paddingVertical: 2,
                    zIndex: 10,
                    elevation: 5,
                    minWidth: 36,
                    textAlign: 'center',
                  }}
                >
                  {bar.value}%
                </Text>
              </View>
            );
          })}
        </View>

        {/* Labels */}
        <View style={styles.labelsContainer}>
          {data.labels.map((label, index) => {
            // Move subject labels a bit to the right (+10px)
            const labelLeft = getX(index, barWidth * 0.5 - 25) + 10;
            return (
              <Text
                key={`label-${index}`}
                style={[
                  styles.subjectLabel,
                  isRTL ? { right: labelLeft } : { left: labelLeft },
                ]}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {label}
              </Text>
            );
          })}
        </View>

        {/* Smooth line + dots overlay */}
        <Svg
          style={{
            position: 'absolute',
            top: 0,
            left: -14, // shift line chart 8px to the left
            width: chartWidth,
            height: chartHeight,
            zIndex: 5,
            overflow: 'visible',
          }}
        >
          <Path
            d={smoothPath}
            fill="none"
            stroke="#FF6347"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {barTops.map((p, idx) => (
            <Circle
              key={`circle-${idx}`}
              cx={p.x}
              cy={p.y}
              r="7"
              fill="#fff"
              stroke="#FF6347"
              strokeWidth="2.5"
            />
          ))}
        </Svg>
      </View>
    );
  };

  const fetchUserData = async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      // Defensive: check user and user_metadata
      if (!user || !user.user_metadata || !user.user_metadata.adm_no) {
        throw new Error('User metadata missing or malformed');
      }

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .single(); // adm_no is unique, expect exactly one row

      if (studentError) throw studentError;
      if (!studentData) throw new Error('No student data found');

      if (studentData.profile_image) {
        setStudentImage({ uri: studentData.profile_image });
      }

      if (studentData.school_id) {
        const { data: schoolData, error: schoolError } = await supabase
          .from('schools')
          .select('link')
          .eq('id', studentData.school_id)
          .single();

        if (!schoolError && schoolData?.link) {
          setSchoolWebsite(schoolData.link);
        }
      }

      const { data: feeData, error: feeError } = await supabase
        .from('fees')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .maybeSingle(); // <-- use maybeSingle() for fees

      if (feeError) throw feeError;

      const { data: attendanceData, error: attendanceError } = await supabase
        .from('attendance')
        .select('attendance, month')
        .eq('adm_no', user.user_metadata.adm_no)
        .order('month', { ascending: false })
        .limit(1);

      if (attendanceError) throw attendanceError;

      setUserData({
        ...studentData,
        total_fees: feeData?.total_fees || 0,
        paid_fees: feeData?.paid_fees || 0,
      });
      setAttendance(attendanceData?.[0] || null);
    } catch (error) {
      console.error('Error fetching user data:', error?.message || error);
      setUserData(null); // Ensure UI shows error
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const fetchScoresAndSubjects = async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      // Defensive: check user and user_metadata
      if (!user || !user.user_metadata || !user.user_metadata.adm_no) {
        throw new Error('User metadata missing or malformed');
      }

      const { data: scoresData, error: scoresError } = await supabase
        .from('scores')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no);

      if (scoresError) throw scoresError;

      const { data: subjectsData, error: subjectsError } = await supabase
        .from('subjects')
        .select('*');

      if (subjectsError) throw subjectsError;

      const mappedScores = subjectsData.map(subject => {
        const scoreData = scoresData.find(score => score.subject_id === subject.id);
        return {
          subjectName: subject.subject_name,
          score: scoreData ? scoreData.score : 0,
        };
      });

      setSubjects(subjectsData);
      setScoresData(mappedScores);
    } catch (error) {
      console.error('Error fetching scores and subjects:', error?.message || error);
      setSubjects([]); // Ensure UI shows error
      setScoresData([]);
    }
  };

  const fetchAvatars = async () => {
    try {
      setLoadingAvatars(true);
      const { data, error } = await supabase
        .storage
        .from('avatars')
        .list('students', {
          limit: 100,
          offset: 0,
          sortBy: { column: 'name', order: 'asc' },
        });

      if (error) throw error;

      const avatarUrls = await Promise.all(
        data.map(async (file) => {
          const { data: { publicUrl } } = supabase
            .storage
            .from('avatars')
            .getPublicUrl(`students/${file.name}`);
          return {
            uri: publicUrl,
            name: file.name
          };
        })
      );

      setAvatars(avatarUrls);
    } catch (error) {
      console.error('Error fetching avatars:', error);
    } finally {
      setLoadingAvatars(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        fetchUserData(),
        fetchScoresAndSubjects()
      ]);
    } catch (error) {
      console.error('Error refreshing data:', error);
    } finally {
      setRefreshing(false);
    }
  };

  // Fetch attendance using the same logic as Progress.js (calendar opening/closing dates)
  const fetchAttendanceFromProgress = async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      // Get current/latest term from calendar
      const { data: calendarData, error: calendarError } = await supabase
        .from('school_calendar')
        .select('term_name, opening_date, closing_date')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      let term = calendarData?.term_name || 'Term 1';

      // Get attendance for this term
      const { data: attendanceData, error: attendanceError } = await supabase
        .from('attendance')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .eq('term', term);

      // Calculate total_days from calendar
      let totalDays = undefined;
      if (calendarData?.opening_date && calendarData?.closing_date) {
        const opening = new Date(calendarData.opening_date);
        const closing = new Date(calendarData.closing_date);
        totalDays = Math.floor((closing - opening) / (1000 * 60 * 60 * 24)) + 1;
      }

      if (!attendanceError && attendanceData?.[0]) {
        setAttendance({
          ...attendanceData[0],
          total_days: totalDays !== undefined ? totalDays : attendanceData[0].total_days
        });
      } else {
        setAttendance(null);
      }
    } catch (error) {
      setAttendance(null);
    }
  };

  // Calculate attendance percentage using total_days from calendar (Progress logic)
  const calculateAttendancePercentage = () => {
    if (attendance && attendance.attendance != null && attendance.total_days != null && attendance.total_days > 0) {
      return ((attendance.attendance / attendance.total_days) * 100).toFixed(2);
    }
    return 'N/A';
  };

  const handleImagePress = async () => {
    setShowImagePickerModal(true);
    await fetchAvatars();
  };

  const pickFromGallery = async () => {
    setShowImagePickerModal(false);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user?.user_metadata?.adm_no) {
        throw new Error("User ID (adm_no) not found");
      }
      const userId = user.user_metadata.adm_no;

      console.log("📸 Initiating Gallery pick via profileUpload...");
      const uploadResult = await profileUpload.pickProfileFile(userId);

      handleUploadResult(uploadResult, userId, 'Gallery'); 
    } catch (error) {
      console.error('Error in pickFromGallery:', error);
      Alert.alert('Error', `Failed to pick image from gallery: ${error.message}`);
    }
  };

  const takePhoto = async () => {
    setShowImagePickerModal(false);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user?.user_metadata?.adm_no) {
        throw new Error("User ID (adm_no) not found");
      }
      const userId = user.user_metadata.adm_no;

      console.log("📸 Initiating Camera capture via profileUpload...");
      const uploadResult = await profileUpload.takeProfilePhoto(userId); 

      handleUploadResult(uploadResult, userId, 'Camera');
    } catch (error) {
      console.error('Error in takePhoto:', error);
      Alert.alert('Error', `Failed to take photo: ${error.message}`);
    }
  };

  const selectAvatar = async (avatarUri) => {
    setShowImagePickerModal(false);
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!user?.user_metadata?.adm_no) {
        throw new Error("User ID (adm_no) not found");
      }
      const userId = user.user_metadata.adm_no;

      console.log("🖼️ Initiating Avatar selection via profileUpload...");
      const selectResult = await profileUpload.selectAvatar(userId, avatarUri);

      if (selectResult.success) {
        console.log("✅ Avatar selected successfully via profileUpload:", selectResult.publicUrl);
        setStudentImage({ uri: selectResult.publicUrl });
        Alert.alert('Success', 'Profile image updated successfully with selected avatar');
      } else {
        console.error("❌ Avatar selection failed:", selectResult.error);
        Alert.alert('Error', `Failed to select avatar: ${selectResult.error}`);
      }
    } catch (error) {
      console.error('Error in selectAvatar:', error);
      Alert.alert('Error', `Failed to select avatar: ${error.message}`);
    }
  };

  /**
   * Handles the result from profileUpload functions (takePhoto, pickProfileFile).
   * Updates UI state and shows alerts based on success or failure.
   * @param {UploadResult} uploadResult - The result object from profileUpload functions.
   * @param {string} userId - The user's ID (adm_no).
   * @param {string} source - The source of the image ('Gallery' or 'Camera').
   */
  const handleUploadResult = async (uploadResult, userId, source) => {
    if (uploadResult.success) {
      console.log(`✅ Image uploaded successfully via ${source}:`, uploadResult.publicUrl);
      const { error: updateError } = await supabase
        .from('students')
        .update({ profile_image: uploadResult.publicUrl }) 
        .eq('adm_no', userId);

      if (updateError) {
        console.error(`❌ Database update failed after ${source} upload:`, updateError);
        Alert.alert('Error', `Image uploaded, but failed to update profile: ${updateError.message}`);
        return; 
      }

      
      setStudentImage({ uri: uploadResult.publicUrl });
      Alert.alert('Success', `Profile image updated successfully from ${source}`);
    } else {
      console.error(`❌ ${source} upload failed:`, uploadResult.error);
      Alert.alert('Error', `Failed to upload image from ${source}: ${uploadResult.error}`);
    }
  };


  useEffect(() => {
    fetchUserData();
    fetchAttendanceFromProgress(); // <-- Use Progress logic for attendance
  }, []);

  useEffect(() => {
    if (userData) {
      fetchScoresAndSubjects();
    }
  }, [userData]);

  const barData = {
    labels: subjects.map(subject => subject.subject_name),
    datasets: [{
      data: scoresData.map(score => score.score),
    }],
  };

  if (loading) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#FFFFFF'}>
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
      </View>
      </Screen>
    );
  }

  if (!userData) {
    return (
      <Screen maxWidth={900} background={isDarkMode ? '#181A20' : '#FFFFFF'}>
      <View style={styles.loadingContainer}>
        <Text style={styles.errorText}>Failed to load user data.</Text>
      </View>
      </Screen>
    );
  }

  const totalFees = Number(userData.total_fees) || 0;
  const paidFees = Number(userData.paid_fees) || 0;
  const outstandingFees = Math.max(0, totalFees - paidFees);

  // --- Adjust scrollContent marginTop for web to remove gap ---
  const scrollContentStyle = [
    styles.scrollContent,
    Platform.OS === 'web' ? { marginTop: 120 } : null // reduce gap on web
  ];

  // --- Limit card/chart width on web ---
  const performanceCardWebStyle =
    Platform.OS === 'web'
      ? { alignSelf: 'center', maxWidth: 600, minWidth: 320, width: '100%', cursor: 'pointer', paddingLeft: 50, paddingRight: 50 } // add 50px padding for web
      : {};

  // --- Responsive chart width for app (subtract card padding) ---
  // Increase chart height for app and web
  const chartHeightApp = 260; // was 220
  const chartHorizontalPadding = 20 * 2; // left + right padding of card (reduced to 20)
  const minCardWidth = 320;
  const maxCardWidth = Math.min(600, width - 20); // fit phone size, max 600 or screen width minus margin
  const cardLeftShift = 0; // no left shift, keep centered
  const cardWidth = Math.max(minCardWidth, Math.min(width - 40, maxCardWidth));
  const chartWidthApp = cardWidth - chartHorizontalPadding;

  // For web performance card, calculate chart width and paddings
  const performanceWebMaxWidth = 1100;
  const performanceWebPaddingLeft = 40;
  const performanceWebPaddingRight = 40; // match left for symmetry
  const performanceWebInnerPadding = 30 * 2; // padding inside .performanceCard (reduced to 30)
  const performanceWebChartWidth = Math.max(
    320,
    Math.min(
      width - performanceWebPaddingLeft - performanceWebPaddingRight - performanceWebInnerPadding,
      performanceWebMaxWidth - performanceWebPaddingLeft - performanceWebPaddingRight - performanceWebInnerPadding
    )
  );
  const performanceWebChartHeight = 260; // was 220

  return (
    <LinearGradient
      colors={isDarkMode ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8']}
      style={styles.container}
    >
      {/* Gradient continues behind the status bar; icons follow its top colour */}
      <FocusAwareStatusBar style={isDarkMode ? 'light' : 'dark'} />
      <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
      {/* Static Header Section (measured, so larger device fonts never hide content) */}
      <View style={styles.staticHeader} onLayout={e => setHeaderHeight(e.nativeEvent.layout.height)}>
        {/* Remove dashboardHeader */}
        <View style={styles.welcomeHeader}>
          <Text style={styles.welcomeText}>
            Welcome Back! 🌟 {userData.name?.split(' ')[0]}
          </Text>
        </View>
        <View style={styles.header}>
          <TouchableOpacity onPress={handleImagePress} style={styles.imageContainer}>
            {studentImage ? (
              <Image source={studentImage} style={styles.profileImage} />
            ) : (
              <View style={styles.placeholderImage}>
                <Icon name="add-a-photo" size={40} color="#ffffff" />
              </View>
            )}
          </TouchableOpacity>
          <View style={styles.profileInfo}>
            <Text style={styles.name}>Name: {userData.name}</Text>
            <Text style={styles.grade}>Class: {userData.class}</Text>
            <Text style={styles.adm}>ADM NO: {userData.adm_no}</Text>
          </View>
        </View>
      </View>

      {/* Scrollable Content Section */}
      <ScrollView
        style={Platform.OS === 'web' ? scrollContentStyle : [styles.scrollContent, headerHeight ? { marginTop: headerHeight } : null]}
        contentContainerStyle={styles.scrollContentContainer}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
      >
        {schoolWebsite ? (
          <TouchableOpacity
            style={styles.websiteButton}
            onPress={() => Linking.openURL(schoolWebsite)}
          >
            <Text style={styles.websiteButtonText}>Visit School Website</Text>
            <Icon name="arrow-forward" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} />
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity onPress={() => navigation.navigate('Attendance')}>
          <View style={styles.attendanceContainer}>
            <View style={styles.attendanceCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={styles.attendanceCardText}>Attendance</Text>
                <Icon name="event-available" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} style={{ marginLeft: 8 }} />
              </View>
              <Text style={styles.attendancePercentageText}>
                {calculateAttendancePercentage()}%
              </Text>
            </View>
          </View>
        </TouchableOpacity>

        {/* Performance Section: web gets web version, app gets new layout version */}
        {Platform.OS === 'web' ? (
          <TouchableOpacity
            onPress={() => navigation.navigate('Progress')}
            onMouseEnter={e => (e.currentTarget.style.boxShadow = '0 8px 32px 0 rgba(9,132,227,0.18)')}
            onMouseLeave={e => (e.currentTarget.style.boxShadow = '')}
          >
            <View style={[
              styles.performanceContainer,
              {
                width: '100%',
                maxWidth: performanceWebMaxWidth,
                minWidth: 320,
                marginLeft: 0,
                marginRight: 'auto',
                paddingLeft: performanceWebPaddingLeft,
                paddingRight: performanceWebPaddingRight,
                boxSizing: 'border-box',
                overflow: 'visible', // ensure container doesn't clip chart
              }
            ]}>
              <View style={[
                styles.performanceCard,
                { 
                  alignItems: 'flex-start', 
                  textAlign: 'left', 
                  width: '100%', 
                  maxWidth: '100%', 
                  minWidth: 320, 
                  marginHorizontal: 0, 
                  padding: 30,
                  overflow: 'visible', // allow chart to overflow horizontally
                }
              ]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                  <Text style={[styles.performanceText, { textAlign: 'left', alignSelf: 'flex-start', marginRight: 8 }]}
                  >
                    Performance
                  </Text>
                  <Icon name="insights" size={22} color="#fff" />
                </View>
                {/* Horizontally scrollable chart for web, max width 100% */}
                <ScrollView 
                  horizontal 
                  showsHorizontalScrollIndicator={true}
                  style={{ width: '100%', maxWidth: '100%', overflow: 'auto' }}
                  contentContainerStyle={{ minWidth: performanceWebChartWidth, maxWidth: '100%' }}
                >
                  <PerformanceChart
                    data={barData}
                    chartWidth={performanceWebChartWidth}
                    chartHeight={performanceWebChartHeight}
                  />
                </ScrollView>
              </View>
            </View>
          </TouchableOpacity>
        ) : (
          // App layout: improved alignment, width, accessibility, and touch feedback
          <TouchableOpacity
            onPress={() => navigation.navigate('Progress')}
            activeOpacity={0.7}
            accessibilityLabel="View performance details"
            accessibilityRole="button"
          >
            <View style={[
              styles.performanceContainer,
              {
                width: cardWidth,
                alignSelf: 'center',
                minWidth: minCardWidth,
                maxWidth: maxCardWidth,
                marginLeft: 0,
                paddingHorizontal: 0,
              }
            ]}>
              <View style={[styles.performanceCard, { width: '100%', padding: 20 }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                  <Text style={[styles.performanceText, { marginLeft: 0, marginRight: 8 }]}>Performance</Text>
                  <Icon name="insights" size={22} color="#fff" />
                </View>
                {/* Make chart horizontally scrollable */}
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <PerformanceChart
                    data={barData}
                    chartWidth={chartWidthApp}
                    chartHeight={chartHeightApp}
                  />
                </ScrollView>
              </View>
            </View>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          onPress={() => navigation.navigate('Fee')}
          activeOpacity={0.7}
          accessibilityLabel="View fee details"
          accessibilityRole="button"
        >
          <View style={[
            styles.combinedCard,
            Platform.OS === 'web'
              ? {
                  paddingHorizontal: '5%',
                  width: '100%',
                  alignSelf: 'center',
                }
              : { 
                  width: cardWidth, 
                  alignSelf: 'center', 
                  minWidth: minCardWidth, 
                  maxWidth: maxCardWidth,
                  paddingHorizontal: 0,
                }
          ]}>
            <View style={[
              styles.feeContainer,
              // Remove any conditional gap logic from inline style
              { paddingLeft: 0 }
            ]}>
              <View style={styles.feeCard}>
                <Text style={styles.feeTitle}>Annual Fee</Text>
                <Text style={styles.feeValue}>{totalFees.toLocaleString()} Ksh</Text>
              </View>
              <View style={styles.feeCard}>
                <Text style={styles.feeTitle}>Amount Paid</Text>
                <Text style={styles.feeValue}>{paidFees.toLocaleString()} Ksh</Text>
              </View>
              <View style={styles.feeCard}>
                <Text style={styles.feeTitle}>Outstanding</Text>
                <Text style={styles.feeValue}>
                  {outstandingFees.toLocaleString()} Ksh
                </Text>
              </View>
            </View>
            <View style={[
              styles.pieContainer,
              Platform.OS === 'web'
                ? {
                    width: '100%',
                    maxWidth: '100%',
                    minWidth: 320,
                    alignSelf: 'center',
                    boxSizing: 'border-box',
                    display: 'flex',
                  }
                : {
                    alignItems: 'center',
                    width: '100%',
                    marginTop: 10,
                  }
            ]}>
              <ProgressChart
                data={{
                  labels: ['Paid', 'Outstanding'],
                  data: [
                    paidFees / Math.max(1, totalFees),
                    outstandingFees / Math.max(1, totalFees)
                  ],
                }}
                width={Platform.OS === 'web' ? Math.min(width * 0.7 - 40, 860) : Math.max(cardWidth - 40, 220)}
                height={180}
                strokeWidth={20}
                radius={40}
                chartConfig={{
                  backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
                  backgroundGradientFrom: isDarkMode ? '#23262F' : '#FFFFFF',
                  backgroundGradientTo: isDarkMode ? '#23262F' : '#FFFFFF',
                  decimalPlaces: 1,
                  color: (opacity = 1, index) => {
                    const colors = ['#0A71F2', '#F44336'];
                    const hexColor = colors[index] || '#000000';
                    const r = parseInt(hexColor.slice(1, 3), 16);
                    const g = parseInt(hexColor.slice(3, 5), 16);
                    const b = parseInt(hexColor.slice(5, 7), 16);
                    return `rgba(${r}, ${g}, ${b}, ${opacity})`;
                  },
                  labelColor: (opacity = 1) => isDarkMode ? `rgba(255,255,255,${opacity})` : `rgba(0,0,0,${opacity})`,
                  style: {
                    borderRadius: 16,
                    shadowColor: '#000',
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.1,
                    shadowRadius: 4,
                    elevation: 3,
                  },
                  propsForDots: {
                    r: '6',
                    strokeWidth: '3',
                    stroke: '#EA4335',
                  },
                }}
                hideLegend={false}
              />
            </View>
            <View style={styles.legendContainer}>
              <View style={styles.legendItem}>
                <View style={[styles.legendColor, { backgroundColor: '#0A71F2' }]} />
                <Text style={styles.legendText}>Paid Fees</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendColor, { backgroundColor: '#F44336' }]} />
                <Text style={styles.legendText}>Outstanding Fees</Text>
              </View>
            </View>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => navigation.navigate('Notifications')}
          activeOpacity={0.7}
          accessibilityLabel="View notifications"
          accessibilityRole="button"
        >
          <View style={[
            styles.notificationCard,
            Platform.OS === 'web'
              ? {
                  paddingHorizontal: '5%',
                  width: '100%',
                  alignSelf: 'center',
                }
              : { width: cardWidth, alignSelf: 'center', minWidth: minCardWidth, maxWidth: maxCardWidth }
          ]}>
            <Text style={styles.notificationCardText}>View Notifications</Text>
            <Icon name="arrow-forward" size={20} color={isDarkMode ? "#0984e3" : "#037f8c"} />
          </View>
        </TouchableOpacity>
      </ScrollView>

      <Modal
        visible={showImagePickerModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowImagePickerModal(false)}
      >
        <View style={styles.modalContainer}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Choose Profile Image</Text>

            {/* HIDE: Gallery and Camera options */}
            {/*
            <TouchableOpacity style={styles.modalOption} onPress={pickFromGallery}>
              <Icon name="photo-library" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={styles.modalOptionText}>Choose from Gallery</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalOption} onPress={takePhoto}>
              <Icon name="camera-alt" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={styles.modalOptionText}>Take a Photo</Text>
            </TouchableOpacity>
            */}

            <Text style={styles.avatarSectionTitle}>select an avatar:</Text>

            {loadingAvatars ? (
              <ActivityIndicator size="small" color={isDarkMode ? "#0984e3" : "#037f8c"} />
            ) : (
              <FlatList
                data={avatars}
                horizontal
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item) => item.name}
                renderItem={({ item }) => (
                  <TouchableOpacity onPress={() => selectAvatar(item.uri)}>
                    <Image source={{ uri: item.uri }} style={styles.avatarImage} />
                  </TouchableOpacity>
                )}
                contentContainerStyle={styles.avatarList}
              />
            )}

            <TouchableOpacity
              style={styles.modalCloseButton}
              onPress={() => setShowImagePickerModal(false)}
            >
              <Text style={styles.modalCloseButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
      </View>
      </SafeAreaView>
    </LinearGradient>
  );
};

// Dynamic styles with dark mode support
const getStyles = (isDarkMode) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: isDarkMode ? '#181A20' : '#f8f9fa',
  },
  staticHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    width: '100%',
    maxWidth: '100%',
  },
  scrollContent: {
    flex: 1,
    marginTop: 220,
  },
  scrollContentContainer: {
    paddingBottom: 30,
  },
  welcomeHeader: {
    backgroundColor: 'transparent',
    paddingVertical: 20,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  welcomeText: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFF',
    textShadowColor: isDarkMode ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.1)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
    flexShrink: 1,
    flexWrap: 'wrap',
    textAlign: 'center',
  },
  header: {
    flexDirection: 'row',
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    padding: 15,
    paddingTop: 15, // the status bar space now comes from the safe area
    alignItems: 'center',
    borderRadius: 30,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 60,
    marginHorizontal: '5%',
    marginVertical: 5,
    overflow: 'hidden',
    width: '90%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  imageContainer: {
    position: 'relative',
    marginRight: 16,
    marginBottom: 15,
    marginTop: -15,
    width: 70,
    height: 70,
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileImage: {
    width: '100%',
    height: '100%',
    aspectRatio: 1,
    borderRadius: 100,
    borderWidth: 3,
    borderColor: '#ffffff',
    resizeMode: 'cover',
  },
  placeholderImage: {
    width: '100%',
    height: '100%',
    aspectRatio: 1,
    borderRadius: 100,
    borderWidth: 3,
    borderColor: '#ffffff',
    backgroundColor: isDarkMode ? '#23262F' : '#e0e0e0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileInfo: {
    flex: 1,
    minWidth: 0,
    marginBottom: 15,
    marginTop: -15,
    justifyContent: 'center',
  },
  name: {
    fontSize: 18,
    color: '#ffffff',
    fontWeight: '800',
    marginBottom: 4,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  grade: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.9)',
    fontWeight: '800',
    marginBottom: 2,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  adm: {
    fontSize: 16,
    fontWeight: '800',
    color: 'rgba(255,255,255,0.9)',
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  websiteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: '5%',
    marginVertical: 16, // reduced from 35 to decrease space
    backgroundColor: isDarkMode ? '#23262F' : '#037f8c',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 30,
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    width: '90%',
    maxWidth: 400,
    alignSelf: 'center',
  },
  feeTitle: {
    fontSize: 12, // reduced font size
    fontWeight: 'bold',
    color: isDarkMode ? '#FFF' : '#333',
    marginBottom: 4,
    textAlign: 'center',
  },
  feeValue: {
    fontSize: 14, // reduced font size
    fontWeight: 'bold',
    color: isDarkMode ? '#FFF' : '#037f8c',
    textAlign: 'center',
  },
  attendanceContainer: {
    width: '100%',
    paddingHorizontal: '5%',
    marginVertical: 10, // reduced from 15 to decrease space
  },
  attendanceCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    padding: 20,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    alignSelf: 'center',
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    minWidth: 0,
    flexWrap: 'wrap',
  },
  attendanceCardText: {
    fontSize: 16,
    color: isDarkMode ? '#0984e3' : '#037f8c',
    flexShrink: 1,
  },
  attendancePercentageText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
    flexShrink: 1,
  },
  performanceContainer: {
    marginVertical: 15,
    paddingHorizontal: 20,
    alignItems: 'center',
    width: '100%',
    ...(Platform.OS === 'web'
      ? {
          alignItems: 'center',
          width: '100%',
          maxWidth: 1100, // increased width
          minWidth: 320,
          marginLeft: 0, // move to left
          marginRight: 'auto',
          paddingLeft: 40, // left padding
          paddingRight: 0,
          boxSizing: 'border-box'
        }
      : {}),
  },
  performanceCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#49AAAE',
    padding: 30,
    borderRadius: 16,
    alignSelf: 'center',
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    marginHorizontal: 8, // add consistent horizontal spacing
    // width removed, set inline
  },
  performanceText: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 12,
    textAlign: 'left',
    color: '#fff',
    // marginLeft removed for alignment
    ...(Platform.OS === 'web' ? { textAlign: 'left', alignSelf: 'flex-start' } : {}),
  },
  chartContainer: {
    position: 'relative',
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    borderRadius: 8,
    paddingTop: 10,
    paddingRight: 10,
    paddingBottom: 30,
    paddingLeft: 10,
  },
  graphPaper: {
    position: 'absolute',
    top: 54,
    left: 30,
    right: 10,
    bottom: 60,
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
  },
  gridLine: {
    position: 'absolute',
    height: 1,
    backgroundColor: isDarkMode ? 'rgba(9,132,227,0.12)' : 'rgba(73, 170, 174, 0.2)',
    left: 0,
  },
  yAxis: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 30,
    width: 30,
  },
  yAxisLabel: {
    position: 'absolute',
    fontSize: 10,
    textAlign: 'right',
    paddingRight: 5,
    color: isDarkMode ? '#BBB' : '#666',
  },
  barsContainer: {
    position: 'relative',
    height: '100%',
    flexDirection: 'row',
    alignItems: 'flex-end',
    overflow: 'hidden',
  },
  barContainer: {
    position: 'absolute',
    bottom: 0,
  },
  barMain: {
    width: '100%',
    borderRadius: 4,
    overflow: 'hidden',
  },
  barTopLight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 10,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  labelsContainer: {
    position: 'relative',
    height: 40,
    marginTop: 5,
  },
  subjectLabel: {
    position: 'absolute',
    fontSize: 10,
    width: 80,
    textAlign: 'center',
    bottom: 20,
    marginLeft: -30,
    color: isDarkMode ? '#BBB' : '#333',
    lineHeight: 14,
  },
  lineGraph: {
    position: 'absolute',
    top: 10,
    left: 30,
    right: 10,
    bottom: 30,
    pointerEvents: 'none',
    ...(Platform.OS === 'web'
      ? {
          left: 30,
          right: 10,
          // Fix for web: ensure line stays within chart bounds
          width: 'auto',
        }
      : {}),
  },
  lineSegment: {
    position: 'absolute',
    height: 2,
    backgroundColor: '#FF6347',
    transformOrigin: '0 0',
    ...(Platform.OS === 'web'
      ? {
          zIndex: 2 // ensure line is above grid
        }
      : {}),
  },
  dataPoint: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: isDarkMode ? '#23262F' : '#fff',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 2,
    elevation: 2,
    zIndex: 3, // ensure data points are above lines
  },
  combinedCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginVertical: 15,
    alignSelf: 'center',
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    width: '95%',
    maxWidth: 1100,
    minWidth: 0,
    flexWrap: 'wrap',
    marginHorizontal: 8, // add consistent horizontal spacing
  },
  feeContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between', // Distributes space between cards
    marginBottom: 15,
    paddingLeft: 0,
    width: '100%',
    flexWrap: 'nowrap', // CRITICAL: Prevent wrapping
    gap: 8, // Reduced gap for tighter fit (was 4)
    alignItems: 'flex-start', // Align cards to top
  },
  feeCard: {
    backgroundColor: isDarkMode ? '#181A20' : '#F5F5F5',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
    flex: 1, // Each card takes equal share of available width
    minWidth: 0, // Allow shrinking below default minimum
    maxWidth: '100%', // Prevent exceeding container
    marginHorizontal: 3, // Minimal horizontal margin
    marginBottom: 8,
  },
  pieContainer: {
    alignItems: 'center',
    marginBottom: 15,
    ...(Platform.OS === 'web'
      ? {
          width: '100%',
          maxWidth: '100%',
          minWidth: 320,
          alignSelf: 'center',
          boxSizing: 'border-box',
          display: 'flex',
        }
      : {}),
  },
  legendContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 15,
    flexWrap: 'wrap',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 8,
    marginVertical: 4,
  },
  legendColor: {
    width: 14,
    height: 14,
    borderRadius: 7,
    marginRight: 6,
  },
  legendText: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#333333',
  },
  notificationCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    padding: 18,
    borderRadius: 12,
    marginVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    alignSelf: 'center',
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    width: '95%',
    maxWidth: 1100,
    minWidth: 0,
    flexWrap: 'wrap',
    marginHorizontal: 8, // add consistent horizontal spacing
  },
  websiteButtonText: {
    fontSize: 15, // reduced font size
    fontWeight: 'bold',
    color: isDarkMode ? '#FFF' : '#FFF',
    marginRight: 8,
  },
  notificationCardText: {
    fontSize: 15, // reduced font size
    fontWeight: '600',
    color: isDarkMode ? '#FFF' : '#333',
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: isDarkMode ? '#181A20' : 'rgba(255,255,255,0.9)',
  },
  errorText: {
    fontSize: 16,
    color: 'red',
    textAlign: 'center',
    padding: 20,
  },
  modalContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.7)',
  },
  modalContent: {
    width: '95%',
    maxWidth: 400,
    backgroundColor: isDarkMode ? '#23262F' : 'white',
    borderRadius: 16,
    padding: 25,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
    elevation: 10,
    alignSelf: 'center',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 25,
    textAlign: 'center',
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: isDarkMode ? '#23262F' : '#f0f0f0',
  },
  modalOptionText: {
    marginLeft: 18,
    fontSize: 17,
    color: isDarkMode ? '#BBB' : '#444',
  },
  avatarSectionTitle: {
    marginTop: 20,
    marginBottom: 15,
    fontSize: 17,
    fontWeight: '800',
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  avatarList: {
    paddingVertical: 12,
  },
  avatarImage: {
    width: 65,
    height: 65,
    borderRadius: 32.5,
    marginRight: 12,
    borderWidth: 3,
    borderColor: isDarkMode ? '#0984e3' : '#037f8c',
  },
  modalCloseButton: {
    marginTop: 25,
    padding: 12,
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    borderRadius: 8,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 3,
  },
  modalCloseButtonText: {
    color: 'white',
    fontSize: 17,
    fontWeight: 'bold',
  },
});

export default Home;