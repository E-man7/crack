import React, { useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, TextInput } from "react-native";

type LeaveRequest = {
  id: number;
  teacher: string;
  date: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
};

type LessonCoverage = {
  teacher: string;
  subject: string;
  lessonsPlanned: number;
  lessonsCompleted: number;
};

type TeacherPerformance = {
  teacher: string;
  attendance: number;
  performance: string;
};

const mockLeaveRequests: LeaveRequest[] = [
  { id: 1, teacher: "Mr. Smith", date: "2024-06-10", reason: "Medical", status: "pending" },
  { id: 2, teacher: "Ms. Lee", date: "2024-06-12", reason: "Personal", status: "pending" },
];

const mockLessonCoverage: LessonCoverage[] = [
  { teacher: "Mr. Smith", subject: "Math", lessonsPlanned: 20, lessonsCompleted: 18 },
  { teacher: "Ms. Lee", subject: "Science", lessonsPlanned: 22, lessonsCompleted: 22 },
];

const mockPerformance: TeacherPerformance[] = [
  { teacher: "Mr. Smith", attendance: 95, performance: "Excellent" },
  { teacher: "Ms. Lee", attendance: 98, performance: "Very Good" },
];

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, backgroundColor: "#f8fafc" },
  heading: { fontSize: 22, fontWeight: "bold", marginBottom: 12, color: "#1976d2" },
  section: { marginBottom: 18 },
  subheading: { fontSize: 16, fontWeight: "bold", marginBottom: 8, color: "#333" },
  listItem: { fontSize: 15, marginBottom: 4, color: "#333" },
  button: { backgroundColor: "#1976d2", padding: 8, borderRadius: 4, marginRight: 8, marginTop: 8 },
  buttonText: { color: "#fff", fontWeight: "bold" },
  actionButton: { backgroundColor: "#10b981", padding: 6, borderRadius: 4, marginLeft: 8 },
  rejectButton: { backgroundColor: "#ef4444", padding: 6, borderRadius: 4, marginLeft: 4 },
  actionText: { color: "#fff", fontWeight: "bold" },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 4, padding: 8, width: "60%" },
  announcement: { color: "blue", marginTop: 4 },
});

const StaffManagement: React.FC = () => {
  const [leaveRequests, setLeaveRequests] = useState(mockLeaveRequests);
  const [announcement, setAnnouncement] = useState("");
  const [sentAnnouncements, setSentAnnouncements] = useState<string[]>([]);

  const handleLeaveAction = (id: number, action: "approved" | "rejected") => {
    setLeaveRequests(reqs =>
      reqs.map(r => r.id === id ? { ...r, status: action } : r)
    );
  };

  const handleSendAnnouncement = () => {
    if (announcement.trim()) {
      setSentAnnouncements(msgs => [...msgs, announcement]);
      setAnnouncement("");
    }
  };

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.heading}>Staff Management</Text>
      <View style={styles.section}>
        <Text style={styles.subheading}>Teacher Leave Requests</Text>
        {leaveRequests.map(req => (
          <View key={req.id} style={{ marginBottom: 8 }}>
            <Text style={styles.listItem}>
              {req.teacher} - {req.date} ({req.reason}) [{req.status}]
            </Text>
            {req.status === "pending" && (
              <View style={{ flexDirection: "row" }}>
                <TouchableOpacity style={styles.actionButton} onPress={() => handleLeaveAction(req.id, "approved")}>
                  <Text style={styles.actionText}>Approve</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.rejectButton} onPress={() => handleLeaveAction(req.id, "rejected")}>
                  <Text style={styles.actionText}>Reject</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>Lesson Coverage & Teaching Schedules</Text>
        {mockLessonCoverage.map(lc => (
          <Text key={lc.teacher + lc.subject} style={styles.listItem}>
            {lc.teacher} ({lc.subject}): {lc.lessonsCompleted}/{lc.lessonsPlanned} lessons completed
          </Text>
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>Teachers’ Performance & Attendance</Text>
        {mockPerformance.map(tp => (
          <Text key={tp.teacher} style={styles.listItem}>
            {tp.teacher}: Attendance {tp.attendance}%, Performance: {tp.performance}
          </Text>
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>Send Announcement/Memo</Text>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <TextInput
            value={announcement}
            onChangeText={setAnnouncement}
            placeholder="Type announcement..."
            style={styles.input}
          />
          <TouchableOpacity style={styles.button} onPress={handleSendAnnouncement}>
            <Text style={styles.buttonText}>Send</Text>
          </TouchableOpacity>
        </View>
        {sentAnnouncements.map((msg, idx) => (
          <Text key={idx} style={styles.announcement}>{msg}</Text>
        ))}
      </View>
    </ScrollView>
  );
};

export default StaffManagement;
