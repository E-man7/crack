import React, { useState } from "react";
import { View, Text, StyleSheet, ScrollView, TextInput, TouchableOpacity } from "react-native";
import { Picker } from "@react-native-picker/picker";
import Screen from '../../../components/layout/Screen';

type Role = "Admin" | "Transport Manager" | "Accountant" | "Teacher" | "Student";
type User = { id: number; name: string; role: Role; accessLevel: string };

const mockUsers: User[] = [
  { id: 1, name: "Jane Doe", role: "Admin", accessLevel: "Full" },
  { id: 2, name: "John Smith", role: "Accountant", accessLevel: "Finance" },
];

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, backgroundColor: "#f8fafc" },
  heading: { fontSize: 22, fontWeight: "bold", marginBottom: 12, color: "#1976d2" },
  section: { marginBottom: 18 },
  subheading: { fontSize: 16, fontWeight: "bold", marginBottom: 8, color: "#333" },
  label: { fontSize: 15, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#ccc", borderRadius: 4, padding: 8, marginLeft: 8, marginBottom: 8, width: 200 },
  picker: { minHeight: 40, width: 180, marginLeft: 8 },
  userRow: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  button: { backgroundColor: "#1976d2", padding: 8, borderRadius: 4, marginRight: 8, marginTop: 8 },
  buttonText: { color: "#fff", fontWeight: "bold" },
});

const PermissionsAndSettings: React.FC = () => {
  const [users, setUsers] = useState(mockUsers);
  const [schoolInfo, setSchoolInfo] = useState({
    logo: "",
    motto: "Learning for Life",
    policies: "No phones in class.",
    termStart: "2024-06-01",
    termEnd: "2024-09-30",
  });

  const handleRoleChange = (id: number, role: Role) => {
    setUsers(us => us.map(u => u.id === id ? { ...u, role } : u));
  };

  const handleAccessChange = (id: number, accessLevel: string) => {
    setUsers(us => us.map(u => u.id === id ? { ...u, accessLevel } : u));
  };

  const handleSchoolInfoChange = (field: string, value: string) => {
    setSchoolInfo(info => ({ ...info, [field]: value }));
  };

  return (
    <Screen maxWidth={900} background={"#f8fafc"} keyboard>
    <ScrollView style={styles.container}>
      <Text style={styles.heading}>Permissions & Settings</Text>
      <View style={styles.section}>
        <Text style={styles.subheading}>Manage Roles</Text>
        {users.map(user => (
          <View key={user.id} style={styles.userRow}>
            <Text style={styles.label}>{user.name} - </Text>
            <Picker
              selectedValue={user.role}
              style={styles.picker}
              onValueChange={v => handleRoleChange(user.id, v as Role)}
            >
              <Picker.Item label="Admin" value="Admin" />
              <Picker.Item label="Transport Manager" value="Transport Manager" />
              <Picker.Item label="Accountant" value="Accountant" />
              <Picker.Item label="Teacher" value="Teacher" />
              <Picker.Item label="Student" value="Student" />
            </Picker>
            <TextInput
              value={user.accessLevel}
              onChangeText={v => handleAccessChange(user.id, v)}
              style={[styles.input, { width: 100 }]}
              placeholder="Access Level"
            />
          </View>
        ))}
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>School Info & Term Dates</Text>
        <View style={styles.userRow}>
          <Text style={styles.label}>Logo URL:</Text>
          <TextInput
            value={schoolInfo.logo}
            onChangeText={v => handleSchoolInfoChange("logo", v)}
            style={styles.input}
          />
        </View>
        <View style={styles.userRow}>
          <Text style={styles.label}>Motto:</Text>
          <TextInput
            value={schoolInfo.motto}
            onChangeText={v => handleSchoolInfoChange("motto", v)}
            style={styles.input}
          />
        </View>
        <View style={styles.userRow}>
          <Text style={styles.label}>Policies:</Text>
          <TextInput
            value={schoolInfo.policies}
            onChangeText={v => handleSchoolInfoChange("policies", v)}
            style={[styles.input, { width: 300 }]}
          />
        </View>
        <View style={styles.userRow}>
          <Text style={styles.label}>Term Start:</Text>
          <TextInput
            value={schoolInfo.termStart}
            onChangeText={v => handleSchoolInfoChange("termStart", v)}
            style={styles.input}
            placeholder="YYYY-MM-DD"
          />
          <Text style={[styles.label, { marginLeft: 16 }]}>Term End:</Text>
          <TextInput
            value={schoolInfo.termEnd}
            onChangeText={v => handleSchoolInfoChange("termEnd", v)}
            style={styles.input}
            placeholder="YYYY-MM-DD"
          />
        </View>
      </View>
    </ScrollView>
    </Screen>
  );
};

export default PermissionsAndSettings;
