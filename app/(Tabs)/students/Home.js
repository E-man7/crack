import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image, ScrollView, ActivityIndicator, TouchableOpacity, Linking, StatusBar, RefreshControl, useWindowDimensions, Alert, Platform, I18nManager } from 'react-native';
import supabase from '../../supabase';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { BarChart, ProgressChart } from 'react-native-chart-kit';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { Modal, FlatList } from 'react-native';
import { useTheme } from '../../ThemeContext'; // <-- Import useTheme
import profileUpload from '../../profileUpload';

const Home = ({ navigation }) => {
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [studentImage, setStudentImage] = useState(null);
  const [attendance, setAttendance] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [scoresData, setScoresData] = useState([]);
  const [refreshing, setRefreshing] = useState(false);
  const { width } = useWindowDimensions();
  const [showImagePickerModal, setShowImagePickerModal] = useState(false);
  const [avatars, setAvatars] = useState([]);
  const [loadingAvatars, setLoadingAvatars] = useState(false);
  const [schoolWebsite, setSchoolWebsite] = useState('');
  const { isDarkMode } = useTheme();
  const styles = getStyles(isDarkMode);

  // --- PerformanceChart ---
  const PerformanceChart = ({ data, chartWidth, chartHeight }) => {
    const barWidth = (chartWidth - 50) / data.labels.length;
    const maxValue = Math.max(...data.datasets[0].data, 100);
    let prevX = 0;
    let prevY = 0;
    const isRTL = I18nManager.isRTL;

    const hexToRgb = (hex) => {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      return [r, g, b];
    };

    const renderGridLines = () => {
      return [0, 25, 50, 75, 100].map((value, index) => (
        <View
          key={`grid-${index}`}
          style={[
            styles.gridLine,
            {
              top: ((100 - value) / 100) * (chartHeight - 40),
              width: chartWidth - 10,
            }
          ]}
        />
      ));
    };

    // Helper to get x position for LTR/RTL
    const getX = (index, offset = 0) => {
      if (isRTL) {
        return (data.labels.length - 1 - index) * barWidth + offset;
      }
      return index * barWidth + offset;
    };

    return (
      <View style={[styles.chartContainer, { width: chartWidth, height: chartHeight }]}>
        <View style={styles.graphPaper}>
          {renderGridLines()}
        </View>

        <View style={styles.yAxis}>
          {[0, 25, 50, 75, 100].map((value) => (
            <Text
              key={`y-label-${value}`}
              style={[
                styles.yAxisLabel,
                { top: ((100 - value) / 100) * (chartHeight - 40) - 0 }
              ]}
            >
              {value}%
            </Text>
          ))}
        </View>

        <View style={styles.barsContainer}>
          {data.datasets[0].data.map((value, index) => {
            const barHeight = (value / maxValue) * (chartHeight - 45);
            const barLeft = getX(index, barWidth * 0.2);
            return (
              <View
                key={`bar-${index}`}
                style={[
                  styles.barContainer,
                  isRTL
                    ? { right: barLeft, height: barHeight, width: barWidth * 0.5 }
                    : { left: barLeft, height: barHeight, width: barWidth * 0.5 }
                ]}
              >
                {/* Main bar with gradient */}
                <LinearGradient
                  colors={['#0A71F2', '#2196F3']}
                  style={[styles.barMain, { height: barHeight }]}
                  start={{ x: 55, y: 0 }}
                  end={{ x: 0, y: 5 }}
                >
                  <View style={styles.barTopLight} />
                </LinearGradient>
                <Text style={[styles.barValue, { bottom: barHeight + 5 }]}
                >
                  {value}%
                </Text>
              </View>
            );
          })}
        </View>

        <View style={styles.labelsContainer}>
          {data.labels.map((label, index) => {
            const labelLeft = getX(index, barWidth * 0.5 - 25);
            return (
              <Text
                key={`label-${index}`}
                style={[
                  styles.subjectLabel,
                  isRTL
                    ? { right: labelLeft }
                    : { left: labelLeft }
                ]}
                numberOfLines={2}
              >
                {label}
              </Text>
            );
          })}
        </View>

        <View style={styles.lineGraph}>
          {data.datasets[0].data.map((value, index) => {
            const x = getX(index, barWidth / 2);
            const y = chartHeight - 40 - (value / maxValue) * (chartHeight - 60);

            let lineSegment = null;
            if (index > 0) {
              lineSegment = (
                <View
                  style={[
                    styles.lineSegment,
                    ...(isRTL
                      ? [{ right: prevX + 4, top: prevY + 4 }]
                      : [{ left: prevX + 4, top: prevY + 4 }]),
                    {
                      width: Math.sqrt(Math.pow(x - prevX, 2) + Math.pow(y - prevY, 2)),
                      transform: [{ rotate: `${Math.atan2(y - prevY, x - prevX)}rad` }]
                    }
                  ]}
                />
              );
            }

            const dataPoint = (
              <View
                style={[
                  styles.dataPoint,
                  isRTL
                    ? { right: x - 8, top: y - 8 }
                    : { left: x - 8, top: y - 8 }
                ]}
              >
                <LinearGradient
                  colors={['#FF6347', '#FF4500']}
                  style={styles.dataPointInner}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                />
              </View>
            );

            prevX = x;
            prevY = y;

            return (
              <React.Fragment key={`point-${index}`}>
                {lineSegment}
                {dataPoint}
              </React.Fragment>
            );
          })}
        </View>
      </View>
    );
  };

  const fetchUserData = async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

      const { data: studentData, error: studentError } = await supabase
        .from('students')
        .select('*')
        .eq('adm_no', user.user_metadata.adm_no)
        .maybeSingle();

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
        .maybeSingle();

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
      console.error('Error fetching user data:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const fetchScoresAndSubjects = async () => {
    try {
      const { data: { user }, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;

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
      console.error('Error fetching scores and subjects:', error);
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
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={isDarkMode ? "#0984e3" : "#037f8c"} />
      </View>
    );
  }

  if (!userData) {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.errorText}>Failed to load user data.</Text>
      </View>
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

  return (
    <LinearGradient
      colors={isDarkMode ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8']}
      style={styles.container}
    >
      <StatusBar backgroundColor={isDarkMode ? "#181A20" : "#037f8c"} barStyle={isDarkMode ? "light-content" : "dark-content"} />

      {/* Static Header Section */}
      <View style={styles.staticHeader}>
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
        style={[
          styles.scrollContent,
          Platform.OS === 'web' ? { marginTop: 120 } : null // keep gap fix if you want
        ]}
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
              <Text style={styles.attendanceCardText}>Attendance</Text>
              <Text style={styles.attendancePercentageText}>
                {calculateAttendancePercentage()}%
              </Text>
            </View>
          </View>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => navigation.navigate('Progress')}>
          <View style={styles.performanceContainer}>
            <View style={styles.performanceCard}>
              <Text style={styles.performanceText}>Performance</Text>
              {subjects.length > 0 && scoresData.length > 0 ? (
                <PerformanceChart
                  data={barData}
                  chartWidth={width - 40}
                  chartHeight={220}
                />
              ) : (
                <Text style={styles.errorText}>No performance data available.</Text>
              )}
            </View>
          </View>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => navigation.navigate('Fee')}>
          <View style={styles.combinedCard}>
            <View style={styles.feeContainer}>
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

            <View style={styles.pieContainer}>
              <ProgressChart
                data={{
                  labels: ['Paid', 'Outstanding'],
                  data: [
                    paidFees / Math.max(1, totalFees),
                    outstandingFees / Math.max(1, totalFees)
                  ],
                }}
                width={width - 40}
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

        <TouchableOpacity onPress={() => navigation.navigate('Notifications')}>
          <View style={styles.notificationCard}>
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

            <TouchableOpacity style={styles.modalOption} onPress={pickFromGallery}>
              <Icon name="photo-library" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={styles.modalOptionText}>Choose from Gallery</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.modalOption} onPress={takePhoto}>
              <Icon name="camera-alt" size={24} color={isDarkMode ? "#0984e3" : "#037f8c"} />
              <Text style={styles.modalOptionText}>Take a Photo</Text>
            </TouchableOpacity>

            <Text style={styles.avatarSectionTitle}>Or select an avatar:</Text>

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
  },
  welcomeText: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFF', // Always white, even in light mode
    textShadowColor: isDarkMode ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.1)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  header: {
    flexDirection: 'row',
    backgroundColor: isDarkMode ? '#0984e3' : '#037f8c',
    padding: 15,
    paddingTop: 50,
    alignItems: 'center',
    borderRadius: 30,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 60,
    marginHorizontal: 20,
    marginVertical: 5,
    overflow: 'hidden',
  },
  imageContainer: {
    position: 'relative',
    marginRight: 20,
    marginBottom: 15,
    marginTop: -15,
  },
  profileImage: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 3,
    borderColor: '#ffffff',
  },
  placeholderImage: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 3,
    borderColor: '#ffffff',
    backgroundColor: isDarkMode ? '#23262F' : '#e0e0e0',
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileInfo: {
    flex: 4,
    marginBottom: 15,
    marginTop: -15,
  },
  name: {
    fontSize: 20,
    color: '#ffffff',
    fontWeight: '800',
    marginBottom: 8,
  },
  grade: {
    fontSize: 20,
    color: 'rgba(255,255,255,0.9)',
    fontWeight: '800',
    marginBottom: 4,
  },
  adm: {
    fontSize: 20,
    fontWeight: '800',
    color: 'rgba(255,255,255,0.9)',
  },
  websiteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 20,
    marginVertical: 35,
    backgroundColor: isDarkMode ? '#23262F' : '#037f8c', 
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 30,
    // Enhanced shadow
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
    padding: 15,
  },
  websiteButtonText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FFF', // Always white for best contrast
    marginRight: 8,
  },
  attendanceContainer: {
    paddingHorizontal: 20,
    marginVertical: 15,
  },
  attendanceCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    padding: 20,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    // Enhanced shadow
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
  },
  attendanceCardText: {
    fontSize: 16,
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  attendancePercentageText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  performanceContainer: {
    marginVertical: 15,
    paddingHorizontal: 15,
    alignItems: 'center',
  },
  performanceCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#49AAAE',
    padding: 30,
    borderRadius: 16,
    width: '110%',
    // Enhanced shadow
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
  },
  performanceText: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 12,
    textAlign: 'left',
    marginLeft: 10,
    color: '#fff',
  },
  chartContainer: {
    position: 'relative',
    backgroundColor: isDarkMode ? '#23262F' : '#ffffff',
    borderRadius: 8,
    paddingTop: 10,
    paddingLeft: 30,
    paddingRight: 10,
    paddingBottom: 30,
    marginBottom: 10,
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
  },
  barContainer: {
    position: 'absolute',
    bottom: 0,
  },
  barMain: {
    position: 'absolute',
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
    backgroundColor: isDarkMode ? 'rgba(9,132,227,0.12)' : 'rgba(75, 67, 67, 0.3)',
  },
  barShadow: {
    position: 'absolute',
    width: '200%',
    borderRadius: 4,
    opacity: 0.5,
  },
  barValue: {
    position: 'absolute',
    fontSize: 10,
    width: '100%',
    textAlign: 'center',
    fontWeight: 'bold',
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  labelsContainer: {
    position: 'relative',
    height: 40,
    marginTop: 5,
  },
  subjectLabel: {
    position: 'absolute',
    fontSize: 10,
    width: 100,
    textAlign: 'center',
    bottom: 20,
    marginLeft: -35,
    color: isDarkMode ? '#BBB' : '#333',
  },
  lineGraph: {
    position: 'absolute',
    top: 10,
    left: 30,
    right: 10,
    bottom: 30,
  },
  lineSegment: {
    position: 'absolute',
    height: 2,
    backgroundColor: '#FF6347',
    transformOrigin: '0 0',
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
  },
  dataPointInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  combinedCard: {
    backgroundColor: isDarkMode ? '#23262F' : '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginHorizontal: 15,
    marginVertical: 15,
    // Enhanced shadow
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
  },
  feeContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 15,
  },
  feeCard: {
    backgroundColor: isDarkMode ? '#181A20' : '#F5F5F5',
    padding: 15,
    borderRadius: 12,
    width: '30%',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  feeTitle: {
    fontSize: 14,
    color: isDarkMode ? '#BBB' : '#666666',
    marginBottom: 5,
  },
  feeValue: {
    fontSize: 18,
    fontWeight: '800',
    color: isDarkMode ? '#0984e3' : '#037f8c',
  },
  pieContainer: {
    alignItems: 'center',
    marginBottom: 15,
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
    marginHorizontal: 15,
    marginVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    // Enhanced shadow
    shadowColor: '#0984e3',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 16,
    elevation: 8,
  },
  notificationCardText: {
    fontSize: 16,
    fontWeight: '600',
    color: isDarkMode ? '#FFF' : '#333',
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
    width: '85%',
    backgroundColor: isDarkMode ? '#23262F' : 'white',
    borderRadius: 16,
    padding: 25,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.3,
    shadowRadius: 15,
    elevation: 10,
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