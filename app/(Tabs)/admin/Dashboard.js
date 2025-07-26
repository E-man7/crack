import React, { useState, useEffect } from 'react';
import { StatusBar, View, TouchableOpacity, Alert, Text, Dimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
import { useNavigation } from '@react-navigation/native';

const { width, height } = Dimensions.get('window');

const Dashboard = () => {
  const navigation = useNavigation();
  const [stats, setStats] = useState({
    totalStudents: 0,
    totalTeachers: 0,
    totalParents: 0,
    presentToday: 0,
    absentToday: 0,
    lateToday: 0,
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchDashboardStats();
  }, []);

  const fetchDashboardStats = async () => {
    try {
      setLoading(true);
      // Get total students
      const { count: studentsCount } = await supabase
        .from('students')
        .select('*', { count: 'exact', head: true });
      // Get total teachers
      const { count: teachersCount } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'teacher');
      // Get total parents
      const { count: parentsCount } = await supabase
        .from('users')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'parent');
      // Get today's attendance
      const today = new Date().toISOString().split('T')[0];
      const { data: todayAttendance } = await supabase
        .from('attendance')
        .select('status')
        .eq('date', today);
      const presentCount = todayAttendance?.filter(a => a.status === 'present').length || 0;
      const absentCount = todayAttendance?.filter(a => a.status === 'absent').length || 0;
      const lateCount = todayAttendance?.filter(a => a.status === 'late').length || 0;
      setStats({
        totalStudents: studentsCount || 0,
        totalTeachers: teachersCount || 0,
        totalParents: parentsCount || 0,
        presentToday: presentCount,
        absentToday: absentCount,
        lateToday: lateCount,
      });
    } catch (error) {
      console.error('Error fetching dashboard stats:', error);
      Alert.alert('Error', 'Failed to load dashboard data');
    } finally {
      setLoading(false);
    }
  };

  const StatCard = ({ title, value, icon, color }) => (
    <View style={{
      flex: 1,
      backgroundColor: 'white',
      borderRadius: 12,
      padding: 16,
      marginHorizontal: 4,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.1,
      shadowRadius: 3.84,
      elevation: 5,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Icon name={icon} size={24} color={color} />
        <Text style={{ fontSize: 12, fontWeight: '500', color: color }}>
          {title}
        </Text>
      </View>
      <Text style={{ fontSize: 24, fontWeight: 'bold', color: '#111827' }}>
        {loading ? '...' : value}
      </Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#f9fafb' }}>
      <StatusBar barStyle="dark-content" backgroundColor="#ffffff" />
      {/* Header */}
      <View style={{ paddingHorizontal: 20, paddingTop: 48, paddingBottom: 16 }}>
        <Text style={{ fontSize: 32, fontWeight: 'bold', marginBottom: 8, color: '#111827' }}>
          Admin Dashboard
        </Text>
        <Text style={{ fontSize: 16, color: '#6b7280' }}>
          GPS Tracking Overview
        </Text>
      </View>
      {/* Stats Cards */}
      <View style={{ paddingHorizontal: 20, marginBottom: 24 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Overview Statistics
        </Text>
        <View style={{ flexDirection: 'row', marginBottom: 12 }}>
          <StatCard
            title="Total Students"
            value={stats.totalStudents}
            icon="account-group"
            color="#3b82f6"
          />
          <StatCard
            title="Total Teachers"
            value={stats.totalTeachers}
            icon="account-tie"
            color="#10b981"
          />
        </View>
        <View style={{ flexDirection: 'row', marginBottom: 12 }}>
          <StatCard
            title="Total Parents"
            value={stats.totalParents}
            icon="account-multiple"
            color="#f59e0b"
          />
          <StatCard
            title="Present Today"
            value={stats.presentToday}
            icon="check-circle"
            color="#10b981"
          />
        </View>
      </View>
      {/* Attendance Summary */}
      <View style={{ paddingHorizontal: 20, marginBottom: 24 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Today's Attendance
        </Text>
        <View style={{
          backgroundColor: 'white',
          borderRadius: 12,
          padding: 16,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.1,
          shadowRadius: 3.84,
          elevation: 5,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="check-circle" size={20} color="#10b981" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Present
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#10b981' }}>
              {stats.presentToday}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="clock-alert" size={20} color="#f59e0b" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Late
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#f59e0b' }}>
              {stats.lateToday}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Icon name="close-circle" size={20} color="#ef4444" />
              <Text style={{ marginLeft: 8, fontSize: 16, fontWeight: '600', color: '#111827' }}>
                Absent
              </Text>
            </View>
            <Text style={{ fontSize: 20, fontWeight: 'bold', color: '#ef4444' }}>
              {stats.absentToday}
            </Text>
          </View>
        </View>
      </View>
      {/* Quick Actions */}
      <View style={{ paddingHorizontal: 20 }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 12, color: '#111827' }}>
          Quick Actions
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <TouchableOpacity style={{
            backgroundColor: '#3b82f6',
            borderRadius: 8,
            padding: 16,
            marginRight: 12,
            marginBottom: 12,
            width: '47%',
          }}>
            <Icon name="account-plus" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Add Student</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#10b981',
            borderRadius: 8,
            padding: 16,
            marginBottom: 12,
            width: '47%',
          }}>
            <Icon name="map-marker-plus" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Create Zone</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#8b5cf6',
            borderRadius: 8,
            padding: 16,
            marginRight: 12,
            width: '47%',
          }}>
            <Icon name="chart-line" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Generate Report</Text>
          </TouchableOpacity>
          <TouchableOpacity style={{
            backgroundColor: '#f59e0b',
            borderRadius: 8,
            padding: 16,
            width: '47%',
          }}>
            <Icon name="cog" size={24} color="white" />
            <Text style={{ color: 'white', fontWeight: '600', marginTop: 8 }}>Settings</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

export default Dashboard; 