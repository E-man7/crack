// Director's view of school fees, from the fees table: totals, a per-class
// breakdown and the largest balances, with CSV/PDF export.
// (Expenses and budget requests aren't tracked in the database yet, so they
// are not shown rather than made up.)
import { EmptyState } from '../../../components/ui/kit';
import { useNavigation } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  RefreshControl,
} from "react-native";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import Screen from '../../../components/layout/Screen';
import supabase from '../../supabase';
import { useTheme } from '../../ThemeContext';
import { useDirector, fetchAll, fetchSchoolStudents, exportCsv, exportPdf, formatKes } from '../../../utils/director';

type StudentBalance = { adm_no: string; name: string; class: string; billed: number; paid: number; balance: number };
type ClassSummary = { class: string; students: number; billed: number; paid: number; balance: number };

const TOP_BALANCES = 10;

const FinancialOversight: React.FC = () => {
  const navigation = useNavigation<any>();
  const { isDarkMode } = useTheme();
  const { schoolId, schoolName } = useDirector();
  const [students, setStudents] = useState<StudentBalance[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'pdf' | null>(null);

  const c = {
    page: isDarkMode ? '#0f172a' : '#f8fafc',
    card: isDarkMode ? '#1E293B' : '#fff',
    border: isDarkMode ? '#334155' : '#F1F5F9',
    text: isDarkMode ? '#E2E8F0' : '#111827',
    muted: isDarkMode ? '#94A3B8' : '#64748B',
  };

  const load = useCallback(async () => {
    setError(null);
    try {
      const [roster, fees] = await Promise.all([
        fetchSchoolStudents(schoolId),
        // Row security limits fees to this school's students.
        fetchAll(() => supabase.from('fees').select('id, adm_no, total_fees, paid_fees').order('id').order('adm_no')),
      ]);
      const byAdm = new Map<string, StudentBalance>();
      roster.forEach((s: any) => byAdm.set(s.adm_no, { adm_no: s.adm_no, name: s.name || 'Unnamed', class: s.class || '—', billed: 0, paid: 0, balance: 0 }));
      fees.forEach((f: any) => {
        const st = byAdm.get(f.adm_no);
        if (!st) return; // not a student of this school
        st.billed += Number(f.total_fees) || 0;
        st.paid += Number(f.paid_fees) || 0;
      });
      byAdm.forEach((st) => { st.balance = st.billed - st.paid; });
      setStudents([...byAdm.values()]);
    } catch (err: any) {
      console.error('Finance load error:', err);
      setError(err?.message || 'Failed to load fees');
    } finally {
      setRefreshing(false);
    }
  }, [schoolId]);

  useEffect(() => { load(); }, [load]);

  const { totals, classes, topBalances, billedStudents } = useMemo(() => {
    const list = students || [];
    const billed = list.filter((s) => s.billed > 0 || s.paid > 0);
    const t = billed.reduce((a, s) => ({ billed: a.billed + s.billed, paid: a.paid + s.paid }), { billed: 0, paid: 0 });
    const cls = new Map<string, ClassSummary>();
    billed.forEach((s) => {
      const row = cls.get(s.class) || { class: s.class, students: 0, billed: 0, paid: 0, balance: 0 };
      row.students++;
      row.billed += s.billed;
      row.paid += s.paid;
      row.balance += s.balance;
      cls.set(s.class, row);
    });
    return {
      totals: { ...t, balance: t.billed - t.paid },
      classes: [...cls.values()].sort((a, b) => a.class.localeCompare(b.class, undefined, { numeric: true })),
      topBalances: billed.filter((s) => s.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, TOP_BALANCES),
      billedStudents: billed,
    };
  }, [students]);

  const handleExport = async (type: 'csv' | 'pdf') => {
    if (!billedStudents.length) {
      Alert.alert('Nothing to export', 'There are no fee records yet.');
      return;
    }
    setExporting(type);
    const day = new Date().toISOString().slice(0, 10);
    const fileBase = `fees_${schoolName.replace(/[^\w-]+/g, '_')}_${day}`;
    try {
      if (type === 'csv') {
        const sorted = [...billedStudents].sort((a, b) => a.class.localeCompare(b.class, undefined, { numeric: true }) || a.name.localeCompare(b.name));
        await exportCsv(fileBase, ['Adm No', 'Name', 'Class', 'Billed (KES)', 'Paid (KES)', 'Balance (KES)'],
          sorted.map((s) => [s.adm_no, s.name, s.class, s.billed, s.paid, s.balance]));
      } else {
        await exportPdf(fileBase, `${schoolName} — Fees by class`, `Generated ${day} · all fee records`,
          ['Class', 'Students', 'Billed', 'Paid', 'Balance'],
          classes.map((r) => [r.class, r.students, formatKes(r.billed), formatKes(r.paid), formatKes(r.balance)]),
          [`Total billed: ${formatKes(totals.billed)}`, `Collected: ${formatKes(totals.paid)}`, `Outstanding: ${formatKes(totals.balance)}`]);
      }
    } catch (err: any) {
      console.error('Export failed:', err);
      Alert.alert('Export failed', err?.message || 'Could not create the report.');
    } finally {
      setExporting(null);
    }
  };

  if (!students) {
    return (
      <Screen maxWidth={900} background={c.page} style={styles.center}>
        {error ? (
          <>
            <Text style={styles.errorText}>⚠️ {error}</Text>
            <TouchableOpacity style={styles.retryButton} onPress={load}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          </>
        ) : (
          <ActivityIndicator size="large" color="#037f8c" />
        )}
      </Screen>
    );
  }

  const paidPct = totals.billed > 0 ? Math.min(100, (totals.paid / totals.billed) * 100) : 0;
  const card = [styles.card, { backgroundColor: c.card }];

  return (
    <Screen maxWidth={900} background={c.page}>
      <ScrollView
        style={[styles.container, { backgroundColor: c.page }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      >
        <Text style={styles.heading}>Financial Oversight</Text>
        {error ? <Text style={[styles.staleNote]}>Couldn't refresh: {error}. Showing the last loaded figures.</Text> : null}

        {/* Totals */}
        <View style={card}>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: c.text }]}>Fees Summary</Text>
            <MaterialIcons name="account-balance-wallet" size={24} color="#037f8c" />
          </View>
          {billedStudents.length ? (
            <>
              <View style={styles.feeRow}>
                <View>
                  <Text style={[styles.feeLabel, { color: c.muted }]}>Billed</Text>
                  <Text style={[styles.feeValue, { color: c.text }]}>{formatKes(totals.billed)}</Text>
                </View>
                <View>
                  <Text style={[styles.feeLabel, { color: c.muted }]}>Collected</Text>
                  <Text style={[styles.feeValue, { color: '#10B981' }]}>{formatKes(totals.paid)}</Text>
                </View>
                <View>
                  <Text style={[styles.feeLabel, { color: c.muted }]}>Outstanding</Text>
                  <Text style={[styles.feeValue, { color: totals.balance > 0 ? '#EF4444' : '#10B981' }]}>{formatKes(totals.balance)}</Text>
                </View>
              </View>
              <View style={[styles.progressBar, { backgroundColor: c.border }]}>
                <View style={[styles.progressFill, { width: `${paidPct}%` }]} />
              </View>
              <Text style={[styles.note, { color: c.muted }]}>
                {paidPct.toFixed(0)}% collected · {billedStudents.length} of {students.length} students have fee records · all terms
              </Text>
            </>
          ) : (
            <EmptyState
              icon="cash-remove"
              title="No fee records yet"
              message="Import this term's fees from a spreadsheet, then record payments at the fee desk."
              actionLabel="Import fees"
              onAction={() => navigation.navigate('SchoolImport', { initialType: 'fees' })}
            />
          )}
        </View>

        {/* By class */}
        {classes.length ? (
          <View style={card}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: c.text }]}>By Class</Text>
              <MaterialIcons name="class" size={24} color="#3B82F6" />
            </View>
            <View style={[styles.tableRow, { borderBottomColor: c.border }]}>
              <Text style={[styles.th, styles.colClass, { color: c.muted }]}>Class</Text>
              <Text style={[styles.th, styles.colNum, { color: c.muted }]}>Collected</Text>
              <Text style={[styles.th, styles.colNum, { color: c.muted }]}>Balance</Text>
            </View>
            {classes.map((r) => (
              <View key={r.class} style={[styles.tableRow, { borderBottomColor: c.border }]}>
                <Text style={[styles.td, styles.colClass, { color: c.text }]}>{r.class} <Text style={{ color: c.muted }}>({r.students})</Text></Text>
                <Text style={[styles.td, styles.colNum, { color: c.text }]}>
                  {r.billed > 0 ? `${Math.round((r.paid / r.billed) * 100)}%` : '—'}
                </Text>
                <Text style={[styles.td, styles.colNum, { color: r.balance > 0 ? '#EF4444' : c.text }]}>{formatKes(r.balance)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Largest balances */}
        {topBalances.length ? (
          <View style={card}>
            <View style={styles.cardHeader}>
              <Text style={[styles.cardTitle, { color: c.text }]}>Largest Balances</Text>
              <MaterialIcons name="warning-amber" size={24} color="#F59E0B" />
            </View>
            {topBalances.map((s) => (
              <View key={s.adm_no} style={[styles.tableRow, { borderBottomColor: c.border }]}>
                <View style={styles.colClass}>
                  <Text style={[styles.td, { color: c.text }]} numberOfLines={1}>{s.name}</Text>
                  <Text style={{ color: c.muted, fontSize: 12 }}>{s.class} · {s.adm_no}</Text>
                </View>
                <Text style={[styles.td, styles.colNum, { color: '#EF4444' }]}>{formatKes(s.balance)}</Text>
              </View>
            ))}
          </View>
        ) : null}

        {/* Export */}
        <View style={card}>
          <Text style={[styles.cardTitle, { color: c.text }]}>Export Reports</Text>
          <View style={styles.buttonRow}>
            <TouchableOpacity
              style={[styles.exportButton, { backgroundColor: "#037f8c" }, exporting && { opacity: 0.6 }]}
              disabled={!!exporting}
              onPress={() => handleExport('pdf')}
            >
              {exporting === 'pdf' ? <ActivityIndicator color="#fff" /> : <MaterialIcons name="picture-as-pdf" size={20} color="#fff" />}
              <Text style={styles.exportButtonText}>PDF (by class)</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.exportButton, { backgroundColor: "#10B981" }, exporting && { opacity: 0.6 }]}
              disabled={!!exporting}
              onPress={() => handleExport('csv')}
            >
              {exporting === 'csv' ? <ActivityIndicator color="#fff" /> : <MaterialIcons name="table-chart" size={20} color="#fff" />}
              <Text style={styles.exportButtonText}>Excel / CSV</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.exportButton, { backgroundColor: "#0EA5E9" }]}
              onPress={() => navigation.navigate('FeeDesk')}
              accessibilityRole="button"
            >
              <MaterialIcons name="point-of-sale" size={20} color="#fff" />
              <Text style={styles.exportButtonText}>Fee desk</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  errorText: { color: '#EF4444', fontSize: 16, textAlign: 'center', marginBottom: 12 },
  retryButton: { backgroundColor: '#037f8c', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 },
  retryText: { color: '#fff', fontWeight: '600' },
  staleNote: { color: '#F59E0B', textAlign: 'center', marginBottom: 12 },
  heading: { fontSize: 26, fontWeight: "800", marginBottom: 20, textAlign: "center", color: "#037f8c" },
  card: {
    borderRadius: 16, padding: 20, marginBottom: 20,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 3,
  },
  cardHeader: { flexDirection: "row", alignItems: "center", marginBottom: 16, gap: 10 },
  cardTitle: { fontSize: 18, fontWeight: "700", flex: 1 },
  feeRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 12, gap: 8 },
  feeLabel: { fontSize: 13, marginBottom: 4 },
  feeValue: { fontSize: 16, fontWeight: "600" },
  note: { fontSize: 13, marginTop: 8 },
  progressBar: { height: 6, borderRadius: 3, overflow: "hidden" },
  progressFill: { height: "100%", backgroundColor: "#10B981" },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1 },
  th: { fontSize: 13, fontWeight: '700' },
  td: { fontSize: 15 },
  colClass: { flex: 2, paddingRight: 8 },
  colNum: { flex: 1, textAlign: 'right' },
  buttonRow: { flexDirection: "row", gap: 12, marginTop: 12 },
  exportButton: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center",
    paddingVertical: 12, borderRadius: 12, gap: 8,
  },
  exportButtonText: { color: "#fff", fontWeight: "600", fontSize: 16 },
});

export default FinancialOversight;
