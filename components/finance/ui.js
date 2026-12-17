// Building blocks for finance screens: page, responsive table, date range,
// student picker, modal forms, reason prompts.
import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space, radius } from '../../constants/theme';
import { type } from '../../constants/typography';
import {
  Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, Muted, SkeletonList, Title,
} from '../ui/kit';
import { RANGES, STATUS_TONE, formatKes, isISODate, loadRoster, rangeDates } from './lib';

export function FinPage({ title, subtitle, refreshing = false, onRefresh, error, onRetry, actions, children, loading, maxWidth = 1200 }) {
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { maxWidth }]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} /> : undefined}
    >
      {!!title && <Title>{title}</Title>}
      {!!subtitle && <Muted style={{ marginTop: 4 }}>{subtitle}</Muted>}
      {!!actions && <View style={styles.toolbar}>{actions}</View>}
      <ErrorBanner message={error} onRetry={onRetry || onRefresh} style={{ marginTop: space.md }} />
      {loading ? <SkeletonList count={5} style={{ marginTop: space.md }} /> : children}
    </ScrollView>
  );
}

export const Toolbar = ({ children, style }) => <View style={[styles.toolbar, style]}>{children}</View>;

export function StatusBadge({ status, label }) {
  if (!status) return null;
  return <Badge label={label || String(status).replace(/_/g, ' ')} tone={STATUS_TONE[status] || 'neutral'} />;
}

export function Money({ value, tone, strong = true, style }) {
  const c = useColors();
  const color = tone === 'auto' ? (Number(value) > 0 ? c.danger : c.success) : tone ? c[tone] : c.text;
  return <Text style={[strong ? type.bodyStrong : type.body, { color }, style]}>{formatKes(value)}</Text>;
}

/**
 * columns: [{ key, label, flex, align: 'right', money, render(row), hideOnCard }]
 * The first column is the card title on phones.
 */
export function DataTable({ columns, rows, keyField = 'id', onRowPress, empty, limit = 500, rowStyle }) {
  const c = useColors();
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  if (!rows?.length) {
    return empty === null ? null : <EmptyState icon="table-off" title={empty?.title || 'Nothing here yet'} message={empty?.message} />;
  }
  const shown = rows.slice(0, limit);
  const valueOf = (col, r) => (col.render ? col.render(r) : col.money ? formatKes(r[col.key]) : (r[col.key] ?? '—'));
  const asNode = (v, col, strong) => (React.isValidElement(v) ? v : (
    <Text style={[strong ? type.bodyStrong : type.body, { color: c.text, textAlign: col.align === 'right' ? 'right' : 'left' }]} numberOfLines={2}>
      {String(v)}
    </Text>
  ));
  if (wide) {
    return (
      <Card padded={false} style={{ marginTop: space.sm, overflow: 'hidden' }}>
        <View style={[styles.tr, { backgroundColor: c.cardAlt, borderColor: c.border }]}>
          {columns.map((col) => (
            <Text key={col.key || col.label} style={[styles.td, type.label, { color: c.muted, flex: col.flex || 1, textAlign: col.align === 'right' ? 'right' : 'left' }]}>{col.label}</Text>
          ))}
        </View>
        {shown.map((r, i) => (
          <Pressable key={String(r[keyField] ?? i)} onPress={onRowPress ? () => onRowPress(r) : undefined} disabled={!onRowPress}
            style={({ pressed }) => [styles.tr, { borderColor: c.border }, pressed && { backgroundColor: c.cardAlt }, rowStyle?.(r)]}>
            {columns.map((col) => (
              <View key={col.key || col.label} style={[styles.td, { flex: col.flex || 1, alignItems: col.align === 'right' ? 'flex-end' : 'flex-start' }]}>
                {asNode(valueOf(col, r), col)}
              </View>
            ))}
          </Pressable>
        ))}
        {rows.length > limit && <Muted style={{ padding: space.md }}>Showing the first {limit} of {rows.length}. Narrow the filters or export.</Muted>}
      </Card>
    );
  }
  const [first, ...rest] = columns;
  return (
    <View style={{ marginTop: space.sm }}>
      {shown.map((r, i) => (
        <Card key={String(r[keyField] ?? i)} style={[{ marginBottom: space.sm }, rowStyle?.(r)]} onPress={onRowPress ? () => onRowPress(r) : undefined}>
          {asNode(valueOf(first, r), first, true)}
          <View style={styles.cardGrid}>
            {rest.filter((col) => !col.hideOnCard).map((col) => (
              <View key={col.key || col.label} style={styles.cardCell}>
                <Text style={[type.caption, { color: c.muted }]}>{col.label}</Text>
                {asNode(valueOf(col, r), { ...col, align: 'left' })}
              </View>
            ))}
          </View>
        </Card>
      ))}
      {rows.length > limit && <Muted>Showing the first {limit} of {rows.length}.</Muted>}
    </View>
  );
}

/** value: { key, from, to } */
export function RangePicker({ value, onChange, options = RANGES, style }) {
  const custom = value.key === 'custom';
  return (
    <View style={style}>
      <Chips value={value.key} onChange={(key) => onChange({ ...value, key, ...rangeDates(key, value) })} options={options} />
      {custom && (
        <View style={styles.rangeRow}>
          <Field label="From" value={value.from} placeholder="YYYY-MM-DD" style={{ flex: 1, marginRight: 8 }}
            onChangeText={(from) => onChange({ ...value, from })} />
          <Field label="To" value={value.to} placeholder="YYYY-MM-DD" style={{ flex: 1 }}
            onChangeText={(to) => onChange({ ...value, to })} />
        </View>
      )}
    </View>
  );
}
export const validRange = (r) => isISODate(r.from) && isISODate(r.to) && r.from <= r.to;
export const initialRange = (key = 'month') => ({ key, ...rangeDates(key) });

export function Sheet({ visible, title, subtitle, onClose, children, footer, maxWidth = 560 }) {
  const c = useColors();
  return (
    <Modal visible={!!visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Card style={[styles.sheet, { maxWidth }]} padded={false}>
          <View style={[styles.sheetHead, { borderColor: c.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[type.heading, { color: c.text }]}>{title}</Text>
              {!!subtitle && <Muted>{subtitle}</Muted>}
            </View>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={{ padding: 6 }}>
              <Icon name="close" size={22} color={c.muted} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ padding: space.lg }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {!!footer && <View style={[styles.sheetFoot, { borderColor: c.border }]}>{footer}</View>}
        </Card>
      </View>
    </Modal>
  );
}

/** Ask for a reason (voids, rejections, bounces). */
export function ReasonPrompt({ visible, title, message, confirmLabel = 'Confirm', danger, onClose, onSubmit, minLength = 4, placeholder }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (visible) { setReason(''); setError(''); } }, [visible]);
  const submit = async () => {
    if (reason.trim().length < minLength) { setError('Please give a clear reason.'); return; }
    setBusy(true); setError('');
    try { await onSubmit(reason.trim()); onClose(); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title={title} onClose={onClose}
      footer={<><Button label="Cancel" tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
        <Button label={confirmLabel} tone={danger ? 'danger' : 'primary'} onPress={submit} loading={busy} /></>}>
      {!!message && <Muted style={{ marginBottom: space.md }}>{message}</Muted>}
      <Field label="Reason" value={reason} onChangeText={setReason} multiline placeholder={placeholder} autoFocus />
      <ErrorBanner message={error} />
    </Sheet>
  );
}

export function StudentPicker({ visible, onClose, onPick, title = 'Choose a student', exclude }) {
  const c = useColors();
  const [roster, setRoster] = useState([]);
  const [q, setQ] = useState('');
  useEffect(() => { if (visible) { setQ(''); loadRoster().then(setRoster).catch(() => {}); } }, [visible]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const base = exclude ? roster.filter((r) => r.adm_no !== exclude) : roster;
    if (!s) return base.slice(0, 30);
    return base.filter((r) => r.adm_no.toLowerCase().includes(s) || (r.name || '').toLowerCase().includes(s) || String(r.class || '').toLowerCase() === s).slice(0, 40);
  }, [q, roster, exclude]);
  return (
    <Sheet visible={visible} title={title} onClose={onClose}>
      <Field placeholder="Search name, admission number or class" value={q} onChangeText={setQ} autoFocus autoCorrect={false} />
      {list.map((s) => (
        <Pressable key={s.adm_no} onPress={() => { onPick(s); onClose(); }} accessibilityRole="button"
          style={({ pressed }) => [styles.pick, { borderColor: c.border }, pressed && { backgroundColor: c.cardAlt }]}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text>
          <Muted>{s.adm_no} · {s.class}</Muted>
        </Pressable>
      ))}
      {!list.length && <Muted>No students match.</Muted>}
    </Sheet>
  );
}

export function StudentField({ label = 'Student', value, onChange, exclude }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>{label}</Text>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button"
        style={[styles.studentField, { borderColor: c.border, backgroundColor: c.input }]}>
        <Icon name="account-search-outline" size={20} color={c.muted} />
        <Text style={[type.body, { color: value ? c.text : c.muted, marginLeft: 8, flex: 1 }]} numberOfLines={1}>
          {value ? `${value.name} · ${value.adm_no} · ${value.class}` : 'Tap to choose'}
        </Text>
      </Pressable>
      <StudentPicker visible={open} onClose={() => setOpen(false)} onPick={onChange} exclude={exclude} />
    </View>
  );
}

export function KV({ label, value, strong }) {
  const c = useColors();
  return (
    <View style={styles.kv}>
      <Text style={[type.body, { color: c.muted, flex: 1 }]}>{label}</Text>
      <Text style={[strong ? type.bodyStrong : type.body, { color: c.text, textAlign: 'right', flexShrink: 1 }]}>{value}</Text>
    </View>
  );
}

export const LabeledChips = ({ label, ...props }) => {
  const c = useColors();
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>{label}</Text>
      <Chips {...props} />
    </View>
  );
};

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 64, width: '100%', alignSelf: 'center' },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.md },
  tr: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, minHeight: 46 },
  td: { paddingHorizontal: 10, paddingVertical: 8, justifyContent: 'center' },
  cardGrid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  cardCell: { width: '50%', paddingVertical: 4, paddingRight: 8 },
  rangeRow: { flexDirection: 'row', marginTop: space.sm },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: space.md },
  sheet: { width: '100%', borderRadius: radius.lg, overflow: 'hidden' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', padding: space.lg, borderBottomWidth: StyleSheet.hairlineWidth },
  sheetFoot: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  pick: { borderWidth: 1, borderRadius: radius.md, padding: 10, marginBottom: 6 },
  studentField: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 12, minHeight: 48 },
  kv: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
});
