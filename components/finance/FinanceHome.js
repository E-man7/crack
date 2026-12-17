// Bursar dashboard + the way into every finance tool.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space, radius } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Card, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { FinPage } from './ui';
import { SOURCE_LABEL, fmtDate, formatKes, invokeFn, rpc, useFinancePerms, useLoad } from './lib';
import { FINANCE_MENU } from './menu';
import ReceiptSheet from './ReceiptSheet';

function Trend({ points }) {
  const c = useColors();
  const max = Math.max(1, ...points.map((p) => Number(p.total) || 0));
  return (
    <View style={styles.trend} accessibilityLabel="Collections in the last 30 days">
      {points.map((p) => (
        <View key={p.day} style={styles.barWrap}>
          <View style={[styles.bar, { height: `${Math.max(2, ((Number(p.total) || 0) / max) * 100)}%`, backgroundColor: Number(p.total) ? c.primary : c.border }]} />
        </View>
      ))}
    </View>
  );
}

export default function FinanceHome({ navigation }) {
  const c = useColors();
  const { width } = useWindowDimensions();
  const perms = useFinancePerms() || {};
  const [open, setOpen] = useState(null);
  const { data: d, error, loading, refreshing, refresh, reload } = useLoad(() => rpc('bursar_dashboard'));

  // Scheduled reminders / instalment nudges, and any queued SMS (best effort).
  useEffect(() => {
    rpc('process_due_reminders').catch(() => {});
    invokeFn('sms-send', {}).catch(() => {});
  }, []);

  const go = (name, params) => navigation?.navigate(name, params);
  const a = d?.alerts || {};
  const term = d?.term || {};
  const rate = Number(term.billed) > 0 ? Math.round((Number(term.paid) / Number(term.billed)) * 100) : null;
  const cols = width >= 1100 ? 4 : width >= 760 ? 3 : 2;

  const alerts = [
    a.pending_approvals > 0 && { icon: 'check-decagram-outline', tone: 'warning', text: `${a.pending_approvals} request(s) waiting for approval`, to: 'FinApprovals' },
    a.unmatched_mpesa > 0 && { icon: 'cellphone-off', tone: 'warning', text: `${a.unmatched_mpesa} M-PESA payment(s) to assign`, to: 'FinFeeDesk' },
    a.pending_expenses > 0 && { icon: 'cart-outline', tone: 'info', text: `${a.pending_expenses} expense(s) waiting for approval`, to: 'FinExpenses' },
    a.cheques_pending > 0 && { icon: 'checkbook', tone: 'info', text: `${a.cheques_pending} cheque(s) not yet cleared`, to: 'FinBanking' },
    a.unclosed_days > 0 && { icon: 'book-alert-outline', tone: 'warning', text: `${a.unclosed_days} day(s) with cash not closed`, to: 'FinCashbook' },
    a.plans_overdue > 0 && { icon: 'calendar-alert', tone: 'danger', text: `${a.plans_overdue} payment plan(s) behind`, to: 'FinPlans' },
    a.not_billed > 0 && perms.can_manage && { icon: 'file-alert-outline', tone: 'info', text: `${a.not_billed} student(s) not billed for ${term.term || 'this term'}`, to: 'FinBilling' },
    a.sms_queued > 0 && { icon: 'message-processing-outline', tone: 'neutral', text: `${a.sms_queued} SMS waiting to send`, to: 'FinSettings' },
  ].filter(Boolean);

  return (
    <FinPage title="Finance" subtitle={term.term ? `${term.term} ${term.academic_year}` : 'Bursar dashboard'} refreshing={refreshing}
      onRefresh={refresh} error={error} loading={loading}>
      {d && (
        <>
          <View style={styles.tiles}>
            <StatTile label={`Today (${d.today.count})`} value={formatKes(d.today.total)} icon="calendar-today" tone="primary" />
            <StatTile label="This week" value={formatKes(d.week)} icon="calendar-week" tone="info" />
            <StatTile label="This month" value={formatKes(d.month)} icon="calendar-month" tone="info" />
            <StatTile label="Outstanding" value={formatKes(d.outstanding)} icon="cash-clock" tone="danger" />
            {term.term && <StatTile label={`Billed ${term.term}`} value={formatKes(term.billed)} icon="file-document-outline" tone="info" />}
            {term.term && <StatTile label={`Collection rate${rate != null ? '' : ''}`} value={rate != null ? `${rate}%` : '—'} icon="percent" tone={rate >= 75 ? 'success' : 'warning'} />}
            {Number(d.credit) > 0 && <StatTile label="Parents in credit" value={formatKes(d.credit)} icon="cash-refund" tone="success" />}
          </View>

          {!!d.books_locked_until && <Muted style={{ marginTop: space.sm }}>Books closed up to {fmtDate(d.books_locked_until)}.</Muted>}
          {!a.today_closed && Number(d.today.count) > 0 && (
            <InfoBanner tone="info" icon="book-clock-outline" style={{ marginTop: space.sm }} message="Remember to count the cash and close today in the Cashbook." />
          )}

          {alerts.length > 0 && <SectionTitle>Needs attention</SectionTitle>}
          {alerts.map((al) => (
            <Card key={al.text} onPress={() => go(al.to)} style={{ marginBottom: 6 }} accessibilityLabel={al.text}>
              <View style={styles.row}>
                <Icon name={al.icon} size={22} color={c[al.tone] || c.muted} />
                <Text style={[type.body, { color: c.text, flex: 1, marginLeft: 10 }]}>{al.text}</Text>
                <Icon name="chevron-right" size={22} color={c.muted} />
              </View>
            </Card>
          ))}

          <SectionTitle>Last 30 days</SectionTitle>
          <Card>
            <Trend points={d.trend || []} />
            <View style={[styles.row, { marginTop: 8, flexWrap: 'wrap', gap: 6 }]}>
              {Object.entries(d.by_method || {}).map(([m, v]) => <Badge key={m} label={`${m} ${formatKes(v)} this month`} tone="neutral" />)}
            </View>
          </Card>

          {(d.classes_owing || []).length > 0 && (
            <>
              <SectionTitle right={<Pressable onPress={() => go('FinDefaulters')}><Text style={[type.label, { color: c.primary }]}>All defaulters</Text></Pressable>}>Classes owing most</SectionTitle>
              <Card>
                {d.classes_owing.map((k) => (
                  <View key={k.class} style={[styles.row, { paddingVertical: 6 }]}>
                    <Text style={[type.bodyStrong, { color: c.text, width: 90 }]}>{k.class}</Text>
                    <Muted style={{ flex: 1 }}>{k.students} student(s)</Muted>
                    <Text style={[type.bodyStrong, { color: c.danger }]}>{formatKes(k.balance)}</Text>
                  </View>
                ))}
              </Card>
            </>
          )}

          {(d.recent || []).length > 0 && (
            <>
              <SectionTitle right={<Pressable onPress={() => go('FinLedger')}><Text style={[type.label, { color: c.primary }]}>All transactions</Text></Pressable>}>Latest payments</SectionTitle>
              {d.recent.map((p) => (
                <Card key={p.id} style={{ marginBottom: 6 }} onPress={() => setOpen(p.id)}>
                  <View style={styles.row}>
                    <View style={{ flex: 1 }}>
                      <Text style={[type.bodyStrong, { color: c.text }]}>{p.name || p.adm_no}</Text>
                      <Muted>{p.receipt_no} · {p.method} · {SOURCE_LABEL[p.source] || p.source} · {fmtDate(p.paid_on)}</Muted>
                    </View>
                    <Text style={[type.bodyStrong, { color: c.success }]}>{formatKes(p.amount)}</Text>
                  </View>
                </Card>
              ))}
            </>
          )}
        </>
      )}

      {FINANCE_MENU.map((g) => {
        const items = g.items.filter((it) => perms[it.perm]);
        if (!items.length) return null;
        return (
          <View key={g.group}>
            <SectionTitle>{g.group}</SectionTitle>
            <View style={styles.grid}>
              {items.map((it) => (
                <Pressable key={it.name} onPress={() => go(it.name)} accessibilityRole="button" accessibilityLabel={`${it.title}. ${it.desc}`}
                  style={({ pressed }) => [styles.tile, { width: `${100 / cols}%` }, pressed && { opacity: 0.8 }]}>
                  <View style={[styles.tileInner, { backgroundColor: c.card, borderColor: c.border }]}>
                    <View style={[styles.tileIcon, { backgroundColor: c.primarySoft }]}>
                      <Icon name={it.icon} size={22} color={c.primary} />
                    </View>
                    <Text style={[type.bodyStrong, { color: c.text, marginTop: 8 }]} numberOfLines={2}>{it.title}</Text>
                    <Muted numberOfLines={2}>{it.desc}</Muted>
                    {it.name === 'FinApprovals' && a.pending_approvals > 0 && <Badge label={String(a.pending_approvals)} tone="warning" style={styles.tileBadge} />}
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        );
      })}
      <ReceiptSheet paymentId={open} onClose={() => setOpen(null)} onChanged={reload} />
    </FinPage>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, marginHorizontal: -4 },
  row: { flexDirection: 'row', alignItems: 'center' },
  trend: { flexDirection: 'row', alignItems: 'flex-end', height: 90, gap: 2 },
  barWrap: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { borderTopLeftRadius: 2, borderTopRightRadius: 2, minHeight: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  tile: { padding: 5 },
  tileInner: { borderWidth: 1, borderRadius: radius.lg, padding: space.md, minHeight: 128 },
  tileIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  tileBadge: { position: 'absolute', top: 10, right: 10 },
});
