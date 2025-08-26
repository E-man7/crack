import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../supabase';
// Add this to access env variables if needed elsewhere
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

import tw from 'twrnc';

const TransportReports = () => {
  const [loading, setLoading] = useState(true);
  const [completedRoutes, setCompletedRoutes] = useState(0);
  const [studentsTransported, setStudentsTransported] = useState(0);
  const [busesUsed, setBusesUsed] = useState(0);
  const [busesIdle, setBusesIdle] = useState(0);
  const [routeHistory, setRouteHistory] = useState([]);
  const [studentTravel, setStudentTravel] = useState([]);
  const [gpsLogs, setGpsLogs] = useState([]);
  const [weeklyRoutes, setWeeklyRoutes] = useState(0);
  const [monthlyRoutes, setMonthlyRoutes] = useState(0);
  const [busUsage, setBusUsage] = useState([]);
  const [staffAssignments, setStaffAssignments] = useState([]);
  const [exceptions, setExceptions] = useState([]);

  useEffect(() => {
    fetchReports();
    fetchBusUsage();
    fetchStaffAssignments();
    fetchExceptions();
  }, []);

  const fetchBusUsage = async () => {
    // Example: fetch from a 'bus_usage_logs' table
    const { data } = await supabase.from('bus_usage_logs').select('*').order('date', { ascending: false }).limit(10);
    setBusUsage(data || []);
  };

  const fetchStaffAssignments = async () => {
    // Example: fetch from a 'route_assignments' table
    const { data } = await supabase.from('route_assignments').select('*,teachers(*)').order('assignment_date', { ascending: false }).limit(10);
    setStaffAssignments(data || []);
  };

  const fetchExceptions = async () => {
    // Example: fetch from a 'transport_notifications' table where type is 'exception'
    const { data } = await supabase.from('transport_notifications').select('*').eq('type', 'exception').order('created_at', { ascending: false }).limit(10);
    setExceptions(data || []);
  };

  const fetchReports = async () => {
    setLoading(true);
    const today = new Date().toISOString().split('T')[0];
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    // Completed routes today
    const { count: completed } = await supabase.from('routes').select('*', { count: 'exact', head: true }).eq('status', 'completed').gte('created_at', today);
    setCompletedRoutes(completed || 0);
    // Students transported today
    const { count: studentsCount } = await supabase.from('student_route_status').select('*', { count: 'exact', head: true }).eq('status', 'completed').gte('created_at', today);
    setStudentsTransported(studentsCount || 0);
    // Buses used vs idle
    const { data: buses } = await supabase.from('busses').select('*');
    const { data: usedBuses } = await supabase.from('route_assignments').select('bus_id').eq('assignment_date', today);
    setBusesUsed(usedBuses ? new Set(usedBuses.map(b => b.bus_id)).size : 0);
    setBusesIdle(buses ? buses.length - (usedBuses ? new Set(usedBuses.map(b => b.bus_id)).size : 0) : 0);
    // Route history
    const { data: history } = await supabase.from('routes').select('*,route_assignments(*,busses(*),teachers(*))').order('created_at', { ascending: false }).limit(10);
    setRouteHistory(history || []);
    // Student travel records
    const { data: travel } = await supabase.from('student_route_status').select('*,students(*)').order('created_at', { ascending: false }).limit(10);
    setStudentTravel(travel || []);
    // GPS logs (last 10)
    const { data: logs } = await supabase.from('gps_logs').select('*').order('created_at', { ascending: false }).limit(10);
    setGpsLogs(logs || []);
    // Weekly/monthly completed routes
    const { count: weekly } = await supabase.from('routes').select('*', { count: 'exact', head: true }).eq('status', 'completed').gte('created_at', weekAgo);
    setWeeklyRoutes(weekly || 0);
    const { count: monthly } = await supabase.from('routes').select('*', { count: 'exact', head: true }).eq('status', 'completed').gte('created_at', monthAgo);
    setMonthlyRoutes(monthly || 0);
    setLoading(false);
  };

  return (
    <View style={tw`flex-1 bg-gray-50`}>
      <ScrollView style={tw`flex-1`} contentContainerStyle={tw`pb-8`}>
        <View style={tw`px-5 pt-12 pb-4`}>
          <Text style={tw`text-3xl font-bold mb-2 text-gray-900`}>Transport Reports</Text>
          <Text style={tw`text-gray-500 text-base`}>Daily and historical transport data</Text>
        </View>
        {/* Daily Transport Summary */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Daily Transport Summary</Text>
          <View style={tw`flex-row mb-2`}>
            <View style={tw`flex-1 bg-white rounded-lg p-4 mr-2`}>
              <Icon name="check-circle" size={28} color="#10b981" />
              <Text style={tw`text-xs text-gray-500 mt-2`}>Routes Completed</Text>
              <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : completedRoutes}</Text>
            </View>
            <View style={tw`flex-1 bg-white rounded-lg p-4`}>
              <Icon name="account-group" size={28} color="#3b82f6" />
              <Text style={tw`text-xs text-gray-500 mt-2`}>Students Transported</Text>
              <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : studentsTransported}</Text>
            </View>
          </View>
          <View style={tw`flex-row`}>
            <View style={tw`flex-1 bg-white rounded-lg p-4 mr-2`}>
              <Icon name="bus" size={28} color="#f59e0b" />
              <Text style={tw`text-xs text-gray-500 mt-2`}>Buses Used</Text>
              <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : busesUsed}</Text>
            </View>
            <View style={tw`flex-1 bg-white rounded-lg p-4`}>
              <Icon name="bus-alert" size={28} color="#ef4444" />
              <Text style={tw`text-xs text-gray-500 mt-2`}>Buses Idle</Text>
              <Text style={tw`text-xl font-bold text-gray-900`}>{loading ? '...' : busesIdle}</Text>
            </View>
          </View>
        </View>
        {/* Weekly/Monthly Summary */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Weekly/Monthly Summary</Text>
          <Text style={tw`text-gray-700`}>Completed routes this week: {loading ? '...' : weeklyRoutes}</Text>
          <Text style={tw`text-gray-700`}>Completed routes this month: {loading ? '...' : monthlyRoutes}</Text>
        </View>
        {/* Route History */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Route History</Text>
          {routeHistory.map(r => (
            <View key={r.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-gray-900`}>{r.name}</Text>
              <Text style={tw`text-xs text-gray-500`}>Status: {r.status}</Text>
              <Text style={tw`text-xs text-gray-500`}>Bus: {r.bus_id}</Text>
            </View>
          ))}
        </View>
        {/* Student Travel Records */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Student Travel Records</Text>
          {studentTravel.map(s => (
            <View key={s.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-gray-900`}>{s.students?.full_name || s.student_adm_no}</Text>
              <Text style={tw`text-xs text-gray-500`}>Boarded: {s.boarded ? 'Yes' : 'No'} | Alighted: {s.alighted ? 'Yes' : 'No'}</Text>
              <Text style={tw`text-xs text-gray-500`}>Status: {s.status}</Text>
            </View>
          ))}
        </View>
        {/* GPS Playback */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>GPS Playback (Recent)</Text>
          {gpsLogs.map(g => (
            <View key={g.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`text-xs text-gray-500`}>Bus: {g.bus_id} | Route: {g.route_id}</Text>
              <Text style={tw`text-xs text-gray-500`}>Lat: {g.latitude}, Lng: {g.longitude}</Text>
              <Text style={tw`text-xs text-gray-500`}>Speed: {g.speed} | Heading: {g.heading}</Text>
            </View>
          ))}
        </View>
        {/* Bus Usage Logs */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Bus Usage Logs</Text>
          {busUsage.length === 0 && <Text style={tw`text-gray-500`}>No bus usage logs.</Text>}
          {busUsage.map(log => (
            <View key={log.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`text-xs text-gray-500`}>Bus: {log.bus_id} | Route: {log.route_id}</Text>
              <Text style={tw`text-xs text-gray-500`}>Duration: {log.duration} | Distance: {log.distance}km | Fuel: {log.fuel_estimate}L</Text>
              <Text style={tw`text-xs text-gray-400`}>{log.date}</Text>
            </View>
          ))}
        </View>
        {/* Staff Assignment History */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Staff Assignment History</Text>
          {staffAssignments.length === 0 && <Text style={tw`text-gray-500`}>No staff assignments.</Text>}
          {staffAssignments.map(a => (
            <View key={a.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`text-xs text-gray-500`}>Route: {a.route_id} | Bus: {a.bus_id}</Text>
              <Text style={tw`text-xs text-gray-500`}>Teacher: {a.teachers?.full_name || a.staff_id}</Text>
              <Text style={tw`text-xs text-gray-400`}>{a.assignment_date}</Text>
            </View>
          ))}
        </View>
        {/* Exceptions */}
        <View style={tw`px-5 mb-4`}>
          <Text style={tw`text-lg font-semibold mb-2 text-gray-900`}>Exceptions</Text>
          {exceptions.length === 0 && <Text style={tw`text-gray-500`}>No exceptions.</Text>}
          {exceptions.map(e => (
            <View key={e.id} style={tw`bg-white rounded-lg p-3 mb-2`}>
              <Text style={tw`font-semibold text-red-700`}>{e.type}</Text>
              <Text style={tw`text-xs text-gray-500`}>{e.message}</Text>
              <Text style={tw`text-xs text-gray-400`}>{new Date(e.created_at).toLocaleString()}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      {loading && <ActivityIndicator style={tw`absolute top-1/2 left-1/2`} />}
    </View>
  );
};

export default TransportReports;
