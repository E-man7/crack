import React, { useState } from "react";
import { View, TouchableOpacity, StyleSheet } from "react-native";
import Icon from "react-native-vector-icons/MaterialCommunityIcons";
import DashboardOverview from "./DirectorDashboard";
import AcademicPerformanceAnalytics from "./AcademicPerformanceAnalytics";
import StaffManagement from "./StaffManagement";
import FinancialOversight from "./FinancialOversight";
import RealTimeGPSMonitoring from "./RealTimeGPSMonitoring";
// import PermissionsAndSettings from "./PermissionsAndSettings"; // Uncomment if file exists

const tabs = [
  { key: "dashboard", icon: "home-outline", iconActive: "home", component: <DashboardOverview /> },
  { key: "performance", icon: "chart-bar", iconActive: "chart-bar", component: <AcademicPerformanceAnalytics /> },
  { key: "staff", icon: "account-group-outline", iconActive: "account-group", component: <StaffManagement /> },
  { key: "finance", icon: "wallet-outline", iconActive: "wallet", component: <FinancialOversight /> },
  { key: "gps", icon: "map-marker-outline", iconActive: "map-marker", component: <RealTimeGPSMonitoring /> },
  // { key: "settings", label: "Permissions & Settings", component: <PermissionsAndSettings /> },
];

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 0,
    backgroundColor: "#f8f9fa",
  },
  content: {
    flex: 1,
    padding: 12,
  },
  tabBar: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    height: 60,
    backgroundColor: "#fff",
    borderTopWidth: 1,
    borderTopColor: "#eee",
    paddingBottom: 4,
  },
  tabButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
  },
  tabButtonActive: {
    borderTopWidth: 3,
    borderTopColor: "#1976d2",
    backgroundColor: "#e3f2fd",
  },
  tabIcon: {
    fontSize: 28,
    color: "#333",
  },
  tabIconActive: {
    color: "#1976d2",
  },
});

const Navigator: React.FC = () => {
  const [activeTab, setActiveTab] = useState(tabs[0].key);

  const currentTab = tabs.find(tab => tab.key === activeTab);

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        {currentTab?.component}
      </View>
      <View style={styles.tabBar}>
        {tabs.map(tab => (
          <TouchableOpacity
            key={tab.key}
            onPress={() => setActiveTab(tab.key)}
            style={[
              styles.tabButton,
              activeTab === tab.key && styles.tabButtonActive
            ]}
            activeOpacity={0.8}
          >
            <Icon
              name={activeTab === tab.key ? tab.iconActive : tab.icon}
              style={[
                styles.tabIcon,
                activeTab === tab.key && styles.tabIconActive
              ]}
            />
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
};

export default Navigator;
