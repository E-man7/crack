import React, { useEffect, useState } from "react";
import supabase from "../../supabase";
import { Platform, View, Text, TouchableOpacity, ScrollView, StyleSheet, TextInput } from 'react-native';

const days = ["Monday","Tuesday","Wednesday","Thursday","Friday"]; // Only weekdays

// Get today's day name (only highlight if today is a weekday)
const todayIdx = new Date().getDay(); // 0=Sunday, 1=Monday, ...
const todayName = days[todayIdx - 1]; // Monday=1, ..., Friday=5; returns undefined on weekends

const Timetable = () => {
  const [schedule, setSchedule] = useState([]);
  const [selectedLesson, setSelectedLesson] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [savingSubjects, setSavingSubjects] = useState(false);
  const [maxLessonsPerDay, setMaxLessonsPerDay] = useState(6);
  const [savingMaxLessons, setSavingMaxLessons] = useState(false);

  useEffect(() => {
    fetchSchedule();
    fetchSubjects();
    fetchTeacherMaxLessons();
    // eslint-disable-next-line
  }, []);

  // Fetch timetable for the current teacher
  async function fetchSchedule() {
    // Get teacher id from Supabase auth
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return;
    const tscNumber = user.user_metadata?.tsc_number;
    if (!tscNumber) return;
    // Get teacher's id from teachers table
    const { data: teacher, error: teacherError } = await supabase
      .from("teachers")
      .select("id")
      .eq("tsc_number", tscNumber)
      .single();
    if (teacherError || !teacher) return;
    // Fetch timetable rows for this teacher
    const { data, error } = await supabase
      .from("timetable")
      .select("*")
      .eq("teacher_id", teacher.id)
      .order("day", { ascending: true })
      .order("period", { ascending: true });
    if (error) console.error(error);
    else setSchedule(data);
  }

  async function fetchSubjects() {
    const { data, error } = await supabase
      .from("subjects")
      .select("id, subject_name");
    if (error) console.error(error);
    else setSubjects(data);
  }

  async function fetchTeacherMaxLessons() {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return;
    const tscNumber = user.user_metadata?.tsc_number;
    if (!tscNumber) return;
    const { data, error } = await supabase
      .from("teachers")
      .select("max_lessons_per_day")
      .eq("tsc_number", tscNumber)
      .single();
    if (!error && data && typeof data.max_lessons_per_day === 'number') {
      setMaxLessonsPerDay(data.max_lessons_per_day);
    }
  }

  async function saveTeacherSubjects() {
    setSavingSubjects(true);
    // Get current teacher's tsc_number from Supabase auth
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      setSavingSubjects(false);
      alert("Could not get teacher credentials. Please sign in again.");
      return;
    }
    const tscNumber = user.user_metadata?.tsc_number;
    if (!tscNumber) {
      setSavingSubjects(false);
      alert("No TSC number found in your profile.");
      return;
    }
    const subjectNames = subjects
      .filter(s => selectedSubjects.includes(s.id))
      .map(s => s.subject_name);

    const { error } = await supabase
      .from("teachers")
      .update({ subjects: subjectNames })
      .eq("tsc_number", tscNumber);

    setSavingSubjects(false);
    if (error) {
      alert("Failed to save subjects");
      console.error(error);
    } else {
      alert("Subjects saved!");
    }
  }

  async function saveMaxLessonsPerDay() {
    setSavingMaxLessons(true);
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      setSavingMaxLessons(false);
      alert("Could not get teacher credentials. Please sign in again.");
      return;
    }
    const tscNumber = user.user_metadata?.tsc_number;
    if (!tscNumber) {
      setSavingMaxLessons(false);
      alert("No TSC number found in your profile.");
      return;
    }
    const { error } = await supabase
      .from("teachers")
      .update({ max_lessons_per_day: maxLessonsPerDay })
      .eq("tsc_number", tscNumber);
    setSavingMaxLessons(false);
    if (error) {
      alert("Failed to save max lessons per day");
      console.error(error);
    } else {
      alert("Max lessons per day saved!");
    }
  }

  function toggleSubject(id) {
    setSelectedSubjects(prev =>
      prev.includes(id)
        ? prev.filter(sid => sid !== id)
        : [...prev, id]
    );
  }

  function formatTime(t) {
    return t ? t.slice(0,5) : "";
  }

  // Map: day-period => lesson
  const scheduleMap = schedule.reduce((acc, l) => {
    acc[`${l.day}-${l.period}`] = l;
    return acc;
  }, {});

  function getLesson(day, period) {
    return scheduleMap[`${day}-${period}`];
  }

  // Native/modal editing not implemented for mobile; just show the timetable
  if (Platform.OS === 'web') {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold mb-4">Lesson Timetable</h1>
        <div className="overflow-x-auto">
          <table className="table-auto border-collapse border border-gray-400 w-full text-sm">
            <thead>
              <tr className="bg-gray-200">
                <th className="border border-gray-400 px-2 py-1">Day</th>
                {/* Removed period counter columns */}
              </tr>
            </thead>
            <tbody>
              {days.map(day => (
                <tr key={day}>
                  <td
                    className={
                      "border border-gray-400 px-2 py-1 font-bold" +
                      (day === todayName ? " bg-yellow-200" : "")
                    }
                  >
                    {day}
                  </td>
                  {[...Array(8)].map((_, period) => {
                    const lesson = getLesson(day, period + 1);
                    // Always render the cell, show info if lesson exists
                    return (
                      <td
                        key={period}
                        className={
                          "border border-gray-400 px-2 py-1" +
                          (day === todayName ? " bg-yellow-100" : "")
                        }
                        onClick={lesson ? () => setSelectedLesson(lesson) : undefined}
                        style={{ cursor: lesson ? "pointer" : "default" }}
                      >
                        {lesson ? (
                          <div>
                            <p className="font-semibold">{lesson.subject}</p>
                            <p className="text-xs">Class: {lesson.class_name}</p>
                            <p className="text-xs">Period: {lesson.period}</p>
                          </div>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Native (mobile/tablet) view
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Lesson Timetable</Text>
      {/* Subject selection section */}
      <View style={styles.subjectSection}>
        <Text style={styles.subjectSectionTitle}>Select Subjects You Teach</Text>
        <View style={styles.subjectList}>
          {subjects.map(subj => (
            <TouchableOpacity
              key={subj.id}
              style={[
                styles.subjectItem,
                selectedSubjects.includes(subj.id) && styles.subjectItemSelected
              ]}
              onPress={() => toggleSubject(subj.id)}
              activeOpacity={0.7}
            >
              <Text style={styles.subjectText}>{subj.subject_name}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <TouchableOpacity
          style={styles.saveBtn}
          onPress={saveTeacherSubjects}
          disabled={savingSubjects}
        >
          <Text style={{color: '#fff'}}>
            {savingSubjects ? "Saving..." : "Save Subjects"}
          </Text>
        </TouchableOpacity>
      </View>
      {/* Max lessons per day section */}
      <View style={styles.maxLessonsSection}>
        <Text style={styles.maxLessonsLabel}>Max Lessons Per Day:</Text>
        <TextInput
          style={styles.maxLessonsInput}
          keyboardType="number-pad"
          value={String(maxLessonsPerDay)}
          onChangeText={v => setMaxLessonsPerDay(Number(v.replace(/[^0-9]/g, '')))}
          maxLength={2}
        />
        <TouchableOpacity
          style={styles.saveBtn}
          onPress={saveMaxLessonsPerDay}
          disabled={savingMaxLessons}
        >
          <Text style={{color: '#fff'}}>
            {savingMaxLessons ? "Saving..." : "Save"}
          </Text>
        </TouchableOpacity>
      </View>
      <ScrollView horizontal>
        <View>
          {/* Removed period counter row */}
          {days.map(day => (
            <View key={day} style={styles.row}>
              <Text
                style={[
                  styles.cell,
                  styles.bold,
                  styles.headerCell,
                  day === todayName && styles.todayHeader
                ]}
              >
                {day}
              </Text>
              {[...Array(8)].map((_, period) => {
                const lesson = getLesson(day, period + 1);
                // Always render the cell, show info if lesson exists
                return (
                  <View
                    key={period}
                    style={[
                      styles.cell,
                      day === todayName && styles.todayCell
                    ]}
                  >
                    {lesson ? (
                      <TouchableOpacity
                        onPress={() => setSelectedLesson(lesson)}
                        style={styles.lessonBox}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.lessonSubject}>{lesson.subject}</Text>
                        <Text style={styles.lessonType}>Class: {lesson.class_name}</Text>
                        <Text style={styles.lessonTime}>Period: {lesson.period}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
      {selectedLesson && (
        <View style={styles.selectedLesson}>
          <Text style={styles.selectedTitle}>Lesson Details</Text>
          <Text>Subject: {selectedLesson.subject}</Text>
          <Text>Class: {selectedLesson.class_name}</Text>
          <Text>Day: {selectedLesson.day}</Text>
          <Text>Period: {selectedLesson.period}</Text>
          <TouchableOpacity onPress={() => setSelectedLesson(null)} style={styles.closeBtn}>
            <Text style={{color: '#fff'}}>Close</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8f9fa' },
  content: { padding: 16 },
  title: { fontSize: 22, fontWeight: 'bold', marginBottom: 16, textAlign: 'center' },
  row: { flexDirection: 'row' },
  cell: { minWidth: 90, padding: 8, borderWidth: 1, borderColor: '#ccc', alignItems: 'center', justifyContent: 'center' },
  headerCell: { backgroundColor: '#e2e8f0', fontWeight: 'bold', textAlign: 'center' },
  bold: { fontWeight: 'bold', textAlign: 'center' },
  lessonBox: { backgroundColor: '#e0f2fe', borderRadius: 6, padding: 4, alignItems: 'center' },
  lessonSubject: { fontWeight: 'bold', color: '#0369a1' },
  lessonType: { fontSize: 12, color: '#334155' },
  lessonTime: { fontSize: 12, color: '#64748b' },
  empty: { color: '#cbd5e1', textAlign: 'center' },
  selectedLesson: { marginTop: 20, backgroundColor: '#fff', padding: 16, borderRadius: 8, elevation: 2 },
  selectedTitle: { fontWeight: 'bold', fontSize: 16, marginBottom: 8 },
  closeBtn: { marginTop: 10, backgroundColor: '#0369a1', padding: 8, borderRadius: 6, alignItems: 'center' },
  lessonStream: { fontSize: 12, color: '#2563eb' },
  lessonGrade: { fontSize: 12, color: '#16a34a' },
  todayHeader: { backgroundColor: '#fde68a' }, // yellow-200
  todayCell: { backgroundColor: '#fef9c3' },   // yellow-100
  subjectSection: { marginBottom: 20, backgroundColor: '#fff', padding: 12, borderRadius: 8, elevation: 1 },
  subjectSectionTitle: { fontWeight: 'bold', fontSize: 16, marginBottom: 8 },
  subjectList: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 },
  subjectItem: { backgroundColor: '#e0e7ff', padding: 8, borderRadius: 6, margin: 4 },
  subjectItemSelected: { backgroundColor: '#6366f1' },
  subjectText: { color: '#1e293b' },
  saveBtn: { backgroundColor: '#0369a1', padding: 8, borderRadius: 6, alignItems: 'center' },
  maxLessonsSection: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, backgroundColor: '#fff', padding: 10, borderRadius: 8, elevation: 1 },
  maxLessonsLabel: { fontWeight: 'bold', fontSize: 15, marginRight: 8 },
  maxLessonsInput: { width: 40, height: 32, borderWidth: 1, borderColor: '#ccc', borderRadius: 6, textAlign: 'center', marginRight: 8, backgroundColor: '#e0e7ff' },
});

export default Timetable;