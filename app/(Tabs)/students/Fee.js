// Student fees: balance across all fee records, arrears brought forward from
// earlier terms/years, how to pay, payment history and the school's fee policy.
//
// A student can have several `fees` rows, one per term (term, academic_year,
// school_calendar_id — migration 20261120000003). Totals are summed across
// rows. Rows for terms before the current one are "arrears"; the current term
// comes from the school calendar, else it is the newest fee row. Older rows
// without term columns fall back to the label in previous_statements[0].term
// and the year they were created. Payment history comes from each row's
// `previous_statements` jsonb, parsed defensively because its shape is not
// fixed by the schema.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  Pressable,
  Linking,
  RefreshControl,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { LinearGradient } from 'expo-linear-gradient';
import Toast from 'react-native-toast-message';
import * as Clipboard from 'expo-clipboard';
import { t, useT } from '../../../utils/i18n';
import supabase from '../../supabase';
import { useCachedQuery, keepGood } from '../../utils/useCachedQuery';
import Screen from '../../../components/layout/Screen';
import { useTheme } from '../../ThemeContext';
import { fetchSchoolTerms, pickCurrentTerm } from '../../../utils/studentTerms';
import MpesaPayModal from '../../../components/payments/MpesaPayModal';
import ParentDocuments, { downloadReceipt, loadParentFinance } from '../../../components/finance/ParentDocuments';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const formatKsh = (n) => `Ksh ${Math.round(Number(n) || 0).toLocaleString()}`;

const PROVIDER_COLORS = {
  // Banks
  EQUITY: '#AD500F',
  KCB: '#003D4C',
  'CO-OPERATIVE': '#1F4931',
  COOP: '#1F4931',
  'STANDARD CHARTERED': '#0033A0',
  BARCLAYS: '#00AEEF',
  NCBA: '#E31937',
  DTB: '#FFCD00',
  ABSA: '#DC0032',
  STANBIC: '#0033A0',
  CBA: '#0056A3',
  'I&M': '#E4002B',
  HFC: '#006838',
  // Mobile money
  'M-PESA': '#00A95C',
  MPESA: '#00A95C',
  'AIRTEL MONEY': '#E21836',
  AIRTEL: '#E21836',
  'T-KASH': '#FFC72C',
};

/** Brand colour for a bank/provider name, matched loosely ("Equity Bank Kenya" → EQUITY). */
const brandColor = (name, fallback) => {
  const n = String(name || '').toUpperCase().replace(/\bBANK\b/g, '').trim();
  const key = Object.keys(PROVIDER_COLORS)
    .sort((a, b) => b.length - a.length)
    .find(k => n === k || n.startsWith(`${k} `) || n.includes(k));
  return key ? PROVIDER_COLORS[key] : fallback;
};

/** Black or white text, whichever reads better on `hex`. */
const textOn = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#FFFFFF';
  const v = parseInt(m[1], 16);
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255);
  // Contrast vs white is (1.05)/(L+0.05); vs black is (L+0.05)/0.05.
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.05 ? '#FFFFFF' : '#111111';
};

const firstOf = (obj, keys) => {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
};

/**
 * Normalise `previous_statements` into [{ key, amount, date, reference, method, description }].
 * Accepts an array, a JSON string, an object wrapping an array, or an object
 * of entries.
 */
function parseStatements(raw, rowKey) {
  let value = raw;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return []; }
  }
  if (!value || typeof value !== 'object') return [];
  let items = value;
  if (!Array.isArray(items)) {
    const wrapped = firstOf(items, ['statements', 'transactions', 'payments', 'history', 'items', 'data']);
    items = Array.isArray(wrapped) ? wrapped : Object.values(items);
  }

  return items
    .filter(item => item && typeof item === 'object')
    .map((item, i) => {
      const amount = Number(firstOf(item, ['amount', 'amount_paid', 'paid', 'paid_fees', 'value', 'total']));
      const dateRaw = firstOf(item, ['date', 'payment_date', 'paid_at', 'paid_on', 'created_at', 'timestamp']);
      const date = dateRaw ? new Date(dateRaw) : null;
      return {
        key: `${rowKey}-${i}`,
        amount: Number.isFinite(amount) ? amount : null,
        date: date && !isNaN(date) ? date : null,
        reference: firstOf(item, ['reference', 'ref', 'receipt', 'receipt_no', 'transaction_id', 'transaction_code', 'code']),
        method: firstOf(item, ['method', 'payment_method', 'mode', 'channel', 'provider']),
        description: firstOf(item, ['description', 'note', 'notes', 'term', 'period', 'narration']),
      };
    })
    .filter(s => s.amount !== null || s.reference);
}

/** Split free-text contact info into callable numbers and email addresses. */
function parseContacts(text) {
  const s = String(text || '');
  const emails = [...new Set(s.match(/[^\s@,;<>()]+@[^\s@,;<>()]+\.[a-z]{2,}/gi) || [])];
  const withoutEmails = emails.reduce((acc, e) => acc.replace(e, ' '), s);
  const phones = [...new Set(
    (withoutEmails.match(/\+?\(?\d[\d\s\-().]{6,}\d/g) || [])
      .map(p => p.trim())
      .filter(p => p.replace(/\D/g, '').length >= 7),
  )];
  return { emails, phones };
}

// --- Fee periods (term + year of a fee row) ----------------------------------

const FEE_COLUMNS = 'id, created_at, total_fees, paid_fees, previous_statements';
const FEE_TERM_COLUMNS = `${FEE_COLUMNS}, term, academic_year, school_calendar_id`;

const normTerm = (s) => String(s || '').trim().toLowerCase();
const tidyTerm = (s) => {
  const t = String(s || '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
};
/** "Term 2" -> 2 (0 when there is no number). */
const termNumber = (name) => {
  const m = /(?:^|\D)(\d{1,2})(?!\d)/.exec(String(name || ''));
  return m ? Number(m[1]) : 0;
};
/** "2025/2026" -> 2025. */
const yearStart = (year) => {
  const m = /\d{4}/.exec(String(year || ''));
  return m ? Number(m[0]) : 0;
};
const legacyTerm = (raw) => {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return ''; }
  }
  return Array.isArray(v) && v[0] && typeof v[0] === 'object' ? String(v[0].term || '') : '';
};
const periodRank = (year, term) => yearStart(year) * 100 + termNumber(term);
// Calendar terms rank by the year they open ("Term 1 2025/2026" opening Jan 2026 is 2026).
const calendarRank = (cal) => periodRank(String(cal.opening_date || cal.academic_year || '').slice(0, 4), cal.term_name);

/** Term/year/label for a fee row. */
function feePeriod(row, calendarById) {
  const cal = row.school_calendar_id ? calendarById.get(row.school_calendar_id) : null;
  const term = tidyTerm(row.term || cal?.term_name || legacyTerm(row.previous_statements));
  const created = row.created_at ? new Date(row.created_at) : null;
  const year = String(
    row.academic_year || cal?.academic_year || (created && !isNaN(created) ? created.getFullYear() : ''),
  );
  const total = Number(row.total_fees) || 0;
  const paid = Number(row.paid_fees) || 0;
  return {
    row,
    term,
    year,
    label: [term || 'Fees', year].filter(Boolean).join(' '),
    rank: cal ? calendarRank(cal) : periodRank(year, term),
    createdMs: created && !isNaN(created) ? created.getTime() : 0,
    calendarId: cal?.id || null,
    total,
    paid,
    due: total - paid,
  };
}

const settle = (promise) =>
  promise.then(value => ({ value }), error => {
    console.error('Fee section failed:', error?.message || error);
    return { error: true };
  });

// ---------------------------------------------------------------------------
// Screen
// ---------------------------------------------------------------------------

const Fee = () => {
  useT(); // re-render when the language changes
  const { isDarkMode } = useTheme();
  const c = useMemo(() => palette(isDarkMode), [isDarkMode]);
  const styles = useMemo(() => getStyles(c), [c]);

  const {
    data, error: loadError, loading, fatalError: failed, refreshing, onRefresh, retry,
  } = useCachedQuery('student-fees', async ({ user, previous }) => {
    const admNo = user?.user_metadata?.adm_no;
    if (!admNo) throw new Error('Your account has no admission number. Please contact the school office.');

    const { data: studentData, error: studentError } = await supabase
      .from('students')
      .select('name, class, adm_no, school_id')
      .eq('adm_no', admNo)
      .single();
    if (studentError) throw studentError;
    const schoolId = studentData.school_id;

    const loadFees = async () => {
      const query = (columns) => supabase
        .from('fees')
        .select(columns)
        .eq('adm_no', admNo)
        .order('created_at', { ascending: true });
      let { data, error } = await query(FEE_TERM_COLUMNS);
      // Term columns not migrated yet: load without them.
      if (error?.code === '42703') ({ data, error } = await query(FEE_COLUMNS));
      if (error) throw error;
      return data || [];
    };

    // Payments the school's bursar recorded in the app (receipts).
    const loadReceipts = async () => {
      const { data, error } = await supabase
        .from('fee_payments')
        .select('id, amount, method, reference, paid_on, receipt_no, term, academic_year')
        .eq('adm_no', admNo)
        .order('paid_on', { ascending: false });
      if (error) {
        if (error.code === '42P01') return []; // table not created yet
        throw error;
      }
      return data || [];
    };

    const [feesRes, schoolRes, optionsRes, termsRes, receiptsRes, payOnline, financeRes] = await Promise.all([
      settle(loadFees()),
      settle(
        schoolId
          ? supabase.from('schools').select('school_name, fee_policy, contact_info').eq('id', schoolId).maybeSingle()
            .then(({ data, error }) => { if (error) throw error; return data; })
          : Promise.resolve(null),
      ),
      settle(schoolId ? loadPaymentOptions(schoolId) : Promise.resolve({ banks: [], mobile: [] })),
      settle(fetchSchoolTerms(schoolId, { includeArchived: true })),
      settle(loadReceipts()),
      // Can parents pay from the app? (false if the function isn't deployed yet)
      schoolId
        ? supabase.rpc('school_mpesa_online', { p_school: schoolId }).then(({ data }) => !!data, () => false)
        : Promise.resolve(false),
      // Invoices, payment plan, certificates (bursar module; empty if not set up).
      settle(loadParentFinance(admNo)),
    ]);

    return {
      student: studentData,
      fees: keepGood(feesRes, previous?.fees),
      school: keepGood(schoolRes, previous?.school),
      options: keepGood(optionsRes, previous?.options),
      terms: termsRes.value || previous?.terms || [],
      receipts: receiptsRes.value || previous?.receipts || [],
      payOnline,
      finance: financeRes.value || previous?.finance || null,
    };
  });

  const student = data?.student ?? null;
  const fees = data?.fees ?? {};       // { value: rows[] } | { error }
  const school = data?.school ?? {};   // { value } | { error }
  const options = data?.options ?? {}; // { value: [] } | { error }
  const terms = data?.terms ?? [];     // school calendar terms (optional)
  const fatalError = failed
    ? (loadError?.message?.includes('admission number')
      ? loadError.message
      : "We couldn't load your fee information.")
    : null;

  const [expanded, setExpanded] = useState({ history: false, policy: false });
  const [openOption, setOpenOption] = useState(null);
  const [payOpen, setPayOpen] = useState(false);

  // --- Actions ---------------------------------------------------------------

  const copy = async (text, what) => {
    try {
      await Clipboard.setStringAsync(String(text));
      Toast.show({ type: 'success', text1: 'Copied', text2: `${what} copied to clipboard`, visibilityTime: 2000 });
    } catch (err) {
      console.error('Copy failed:', err);
      Toast.show({ type: 'error', text1: 'Copy failed', text2: `Couldn't copy ${what.toLowerCase()}` });
    }
  };

  const open = async (url, fallbackText) => {
    try {
      await Linking.openURL(url);
    } catch {
      Toast.show({ type: 'info', text1: "Can't open on this device", text2: fallbackText });
    }
  };

  // --- States ------------------------------------------------------------------

  const screenProps = { maxWidth: 900, background: c.gradient[0], topColor: c.gradient[0] };

  if (loading) {
    return (
      <Screen {...screenProps}>
        <LinearGradient colors={c.gradient} style={styles.fill}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={c.accent} />
          <Text style={styles.muted}>{t('common.loading')}</Text>
        </View>
        </LinearGradient>
      </Screen>
    );
  }

  if (fatalError || !student) {
    return (
      <Screen {...screenProps}>
        <LinearGradient colors={c.gradient} style={styles.fill}>
        <View style={styles.center}>
          <Icon name="alert-circle-outline" size={48} color={c.danger} />
          <Text style={styles.errorText}>{fatalError || "We couldn't load your fee information."}</Text>
          <Pressable onPress={retry} style={styles.primaryButton} accessibilityRole="button">
            <Icon name="refresh" size={18} color="#FFFFFF" />
            <Text style={styles.primaryButtonText}>{t('common.retry')}</Text>
          </Pressable>
        </View>
        </LinearGradient>
      </Screen>
    );
  }

  // --- Derived -------------------------------------------------------------------

  const feeRows = fees.value || [];
  const totalFees = feeRows.reduce((s, r) => s + (Number(r.total_fees) || 0), 0);
  const paidFees = feeRows.reduce((s, r) => s + (Number(r.paid_fees) || 0), 0);
  const balance = totalFees - paidFees;
  const paidRatio = totalFees > 0 ? Math.min(1, Math.max(0, paidFees / totalFees)) : (feeRows.length ? 1 : 0);

  // Split rows into earlier terms (arrears) and the current/upcoming term.
  // (Plain computation: this runs after the early returns above, so no hooks.)
  const calendarById = new Map(terms.map(t => [t.id, t]));
  const periodList = feeRows
    .map(r => feePeriod(r, calendarById))
    .sort((a, b) => a.rank - b.rank || a.createdMs - b.createdMs);
  const currentTerm = pickCurrentTerm(terms.filter(t => t.status === 'active'));
  const newestPeriod = periodList[periodList.length - 1];
  const currentRank = currentTerm ? calendarRank(currentTerm) : newestPeriod?.rank ?? 0;
  const currentLabel = currentTerm
    ? [currentTerm.term_name, currentTerm.academic_year].filter(Boolean).join(' ')
    : newestPeriod?.label || '';
  // Rows with no year/term at all (rank 0) can't be placed, so they count as current.
  const periods = periodList.map(p => ({ ...p, past: p.rank > 0 && p.rank < currentRank }));
  const pastDue = periods.filter(p => p.past).reduce((sum, p) => sum + p.due, 0);
  const arrears = Math.max(0, pastDue);
  const currentDue = balance - pastDue;
  const currentBilled = periods.some(p => !p.past);

  const receipts = (data?.receipts || []).map(p => ({
    key: `receipt-${p.id}`,
    paymentId: p.id,
    amount: Number(p.amount),
    date: p.paid_on ? new Date(`${p.paid_on}T12:00:00`) : null,
    reference: [p.receipt_no, p.reference].filter(Boolean).join(' · '),
    method: p.method,
    description: [p.term, p.academic_year].filter(Boolean).join(' ') || null,
  }));
  const statements = [...feeRows.flatMap(r => parseStatements(r.previous_statements, r.id)), ...receipts]
    .sort((a, b) => (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity));

  const paymentOptions = buildOptions(options.value, student.adm_no, c);
  const contacts = parseContacts(school.value?.contact_info);

  // --- Pieces ----------------------------------------------------------------------

  const amountTile = (label, amount, color) => (
    <View style={styles.amountTile} key={label}>
      <Text style={styles.amountLabel}>{label}</Text>
      <Text style={[styles.amountValue, color && { color }]} numberOfLines={1} adjustsFontSizeToFit>
        {formatKsh(amount)}
      </Text>
    </View>
  );

  const summaryCard = (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{t('fee.summary')}</Text>
      {fees.error ? (
        <Text style={styles.muted}>Couldn't load your fee balance. Pull down to try again.</Text>
      ) : feeRows.length === 0 ? (
        <Text style={styles.muted}>
          No fee record yet. The payment options below still work; contact the school office for your fee amount.
        </Text>
      ) : (
        <>
          <View style={styles.amountRow}>
            {amountTile(t('fee.billed'), totalFees)}
            {amountTile(t('fee.paid'), paidFees, c.good)}
            {amountTile(balance < 0 ? t('fee.credit') : t('fee.balance'), Math.abs(balance), balance > 0 ? c.danger : c.good)}
          </View>
          <View
            style={styles.track}
            accessibilityRole="progressbar"
            accessibilityLabel="Fees paid"
            accessibilityValue={{ min: 0, max: 100, now: Math.round(paidRatio * 100) }}
          >
            <View style={[styles.trackFill, { width: `${paidRatio * 100}%` }]} />
          </View>
          <View style={styles.statusRow}>
            <Icon
              name={balance > 0 ? 'alert-circle' : 'check-circle'}
              size={20}
              color={balance > 0 ? c.danger : c.good}
            />
            <Text style={[styles.statusText, { color: balance > 0 ? c.danger : c.good }]}>
              {balance > 0
                ? `${Math.round(paidRatio * 100)}% paid · ${formatKsh(balance)} outstanding`
                : balance < 0
                  ? `Fully paid, with ${formatKsh(-balance)} in credit`
                  : 'All fees paid'}
            </Text>
          </View>
          {arrears > 0 ? (
            <View style={styles.arrearsBox} accessibilityRole="summary">
              <View style={styles.arrearsHeader}>
                <Icon name="calendar-alert" size={20} color={c.danger} />
                <Text style={styles.arrearsTitle}>{t('fee.arrears')}</Text>
                <Text style={styles.arrearsAmount}>{formatKsh(arrears)}</Text>
              </View>
              <Text style={styles.arrearsText}>
                {`Brought forward from ${periods.filter(p => p.past && p.due > 0).map(p => p.label).join(', ')}.`}
                {!currentLabel
                  ? ''
                  : !currentBilled
                    ? ` No ${currentLabel} fees billed yet.`
                    : ` ${currentLabel}: ${currentDue > 0 ? `${formatKsh(currentDue)} due` : currentDue < 0 ? `${formatKsh(-currentDue)} credit` : 'paid'}.`}
              </Text>
            </View>
          ) : null}
          {periods.length > 1 ? (
            <View style={styles.breakdown}>
              <Text style={styles.breakdownHeading}>{t('fee.statement')}</Text>
              {[...periods].reverse().map((p, i, list) => {
                const showYear = p.year && (i === 0 || list[i - 1].year !== p.year);
                return (
                  <View key={`${p.row.id ?? i}-${i}`}>
                    {showYear ? <Text style={styles.breakdownYear}>{p.year}</Text> : null}
                    <View style={styles.breakdownRow}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.breakdownTerm} numberOfLines={1}>
                          {p.term || 'Fees'}
                          {p.past && p.due > 0 ? <Text style={styles.arrearsTag}>  ARREARS</Text> : null}
                          {!p.past && p.rank === currentRank ? <Text style={styles.currentTag}>  CURRENT</Text> : null}
                        </Text>
                        <Text style={styles.breakdownLabel} numberOfLines={1}>
                          {`${formatKsh(p.total)} billed · ${formatKsh(p.paid)} paid`}
                        </Text>
                      </View>
                      <Text style={[styles.breakdownValue, { color: p.due > 0 ? c.danger : c.good }]}>
                        {p.due > 0 ? `${formatKsh(p.due)} due` : p.due < 0 ? `${formatKsh(-p.due)} credit` : 'Paid'}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </>
      )}
      {data?.payOnline && feeRows.length > 0 ? (
        <Pressable
          onPress={() => setPayOpen(true)}
          accessibilityRole="button"
          style={({ pressed }) => [styles.payButton, pressed && { opacity: 0.85 }]}
        >
          <Icon name="cellphone-message" size={20} color="#FFFFFF" />
          <Text style={styles.payButtonText}>{t('pay.button')}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const optionsCard = (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{t('fee.howToPay')}</Text>
      {options.error ? (
        <Text style={styles.muted}>Couldn't load payment options. Pull down to try again.</Text>
      ) : paymentOptions.length === 0 ? (
        <View style={styles.emptyRow}>
          <Icon name="information-outline" size={22} color={c.muted} />
          <Text style={[styles.muted, { flex: 1 }]}>
            The school hasn't added payment options yet. Please contact the school office.
          </Text>
        </View>
      ) : (
        paymentOptions.map(option => {
          const isOpen = openOption === option.id;
          return (
            <View key={option.id} style={styles.option}>
              <Pressable
                onPress={() => setOpenOption(isOpen ? null : option.id)}
                accessibilityRole="button"
                accessibilityState={{ expanded: isOpen }}
                accessibilityLabel={`${option.name}${option.is_primary ? ', primary' : ''}. ${isOpen ? 'Hide' : 'Show'} details`}
                style={({ pressed }) => [
                  styles.optionHeader,
                  { backgroundColor: option.color },
                  isOpen && styles.optionHeaderOpen,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Icon name={option.icon} size={24} color={option.textColor} />
                <Text style={[styles.optionName, { color: option.textColor }]} numberOfLines={2}>
                  {option.name}
                </Text>
                {option.is_primary ? (
                  <View style={[styles.primaryBadge, { borderColor: option.textColor }]}>
                    <Text style={[styles.primaryBadgeText, { color: option.textColor }]}>PRIMARY</Text>
                  </View>
                ) : null}
                <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={24} color={option.textColor} />
              </Pressable>

              {isOpen ? (
                <View style={styles.optionBody}>
                  {option.details.map(detail => (
                    <View key={detail.label} style={styles.detailRow}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.detailLabel}>{detail.label}</Text>
                        <Text style={styles.detailValue} selectable>{detail.value}</Text>
                      </View>
                      {detail.copyable ? (
                        <Pressable
                          onPress={() => copy(detail.value, detail.label)}
                          accessibilityRole="button"
                          accessibilityLabel={`Copy ${detail.label}`}
                          hitSlop={8}
                          style={({ pressed }) => [styles.copyButton, pressed && { opacity: 0.6 }]}
                        >
                          <Icon name="content-copy" size={20} color={c.accent} />
                        </Pressable>
                      ) : null}
                    </View>
                  ))}
                  {option.note ? <Text style={styles.note}>{option.note}</Text> : null}
                  <Pressable
                    onPress={() => copy(
                      [option.name, ...option.details.map(d => `${d.label}: ${d.value}`)].join('\n'),
                      'Payment details',
                    )}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.secondaryButton, pressed && { opacity: 0.7 }]}
                  >
                    <Icon name="content-copy" size={16} color={c.accent} />
                    <Text style={styles.secondaryButtonText}>{t('fee.copyAll')}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </View>
  );

  const section = (key, icon, title, body) => (
    <View style={styles.card}>
      <Pressable
        onPress={() => setExpanded(prev => ({ ...prev, [key]: !prev[key] }))}
        accessibilityRole="button"
        accessibilityState={{ expanded: expanded[key] }}
        style={({ pressed }) => [styles.sectionHeader, pressed && { opacity: 0.6 }]}
      >
        <Icon name={icon} size={22} color={c.accent} />
        <Text style={styles.sectionTitle}>{title}</Text>
        <Icon name={expanded[key] ? 'chevron-up' : 'chevron-down'} size={22} color={c.muted} />
      </Pressable>
      {expanded[key] ? <View style={styles.sectionBody}>{body}</View> : null}
    </View>
  );

  const historyBody = fees.error ? (
    <Text style={styles.muted}>Couldn't load payment history.</Text>
  ) : statements.length === 0 ? (
    <Text style={styles.muted}>{t('fee.noPayments')}</Text>
  ) : (
    statements.map((s, i) => (
      <Pressable
        key={s.key}
        disabled={!s.paymentId}
        onPress={() => downloadReceipt(s.paymentId).catch((e) => Toast.show({ type: 'error', text1: "Couldn't open the receipt", text2: e.message }))}
        accessibilityRole={s.paymentId ? 'button' : undefined}
        accessibilityLabel={s.paymentId ? `Receipt ${s.reference}. Download` : undefined}
        style={({ pressed }) => [styles.txn, i === statements.length - 1 && { borderBottomWidth: 0 }, pressed && { opacity: 0.6 }]}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.txnTitle} numberOfLines={2}>
            {s.description || s.reference || 'Payment'}
          </Text>
          <Text style={styles.txnMeta} numberOfLines={2}>
            {[
              s.date ? s.date.toLocaleDateString() : null,
              s.method ? String(s.method).toUpperCase() : null,
              s.description && s.reference ? `Ref ${s.reference}` : null,
            ].filter(Boolean).join(' · ') || 'Date not recorded'}
          </Text>
        </View>
        {s.amount !== null ? (
          <Text style={styles.txnAmount} numberOfLines={1}>{formatKsh(s.amount)}</Text>
        ) : null}
        {s.paymentId ? <Icon name="file-download-outline" size={20} color={c.accent} style={{ marginLeft: 8 }} /> : null}
      </Pressable>
    ))
  );

  const policyBody = (
    <>
      {school.error ? (
        <Text style={styles.muted}>Couldn't load the fee policy.</Text>
      ) : school.value?.fee_policy ? (
        <Text style={styles.policyText} selectable>{school.value.fee_policy}</Text>
      ) : (
        <Text style={styles.muted}>No fee policy has been published. Please contact the school for details.</Text>
      )}

      {contacts.phones.map(phone => (
        <Pressable
          key={phone}
          onPress={() => open(`tel:${phone.replace(/[^\d+]/g, '')}`, phone)}
          accessibilityRole="link"
          style={({ pressed }) => [styles.contactButton, pressed && { opacity: 0.8 }]}
        >
          <Icon name="phone" size={18} color="#FFFFFF" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.contactText}>{t('fee.callOffice')}</Text>
            <Text style={styles.contactDetail}>{phone}</Text>
          </View>
        </Pressable>
      ))}
      {contacts.emails.map(email => (
        <Pressable
          key={email}
          onPress={() => open(`mailto:${email}`, email)}
          accessibilityRole="link"
          style={({ pressed }) => [styles.contactButton, pressed && { opacity: 0.8 }]}
        >
          <Icon name="email" size={18} color="#FFFFFF" />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.contactText}>{t('fee.emailOffice')}</Text>
            <Text style={styles.contactDetail}>{email}</Text>
          </View>
        </Pressable>
      ))}
      {school.value?.contact_info && !contacts.phones.length && !contacts.emails.length ? (
        <Text style={[styles.policyText, { marginTop: 12 }]} selectable>
          Contact: {school.value.contact_info}
        </Text>
      ) : null}
    </>
  );

  return (
    <Screen {...screenProps}>
      <LinearGradient colors={c.gradient} style={styles.fill}>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={c.accent} />}
      >
        <View style={styles.header}>
          <Text style={styles.headerTitle}>{t('fee.title')}</Text>
          <Text style={styles.headerSub} numberOfLines={2}>
            {[student.name, student.class && `Class ${student.class}`, `ADM ${student.adm_no}`].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <View style={styles.body}>
          {summaryCard}
          <ParentDocuments
            admNo={student.adm_no}
            finance={data?.finance}
            receipts={data?.receipts || []}
            styles={styles}
            c={c}
          />
          {optionsCard}
          {section('history', 'history', t('fee.history'), historyBody)}
          {section('policy', 'file-document-outline', 'Fee policy & contacts', policyBody)}
        </View>
      </ScrollView>
      </LinearGradient>
      <MpesaPayModal
        visible={payOpen}
        admNo={student.adm_no}
        suggestedAmount={balance}
        onClose={() => setPayOpen(false)}
        onPaid={() => onRefresh()}
      />
    </Screen>
  );
};

// ---------------------------------------------------------------------------
// Payment options
// ---------------------------------------------------------------------------

async function loadPaymentOptions(schoolId) {
  // Group-aware (a group may collect every branch's fees on one paybill). Falls back to the branch's own details.
  const { data: viaRpc, error: rpcError } = await supabase.rpc('fee_payment_options', { p_school: schoolId });
  if (!rpcError && viaRpc) return { banks: viaRpc.banks || [], mobile: viaRpc.mobile || [], paidTo: viaRpc.paid_to || null };
  const [banksRes, mobileRes] = await Promise.all([
    supabase.from('school_bank_accounts').select('*').eq('school_id', schoolId),
    supabase.from('school_mobile_payments').select('*').eq('school_id', schoolId),
  ]);
  if (banksRes.error) throw banksRes.error;
  if (mobileRes.error) throw mobileRes.error;
  return { banks: banksRes.data || [], mobile: mobileRes.data || [] };
}

function buildOptions(data, admNo, c) {
  if (!data) return [];
  const out = [];

  data.banks.forEach(a => {
    const color = brandColor(a.bank_name, c.accent);
    out.push({
      id: `bank_${a.id}`,
      name: a.bank_name,
      icon: 'bank',
      color,
      textColor: textOn(color),
      is_primary: !!a.is_primary,
      details: [
        { label: 'Account name', value: a.account_name, copyable: true },
        { label: 'Account number', value: a.account_number, copyable: true },
        a.branch ? { label: 'Branch', value: a.branch } : null,
        { label: 'Payment reference', value: admNo, copyable: true },
      ].filter(d => d && d.value),
      note: "Use the student's admission number as the payment reference so the school can match your payment.",
    });
  });

  data.mobile.forEach(m => {
    const color = brandColor(m.provider, '#00A95C');
    const schoolRef = String(m.account_reference || '').trim();
    out.push({
      id: `mobile_${m.id}`,
      name: `${m.provider} Paybill`,
      icon: /m-?pesa/i.test(m.provider || '') ? 'cellphone' : 'cellphone-message',
      color,
      textColor: textOn(color),
      is_primary: !!m.is_primary,
      details: [
        { label: 'Paybill number', value: m.paybill_number, copyable: true },
        { label: 'Account number', value: admNo, copyable: true },
      ].filter(d => d.value),
      // A school-wide reference is shown as guidance rather than replacing the
      // student's admission number, which is what identifies the payer.
      note: schoolRef && schoolRef !== admNo ? `School instructions: ${schoolRef}` : null,
    });
  });

  return out.sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const palette = (dark) => ({
  bg: dark ? '#181A20' : '#49AAAE',
  // Same background gradient as the student Home screen.
  gradient: dark ? ['#181A20', '#23262F'] : ['#49AAAE', '#AEF5F8'],
  card: dark ? '#23262F' : '#FFFFFF',
  inset: dark ? '#1C1F26' : '#F3F6F7',
  border: dark ? '#353945' : '#E6EBEE',
  track: dark ? '#353945' : '#E3E9EC',
  text: dark ? '#F5F6FA' : '#1F2933',
  muted: dark ? '#A0A4AE' : '#5F6B76',
  accent: dark ? '#0984e3' : '#037f8c',
  good: dark ? '#4ADE80' : '#2E7D32',
  danger: dark ? '#FF6B6B' : '#C62828',
});

const getStyles = (c) => StyleSheet.create({
  payButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginTop: 16, minHeight: 48, borderRadius: 12, backgroundColor: '#2E7D32', paddingHorizontal: 16,
  },
  payButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  fill: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 12 },
  muted: { fontSize: 14, color: c.muted, lineHeight: 20 },
  errorText: { fontSize: 16, color: c.text, textAlign: 'center' },
  scrollContent: { paddingBottom: 32 },

  // Header sits directly on the gradient, like the Home screen's welcome text.
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
  headerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  headerSub: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    textAlign: 'center',
    marginTop: 4,
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },

  body: { paddingHorizontal: 16, paddingTop: 16, gap: 14, width: '100%', maxWidth: 720, alignSelf: 'center' },
  card: {
    backgroundColor: c.card,
    borderRadius: 16,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
  },
  cardTitle: { fontSize: 18, fontWeight: '800', color: c.text, marginBottom: 12 },

  amountRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  // Three across on most phones; wraps on very narrow screens or large text.
  amountTile: { flexGrow: 1, flexBasis: 96, minWidth: 0, backgroundColor: c.inset, borderRadius: 12, padding: 12 },
  amountLabel: { fontSize: 12, fontWeight: '600', color: c.muted, marginBottom: 2 },
  amountValue: { fontSize: 16, fontWeight: '800', color: c.text },
  track: { height: 10, borderRadius: 5, backgroundColor: c.track, overflow: 'hidden' },
  trackFill: { height: '100%', borderRadius: 5, backgroundColor: c.good },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  statusText: { flex: 1, fontSize: 15, fontWeight: '600' },
  breakdown: { marginTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 8 },
  breakdownRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  breakdownLabel: { flex: 1, fontSize: 14, color: c.muted },
  breakdownValue: { fontSize: 14, fontWeight: '700' },
  breakdownHeading: { fontSize: 15, fontWeight: '800', color: c.text, marginBottom: 4 },
  breakdownYear: { fontSize: 13, fontWeight: '800', color: c.muted, marginTop: 10, letterSpacing: 0.5 },
  breakdownTerm: { fontSize: 15, fontWeight: '700', color: c.text },
  arrearsTag: { fontSize: 11, fontWeight: '800', color: c.danger },
  currentTag: { fontSize: 11, fontWeight: '800', color: c.accent },
  arrearsBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: c.danger,
    gap: 6,
  },
  arrearsHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrearsTitle: { flex: 1, fontSize: 15, fontWeight: '800', color: c.danger },
  arrearsAmount: { fontSize: 15, fontWeight: '800', color: c.danger },
  arrearsText: { fontSize: 14, color: c.text, lineHeight: 20 },

  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  option: { marginBottom: 10 },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  optionHeaderOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  optionName: { flex: 1, fontSize: 16, fontWeight: '700' },
  primaryBadge: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 2 },
  primaryBadgeText: { fontSize: 10, fontWeight: '800' },
  optionBody: {
    backgroundColor: c.inset,
    borderBottomLeftRadius: 12,
    borderBottomRightRadius: 12,
    padding: 14,
    gap: 10,
  },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailLabel: { fontSize: 12, fontWeight: '600', color: c.muted },
  detailValue: { fontSize: 16, fontWeight: '600', color: c.text },
  copyButton: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  note: { fontSize: 13, color: c.muted, lineHeight: 18 },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: c.accent,
  },
  secondaryButtonText: { fontSize: 15, fontWeight: '700', color: c.accent },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 },
  sectionTitle: { flex: 1, fontSize: 17, fontWeight: '700', color: c.text },
  sectionBody: { marginTop: 12 },
  txn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.border,
  },
  txnTitle: { fontSize: 15, fontWeight: '600', color: c.text },
  txnMeta: { fontSize: 12, color: c.muted, marginTop: 2 },
  txnAmount: { fontSize: 15, fontWeight: '700', color: c.good, flexShrink: 0 },
  policyText: { fontSize: 14, color: c.text, lineHeight: 21 },
  contactButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 48,
    backgroundColor: c.accent,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 12,
  },
  contactText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  contactDetail: { color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 2 },

  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: c.accent,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 24,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});

export default Fee;
