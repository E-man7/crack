import React, { useEffect, useState } from "react";
import supabase from "../../supabase";
import { Alert, Platform, View, Text, TouchableOpacity, ScrollView, StyleSheet, TextInput } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { getPeriodTime, dayName } from '../../../utils/lessonReminders';
import { loadTimetableSettings, computePeriodTimes, normalizeSettings } from '../../../utils/bellSchedule';
import Screen from '../../../components/layout/Screen';

const MAX_LESSONS_LIMIT = 12;

function notify(message) {
  Alert.alert(message); // in-app dialog on web too (utils/alertPolyfill.web.js)
}

const Timetable = () => {
  const isFocused = useIsFocused();
  const [teacher, setTeacher] = useState(null); // { id, tsc_number, subjects, max_lessons_per_day }
  const [schedule, setSchedule] = useState([]);
  const [selectedLesson, setSelectedLesson] = useState(null);
  const [subjects, setSubjects] = useState([]);
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [savingSubjects, setSavingSubjects] = useState(false);
  const [maxLessonsPerDay, setMaxLessonsPerDay] = useState('6');
  const [savingMaxLessons, setSavingMaxLessons] = useState(false);
  const [error, setError] = useState(null);
  const [settings, setSettings] = useState(() => normalizeSettings(null));

  // Today is recomputed on every render so the highlight moves at midnight.
  const todayName = dayName();

  useEffect(() => {
    if (isFocused) load();
    // eslint-disable-next-line
  }, [isFocused]);

  async function load() {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    const tscNumber = user?.user_metadata?.tsc_number;
    if (userError || !tscNumber) {
      setError("Could not identify your teacher account. Please sign in again.");
      return;
    }

    const [{ data: t, error: teacherError }, { data: subjectRows, error: subjectsError }] = await Promise.all([
      supabase
        .from("teachers")
        .select("id, tsc_number, school_id, subjects, max_lessons_per_day")
        .eq("tsc_number", tscNumber)
        .single(),
      supabase.from("subjects").select("id, subject_name").order("subject_name"),
    ]);
    if (teacherError || !t) {
      setError("Teacher record not found.");
      return;
    }
    if (subjectsError) console.error(subjectsError);
    const subjectList = subjectRows || [];

    setTeacher(t);
    setSubjects(subjectList);
    // Pre-select the subjects already saved, so "Save Subjects" never wipes them.
    const saved = Array.isArray(t.subjects) ? t.subjects : [];
    setSelectedSubjects(subjectList.filter(s => saved.includes(s.subject_name)).map(s => s.id));
    if (typeof t.max_lessons_per_day === 'number') setMaxLessonsPerDay(String(t.max_lessons_per_day));
    setSettings(await loadTimetableSettings(supabase, t.school_id));

    const { data, error: timetableError } = await supabase
      .from("timetable")
      .select("*")
      .eq("teacher_id", t.id)
      .order("period", { ascending: true });
    if (timetableError) {
      console.error(timetableError);
      setError("Failed to load your timetable.");
    } else {
      setSchedule(data || []);
      setError(null);
    }
  }

  async function saveTeacherSubjects() {
    if (!teacher) return notify("Could not get teacher credentials. Please sign in again.");
    setSavingSubjects(true);
    const subjectNames = subjects
      .filter(s => selectedSubjects.includes(s.id))
      .map(s => s.subject_name);

    const { error } = await supabase
      .from("teachers")
      .update({ subjects: subjectNames })
      .eq("id", teacher.id);

    setSavingSubjects(false);
    if (error) {
      console.error(error);
      notify("Failed to save subjects");
    } else {
      setTeacher(prev => ({ ...prev, subjects: subjectNames }));
      notify("Subjects saved!");
    }
  }

  async function saveMaxLessonsPerDay() {
    if (!teacher) return notify("Could not get teacher credentials. Please sign in again.");
    const value = parseInt(maxLessonsPerDay, 10);
    if (!Number.isInteger(value) || value < 1 || value > MAX_LESSONS_LIMIT) {
      return notify(`Max lessons per day must be between 1 and ${MAX_LESSONS_LIMIT}.`);
    }
    setSavingMaxLessons(true);
    const { error } = await supabase
      .from("teachers")
      .update({ max_lessons_per_day: value })
      .eq("id", teacher.id);
    setSavingMaxLessons(false);
    if (error) {
      console.error(error);
      notify("Failed to save max lessons per day");
    } else {
      notify("Max lessons per day saved!");
    }
  }

  function toggleSubject(id) {
    setSelectedSubjects(prev =>
      prev.includes(id)
        ? prev.filter(sid => sid !== id)
        : [...prev, id]
    );
  }

  // Map: day-period => lesson
  const scheduleMap = schedule.reduce((acc, l) => {
    acc[`${l.day}-${l.period}`] = l;
    return acc;
  }, {});

  function getLesson(day, period) {
    return scheduleMap[`${day}-${period}`];
  }

  // Days and times come from the school's saved bell schedule.
  const days = settings.days;
  // Show every period that has a lesson, even past periods_per_day.
  const periodCount = Math.max(settings.periods_per_day, ...schedule.map(l => Number(l.period) || 0));
  const periods = Array.from({ length: periodCount }, (_, i) => i + 1);
  const periodTimes = computePeriodTimes(settings, periodCount);

  function periodLabel(period) {
    const time = getPeriodTime(period, periodTimes);
    return time ? `P${period} · ${time.start}` : `P${period}`;
  }

  function lessonTimeText(lesson) {
    const time = getPeriodTime(lesson.period, periodTimes);
    return time ? `${time.start}–${time.end}` : `Period ${lesson.period}`;
  }

  // Native/modal editing not implemented for mobile; just show the timetable
  if (Platform.OS === 'web') {
    return (
      <div className="p-6">
        <h1 className="text-2xl font-bold mb-4">Lesson Timetable</h1>
        {error ? <p className="text-red-600 mb-2">{error}</p> : null}
        <div className="overflow-x-auto">
          <table className="table-auto border-collapse border border-gray-400 w-full text-sm">
            <thead>
              <tr className="bg-gray-200">
                <th className="border border-gray-400 px-2 py-1">Day</th>
                {periods.map(p => (
                  <th key={p} className="border border-gray-400 px-2 py-1 whitespace-nowrap">{periodLabel(p)}</th>
                ))}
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
                  {periods.map(period => {
                    const lesson = getLesson(day, period);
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
                            <p className="text-xs">{lessonTimeText(lesson)}</p>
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
        {selectedLesson && (
          <div className="mt-4 p-4 border border-gray-300 rounded">
            <p className="font-bold mb-1">Lesson Details</p>
            <p>Subject: {selectedLesson.subject}</p>
            <p>Class: {selectedLesson.class_name}</p>
            <p>Day: {selectedLesson.day}</p>
            <p>Time: {lessonTimeText(selectedLesson)} (period {selectedLesson.period})</p>
            <button className="mt-2 px-3 py-1 rounded bg-sky-700 text-white" onClick={() => setSelectedLesson(null)}>Close</button>
          </div>
        )}
      </div>
    );
  }

  // Native (mobile/tablet) view
  return (
    <Screen maxWidth={900} background="#f8f9fa" keyboard>
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Lesson Timetable</Text>
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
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
          value={maxLessonsPerDay}
          onChangeText={v => setMaxLessonsPerDay(v.replace(/[^0-9]/g, ''))}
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
          <View style={styles.row}>
            <Text style={[styles.cell, styles.bold, styles.headerCell]}>Day</Text>
            {periods.map(p => (
              <Text key={p} style={[styles.cell, styles.bold, styles.headerCell]}>{periodLabel(p)}</Text>
            ))}
          </View>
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
              {periods.map(period => {
                const lesson = getLesson(day, period);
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
                        <Text style={styles.lessonTime}>{lessonTimeText(lesson)}</Text>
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
          <Text>Time: {lessonTimeText(selectedLesson)} (period {selectedLesson.period})</Text>
          <TouchableOpacity onPress={() => setSelectedLesson(null)} style={styles.closeBtn}>
            <Text style={{color: '#fff'}}>Close</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
    </Screen>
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
  errorText: { color: '#dc2626', textAlign: 'center', marginBottom: 12 },
  selectedLesson: {
    marginTop: 20, backgroundColor: '#fff', padding: 16, borderRadius: 8,
    elevation: 2, // Android
    shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, // iOS and web
  },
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
  maxLessonsInput: { minWidth: 48, minHeight: 44, paddingHorizontal: 6, borderWidth: 1, borderColor: '#ccc', borderRadius: 6, textAlign: 'center', marginRight: 8, backgroundColor: '#e0e7ff' },
});

export default Timetable;