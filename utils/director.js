// Shared pieces for the School Director area (app/(Tabs)/Director).
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Text, TouchableOpacity, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import supabase from '../app/supabase';
import { saveTextFile } from './saveTextFile';

export const DIRECTOR_ROLE = 'School Director';

// ---------------------------------------------------------------------------
// Access: only a teacher with a "School Director" admin role at their own
// school may use these screens. Every director screen reads the school from
// here instead of looking it up again.
// ---------------------------------------------------------------------------

const DirectorContext = createContext(null);
export const useDirector = () => useContext(DirectorContext);

async function checkDirector() {
  const { data: { user } } = await supabase.auth.getUser();
  const tsc = user?.user_metadata?.tsc_number;
  if (!tsc) return { allowed: false };

  const { data: teacher, error } = await supabase
    .from('teachers')
    .select('id, name, tsc_number, school_id')
    .eq('tsc_number', tsc)
    .maybeSingle();
  if (error) throw error;
  if (!teacher?.school_id) return { allowed: false };

  const { data: roles, error: rolesError } = await supabase
    .from('admin_roles')
    .select('role')
    .eq('teacher_tsc_number', tsc)
    .eq('school_id', teacher.school_id)
    .eq('role', DIRECTOR_ROLE)
    .limit(1);
  if (rolesError) throw rolesError;
  if (!roles?.length) return { allowed: false };

  // A Director with several campuses works in the one they opened (Campuses screen).
  const { data: openCampus } = await supabase.rpc('current_school_id');
  const schoolId = openCampus || teacher.school_id;
  const { data: school } = await supabase
    .from('schools')
    .select('school_name')
    .eq('id', schoolId)
    .maybeSingle();

  return {
    allowed: true,
    schoolId,
    schoolName: school?.school_name || 'Your school',
    director: teacher,
  };
}

/**
 * Wrap a director screen: shows it only to the school's director and gives
 * it useDirector() → { schoolId, schoolName, director }.
 */
export function DirectorGate({ children, onLeave }) {
  const [state, setState] = useState({ status: 'checking' });

  const run = useCallback(async () => {
    setState({ status: 'checking' });
    try {
      const res = await checkDirector();
      setState(res.allowed ? { status: 'allowed', ...res } : { status: 'denied' });
    } catch (error) {
      console.error('Director access check failed:', error);
      setState({ status: 'error', message: error?.message });
    }
  }, []);

  useEffect(() => { run(); }, [run]);

  if (state.status === 'allowed') {
    return (
      <DirectorContext.Provider value={state}>{children}</DirectorContext.Provider>
    );
  }

  const box = { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#f8fafc' };
  const button = { marginTop: 16, backgroundColor: '#1976d2', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8 };
  if (state.status === 'checking') {
    return <View style={box}><ActivityIndicator size="large" color="#1976d2" /></View>;
  }
  return (
    <View style={box}>
      <Text style={{ fontSize: 18, fontWeight: '700', color: '#1e293b', textAlign: 'center' }}>
        {state.status === 'denied' ? 'Directors only' : "Couldn't check your access"}
      </Text>
      <Text style={{ marginTop: 8, color: '#64748b', textAlign: 'center' }}>
        {state.status === 'denied'
          ? 'This area is for the school director. Ask your director if you need access.'
          : state.message || 'Please check your connection and try again.'}
      </Text>
      {state.status === 'error' ? (
        <TouchableOpacity style={button} onPress={run}><Text style={{ color: '#fff', fontWeight: '600' }}>Try again</Text></TouchableOpacity>
      ) : null}
      {onLeave ? (
        <TouchableOpacity style={button} onPress={onLeave}><Text style={{ color: '#fff', fontWeight: '600' }}>Back to my dashboard</Text></TouchableOpacity>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/**
 * Every row of a query, page by page (Supabase returns at most 1000 per
 * request). `makeQuery` must build a fresh, stably ordered query each call.
 */
export async function fetchAll(makeQuery, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < pageSize) return out;
  }
}

/** The school's students (adm_no, name, class). */
export const fetchSchoolStudents = (schoolId) =>
  fetchAll(() => supabase
    .from('students')
    .select('adm_no, name, class')
    .eq('school_id', schoolId)
    .order('adm_no'));

/** The term running today (or null) from the school calendar. */
export async function fetchCurrentTerm(schoolId) {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('school_calendar')
    .select('id, term_name, academic_year, opening_date, closing_date')
    .eq('school_id', schoolId)
    .lte('opening_date', today)
    .gte('closing_date', today)
    .order('opening_date', { ascending: false })
    .limit(1);
  if (error) throw error;
  return data?.[0] ?? null;
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const csvCell = (v) => {
  const s = v == null ? '' : String(v);
  // Quote everything; double inner quotes; stop spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export async function exportCsv(fileBase, headers, rows) {
  const content = [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  await saveTextFile(`${fileBase}.csv`, content, {
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
    dialogTitle: `${fileBase}.csv`,
  });
}

export const escapeHtml = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A titled table as a PDF: print dialog on web, share sheet on phones. */
export async function exportPdf(fileBase, title, subtitle, headers, rows, summary = []) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1e293b;padding:24px}
    h1{font-size:20px;margin:0 0 4px} p{color:#64748b;margin:0 0 16px}
    table{border-collapse:collapse;width:100%;font-size:12px}
    th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left} th{background:#f1f5f9}
    .sum{margin:0 0 16px;font-size:13px;color:#1e293b}
  </style></head><body>
    <h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p>
    ${summary.map((s) => `<div class="sum">${escapeHtml(s)}</div>`).join('')}
    <table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
  </body></html>`;

  if (Platform.OS === 'web') {
    await Print.printAsync({ html }); // browser print dialog → "Save as PDF"
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: `${fileBase}.pdf` });
}

export const formatKes = (n) => `KES ${Math.round(Number(n) || 0).toLocaleString()}`;
