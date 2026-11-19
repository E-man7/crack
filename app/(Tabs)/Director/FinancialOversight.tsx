// FinancialOversight.jsx
import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import Screen from '../../../components/layout/Screen';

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

const FinancialOversight: React.FC = () => {
  const [budgetRequests, setBudgetRequests] = useState(mockBudgetRequests);

  const handleBudgetAction = (id: number, action: "approved" | "rejected") => {
    setBudgetRequests((reqs) =>
      reqs.map((r) => (r.id === id ? { ...r, status: action } : r))
    );
  };

  const handleExport = (type: "pdf" | "excel") => {
    Alert.alert("Export", `Exporting financial report as ${type.toUpperCase()}...`);
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "approved": return "#10B981";
      case "rejected": return "#EF4444";
      case "pending": return "#F59E0B";
      default: return "#6B7280";
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case "approved": return "Approved";
      case "rejected": return "Rejected";
      default: return "Pending";
    }
  };

  return (
    <Screen maxWidth={900} background={"#f8fafc"}>
    <ScrollView style={styles.container}>
      <Text style={styles.heading}>Financial Oversight</Text>

      {/* Fees Summary Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Termly Fees Summary</Text>
          <MaterialIcons name="account-balance-wallet" size={24} color="#1976d2" />
        </View>
        <View style={styles.feeRow}>
          <View>
            <Text style={styles.feeLabel}>Expected</Text>
            <Text style={styles.feeValue}>KES {mockFees.expected.toLocaleString()}</Text>
          </View>
          <View>
            <Text style={styles.feeLabel}>Collected</Text>
            <Text style={[styles.feeValue, { color: "#10B981" }]}>
              KES {mockFees.collected.toLocaleString()}
            </Text>
          </View>
          <View>
            <Text style={styles.feeLabel}>Outstanding</Text>
            <Text style={[styles.feeValue, { color: "#EF4444" }]}>
              KES {(mockFees.expected - mockFees.collected).toLocaleString()}
            </Text>
          </View>
        </View>
        <View style={styles.progressBar}>
          <View
            style={[
              styles.progressFill,
              { width: `${(mockFees.collected / mockFees.expected) * 100}%` },
            ]}
          />
        </View>
      </View>

      {/* Expenses Card */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Expenses Breakdown</Text>
          <MaterialIcons name="receipt-long" size={24} color="#3B82F6" />
        </View>
        {mockExpenses.map((exp, idx) => (
          <View key={idx} style={styles.expenseItem}>
            <Text style={styles.expenseCategory}>{exp.category}</Text>
            <Text style={styles.expenseAmount}>KES {exp.amount.toLocaleString()}</Text>
          </View>
        ))}
      </View>

      {/* Export Section */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Export Reports</Text>
        <View style={styles.buttonRow}>
          <TouchableOpacity style={[styles.exportButton, { backgroundColor: "#1976d2" }]} onPress={() => handleExport("pdf")}>
            <MaterialIcons name="picture-as-pdf" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>PDF</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.exportButton, { backgroundColor: "#10B981" }]} onPress={() => handleExport("excel")}>
            <MaterialIcons name="table-chart" size={20} color="#fff" />
            <Text style={styles.exportButtonText}>Excel</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Budget Requests */}
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Text style={styles.cardTitle}>Budget Requests</Text>
          <MaterialIcons name="request-quote" size={24} color="#8B5CF6" />
        </View>
        {budgetRequests.map((req) => (
          <View key={req.id} style={styles.requestItem}>
            <View style={styles.requestInfo}>
              <Text style={styles.requestTitle}>{req.title}</Text>
              <Text style={styles.requestAmount}>KES {req.amount.toLocaleString()}</Text>
            </View>
            <View style={styles.requestActions}>
              <View
                style={[
                  styles.statusBadge,
                  { backgroundColor: getStatusColor(req.status) + "20" },
                ]}
              >
                <Text style={{ color: getStatusColor(req.status), fontWeight: "600" }}>
                  {getStatusLabel(req.status)}
                </Text>
              </View>
              {req.status === "pending" && (
                <View style={styles.actionButtons}>
                  <TouchableOpacity
                    style={[styles.actionButton, { backgroundColor: "#10B981" }]}
                    onPress={() => handleBudgetAction(req.id, "approved")}
                  >
                    <Text style={styles.actionText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.actionButton, { backgroundColor: "#EF4444" }]}
                    onPress={() => handleBudgetAction(req.id, "rejected")}
                  >
                    <Text style={styles.actionText}>Reject</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
    backgroundColor: "#f8fafc",
  },
  heading: {
    fontSize: 26,
    fontWeight: "800",
    marginBottom: 20,
    textAlign: "center",
    color: "#1976d2",
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 3,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
    gap: 10,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#111827",
    flex: 1,
  },
  feeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  feeLabel: {
    fontSize: 13,
    color: "#64748B",
    marginBottom: 4,
  },
  feeValue: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  progressBar: {
    height: 6,
    backgroundColor: "#E2E8F0",
    borderRadius: 3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    backgroundColor: "#10B981",
  },
  expenseItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  expenseCategory: {
    fontSize: 15,
    color: "#1E293B",
  },
  expenseAmount: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1E293B",
  },
  buttonRow: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  exportButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 12,
    gap: 8,
  },
  exportButtonText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 16,
  },
  requestItem: {
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  requestInfo: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  requestTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  requestAmount: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  requestActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statusBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
  },
  actionButtons: {
    flexDirection: "row",
    gap: 8,
  },
  actionButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  actionText: {
    color: "#fff",
    fontWeight: "600",
    fontSize: 14,
  },
});

export default FinancialOversight;