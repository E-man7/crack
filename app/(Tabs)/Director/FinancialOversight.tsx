import React, { useState } from "react";
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from "react-native";

type FeesSummary = {
  expected: number;
  collected: number;
};

type Expense = {
  category: string;
  amount: number;
};

type BudgetRequest = {
  id: number;
  title: string;
  amount: number;
  status: "pending" | "approved" | "rejected";
};

const mockFees: FeesSummary = {
  expected: 135000,
  collected: 120000,
};

const mockExpenses: Expense[] = [
  { category: "Maintenance", amount: 8000 },
  { category: "Salaries", amount: 90000 },
  { category: "Supplies", amount: 5000 },
];

const mockBudgetRequests: BudgetRequest[] = [
  { id: 1, title: "Library Upgrade", amount: 4000, status: "pending" },
  { id: 2, title: "Sports Equipment", amount: 2500, status: "approved" },
];

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, backgroundColor: "#f8fafc" },
  heading: { fontSize: 22, fontWeight: "bold", marginBottom: 12, color: "#1976d2" },
  section: { marginBottom: 18 },
  subheading: { fontSize: 16, fontWeight: "bold", marginBottom: 8, color: "#333" },
  listItem: { fontSize: 15, marginBottom: 4, color: "#333" },
  button: { backgroundColor: "#1976d2", padding: 8, borderRadius: 4, marginRight: 8, marginTop: 8 },
  buttonText: { color: "#fff", fontWeight: "bold" },
  status: { fontWeight: "bold" },
  actionButton: { backgroundColor: "#10b981", padding: 6, borderRadius: 4, marginLeft: 8 },
  rejectButton: { backgroundColor: "#ef4444", padding: 6, borderRadius: 4, marginLeft: 4 },
  actionText: { color: "#fff", fontWeight: "bold" },
});

const FinancialOversight: React.FC = () => {
  const [budgetRequests, setBudgetRequests] = useState(mockBudgetRequests);

  const handleBudgetAction = (id: number, action: "approved" | "rejected") => {
    setBudgetRequests(reqs =>
      reqs.map(r => r.id === id ? { ...r, status: action } : r)
    );
  };

  const handleExport = (type: "pdf" | "excel") => {
    alert(`Exporting financial report as ${type.toUpperCase()}...`);
  };

  return (
    <ScrollView style={styles.container}>
      <Text style={styles.heading}>Financial Oversight</Text>
      <View style={styles.section}>
        <Text style={styles.subheading}>Termly Fees Summary</Text>
        <Text style={styles.listItem}>Expected: ${mockFees.expected.toLocaleString()}</Text>
        <Text style={styles.listItem}>Collected: ${mockFees.collected.toLocaleString()}</Text>
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>Expenses Breakdown</Text>
        {mockExpenses.map((exp, idx) => (
          <Text key={idx} style={styles.listItem}>{exp.category}: ${exp.amount.toLocaleString()}</Text>
        ))}
      </View>
      <View style={styles.section}>
        <TouchableOpacity style={styles.button} onPress={() => handleExport("pdf")}>
          <Text style={styles.buttonText}>Export PDF</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.button} onPress={() => handleExport("excel")}>
          <Text style={styles.buttonText}>Export Excel</Text>
        </TouchableOpacity>
      </View>
      <View style={styles.section}>
        <Text style={styles.subheading}>Budget Requests</Text>
        {budgetRequests.map(req => (
          <View key={req.id} style={{ marginBottom: 8 }}>
            <Text style={styles.listItem}>
              {req.title} - ${req.amount.toLocaleString()} [<Text style={styles.status}>{req.status}</Text>]
            </Text>
            {req.status === "pending" && (
              <View style={{ flexDirection: "row" }}>
                <TouchableOpacity style={styles.actionButton} onPress={() => handleBudgetAction(req.id, "approved")}>
                  <Text style={styles.actionText}>Approve</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.rejectButton} onPress={() => handleBudgetAction(req.id, "rejected")}>
                  <Text style={styles.actionText}>Reject</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))}
      </View>
    </ScrollView>
  );
};

export default FinancialOversight;
