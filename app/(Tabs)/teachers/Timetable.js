import React, { useEffect, useState } from "react";
import supabase from "../../supabase";
import { Platform, View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';

const days = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];

// Get today's day name
const todayIdx = new Date().getDay(); // 0=Sunday, 1=Monday, ...
const todayName = days[(todayIdx + 6) % 7]; // shift so Monday=0

const Timetable = () => {
  const [schedule, setSchedule] = useState([]);
  const [selectedLesson, setSelectedLesson] = useState(null);

  useEffect(() => {
    fetchSchedule();
    // eslint-disable-next-line
  }, []);

  async function fetchSchedule() {
    const { data, error } = await supabase
      .from("lesson_schedule")
      .select("*")
      .order("lesson_order", { ascending: true });
    if (error) console.error(error);
    else setSchedule(data);
  }

  async function updateLesson(updated) {
    const { error } = await supabase
      .from("lesson_schedule")
      .update(updated)
      .eq("id", updated.id);

    if (error) {
      console.error(error);
      alert("Failed to update lesson");
    } else {
      fetchSchedule();
      setSelectedLesson(null);
    }
  }

  async function addLesson(newLesson) {
    const { error } = await supabase
      .from("lesson_schedule")
      .insert([newLesson]);

    if (error) {
      console.error(error);
      alert("Failed to add lesson");
    } else {
      fetchSchedule();
    }
  }

  function formatTime(t) {
    return t ? t.slice(0,5) : "";
  }

  const scheduleMap = schedule.reduce((acc, l) => {
    acc[`${l.day}-${l.lesson_order}`] = l;
    return acc;
  }, {});

  function getLesson(day, order) {
    return scheduleMap[`${day}-${order}`];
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
                  {[...Array(8)].map((_, order) => {
                    const lesson = getLesson(day, order + 1);
                    // Only show if lesson_type is not 'lesson'
                    if (!lesson || (lesson.lesson_type && lesson.lesson_type.toLowerCase() === 'lesson')) {
                      return (
                        <td
                          key={order}
                          className={
                            "border border-gray-400 px-2 py-1" +
                            (day === todayName ? " bg-yellow-100" : "")
                          }
                        >
                          {/* empty cell */}
                        </td>
                      );
                    }
                    return (
                      <td
                        key={order}
                        className={
                          "border border-gray-400 px-2 py-1 cursor-pointer hover:bg-gray-100" +
                          (day === todayName ? " bg-yellow-100" : "")
                        }
                        onClick={() => setSelectedLesson(lesson)}
                      >
                        <div>
                          <p className="font-semibold">{lesson.subject}</p>
                          <p className="text-xs">{lesson.lesson_type}</p>
                          <p className="text-xs">{lesson.start_time} - {lesson.end_time}</p>
                          {lesson.stream && (
                            <p className="text-xs text-blue-700">Stream: {lesson.stream}</p>
                          )}
                          {lesson.grade && (
                            <p className="text-xs text-green-700">Class: {lesson.grade}</p>
                          )}
                        </div>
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
              {[...Array(8)].map((_, order) => {
                const lesson = getLesson(day, order + 1);
                // Only show if lesson_type is not 'lesson'
                if (!lesson || (lesson.lesson_type && lesson.lesson_type.toLowerCase() === 'lesson')) {
                  return (
                    <View
                      key={order}
                      style={[
                        styles.cell,
                        day === todayName && styles.todayCell
                      ]}
                    >
                      {/* empty cell */}
                    </View>
                  );
                }
                return (
                  <View
                    key={order}
                    style={[
                      styles.cell,
                      day === todayName && styles.todayCell
                    ]}
                  >
                    <TouchableOpacity
                      onPress={() => setSelectedLesson(lesson)}
                      style={styles.lessonBox}
                      activeOpacity={0.7}
                    >
                      <Text style={styles.lessonSubject}>{lesson.subject}</Text>
                      <Text style={styles.lessonType}>{lesson.lesson_type}</Text>
                      <Text style={styles.lessonTime}>{lesson.start_time} - {lesson.end_time}</Text>
                      {lesson.stream ? (
                        <Text style={styles.lessonStream}>Stream: {lesson.stream}</Text>
                      ) : null}
                      {lesson.grade ? (
                        <Text style={styles.lessonGrade}>Class: {lesson.grade}</Text>
                      ) : null}
                    </TouchableOpacity>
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
          <Text>Type: {selectedLesson.lesson_type}</Text>
          <Text>Time: {selectedLesson.start_time} - {selectedLesson.end_time}</Text>
          {selectedLesson.stream && <Text>Stream: {selectedLesson.stream}</Text>}
          {selectedLesson.grade && <Text>Class: {selectedLesson.grade}</Text>}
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
});

export default Timetable;