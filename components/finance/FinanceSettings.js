// Finance settings: letterhead on receipts, notifications, SMS, clearance
// threshold, due days, petty cash float, closing the books — and a link to
// payment details (Director only).
import React, { useEffect, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { File as FSFile } from 'expo-file-system';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, KV, LabeledChips, ReasonPrompt, Toolbar } from './ui';
import { clearSchoolDocCache, fmtDate, isISODate, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';

const TEN_YEARS = 10 * 365 * 24 * 3600;

export default function FinanceSettings({ navigation }) {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [lockDate, setLockDate] = useState('');
  const [askLock, setAskLock] = useState(null);
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const sid = await rpc('current_school_id');
    const [{ data: row, error: e }, { data: school }] = await Promise.all([
      supabase.from('finance_settings').select('*').eq('school_id', sid).maybeSingle(),
      supabase.from('schools').select('school_name, contact_info').eq('id', sid).maybeSingle(),
    ]);
    if (e) throw e;
    return { sid, row: row || { school_id: sid }, school };
  }, []);
  useEffect(() => { if (data) setF({ ...data.row }); }, [data]);
  const can = perms.can_manage;
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setBusy('save'); setMsg(null);
    const row = {
      school_id: data.sid, address: f.address || null, phone: f.phone || null, email: f.email || null, kra_pin: (f.kra_pin || '').toUpperCase() || null,
      receipt_footer: f.receipt_footer || null, logo_url: f.logo_url || null, auto_notify_receipts: !!f.auto_notify_receipts, sms_enabled: !!f.sms_enabled,
      clearance_threshold: Math.min(100, Math.max(0, num(f.clearance_threshold))), invoice_due_days: Math.round(num(f.invoice_due_days)),
      petty_cash_float: num(f.petty_cash_float),
    };
    const { error: e } = await supabase.from('finance_settings').upsert(row, { onConflict: 'school_id' });
    setBusy('');
    if (e) setMsg({ tone: 'danger', text: e.message });
    else { clearSchoolDocCache(); setMsg({ tone: 'success', text: 'Saved.' }); reload(); }
  };

  const pickLogo = async () => {
    setMsg(null);
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: true, aspect: [1, 1] });
    if (r.canceled || !r.assets?.[0]) return;
    setBusy('logo');
    try {
      const a = r.assets[0];
      const ext = (a.mimeType || 'image/png').split('/')[1].replace('jpeg', 'jpg');
      const path = `${data.sid}/logo-${Date.now()}.${ext}`;
      let body;
      if (Platform.OS === 'web') body = a.file || (await (await fetch(a.uri)).blob());
      else { const bytes = await new FSFile(a.uri).bytes(); body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
      const { error: e1 } = await supabase.storage.from('finance-docs').upload(path, body, { contentType: a.mimeType || 'image/png' });
      if (e1) throw e1;
      const { data: signed, error: e2 } = await supabase.storage.from('finance-docs').createSignedUrl(path, TEN_YEARS);
      if (e2) throw e2;
      setF((x) => ({ ...x, logo_url: signed.signedUrl }));
      setMsg({ tone: 'info', text: 'Logo uploaded. Tap Save to use it.' });
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy('');
  };

  const locked = data?.row?.books_locked_until;
  if (!f) return <FinPage title="Finance settings" loading={loading} error={error} onRefresh={refresh} refreshing={refreshing} />;
  return (
    <FinPage title="Finance settings" subtitle="How receipts look and how the finance office works." refreshing={refreshing} onRefresh={refresh} error={error}>
      {!can && <InfoBanner message="Only the Bursar, School Admin or Director can change these." style={{ marginTop: space.md }} />}

      <SectionTitle>Receipt letterhead</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: space.md }}>
          {f.logo_url ? <Image source={{ uri: f.logo_url }} style={{ width: 64, height: 64, borderRadius: 8 }} resizeMode="contain" />
            : <View style={{ width: 64, height: 64, borderRadius: 8, backgroundColor: c.cardAlt }} />}
          <View style={{ flex: 1 }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{data.school?.school_name}</Text>
            {can && <Button label={f.logo_url ? 'Change logo' : 'Add school logo'} icon="image-outline" small tone="secondary" onPress={pickLogo} loading={busy === 'logo'} style={{ alignSelf: 'flex-start', marginTop: 6 }} />}
          </View>
        </View>
        <Field label="Postal / physical address" value={f.address || ''} onChangeText={set('address')} editable={can} />
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Field label="Phone" value={f.phone || ''} onChangeText={set('phone')} editable={can} keyboardType="phone-pad" style={{ flex: 1, minWidth: 150 }} />
          <Field label="Email" value={f.email || ''} onChangeText={set('email')} editable={can} autoCapitalize="none" style={{ flex: 1, minWidth: 150 }} />
          <Field label="KRA PIN" value={f.kra_pin || ''} onChangeText={set('kra_pin')} editable={can} autoCapitalize="characters" style={{ flex: 1, minWidth: 150 }} />
        </View>
        <Field label="Footer on receipts and statements" value={f.receipt_footer || ''} onChangeText={set('receipt_footer')} editable={can} multiline
          placeholder="e.g. Fees once paid are not refundable. Thank you." />
      </Card>

      <SectionTitle>Parents</SectionTitle>
      <Card>
        <LabeledChips label="Notify parents in the app when a payment is recorded" value={!!f.auto_notify_receipts} onChange={can ? set('auto_notify_receipts') : () => {}}
          options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
        <LabeledChips label="Also send SMS (receipts, reminders)" value={!!f.sms_enabled} onChange={can ? set('sms_enabled') : () => {}}
          options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} />
        <Muted>SMS uses Africa's Talking. The school pays per message; app notices are free.</Muted>
      </Card>

      <SectionTitle>Rules</SectionTitle>
      <Card>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Field label="Clearance: minimum % paid" value={String(f.clearance_threshold ?? 100)} onChangeText={set('clearance_threshold')} keyboardType="numeric" editable={can} style={{ flex: 1, minWidth: 150 }} />
          <Field label="Invoices due after (days)" value={String(f.invoice_due_days ?? 14)} onChangeText={set('invoice_due_days')} keyboardType="numeric" editable={can} style={{ flex: 1, minWidth: 150 }} />
          <Field label="Petty cash float (KES)" value={String(f.petty_cash_float ?? 0)} onChangeText={set('petty_cash_float')} keyboardType="numeric" editable={can} style={{ flex: 1, minWidth: 150 }} />
        </View>
      </Card>
      {can && <Toolbar><Button label="Save settings" icon="content-save-outline" onPress={save} loading={busy === 'save'} /></Toolbar>}
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.sm }} />}

      <SectionTitle>Close the books</SectionTitle>
      <Card>
        <KV label="Books closed up to" value={locked ? fmtDate(locked) : 'Open'} strong />
        <Muted>No one can record, void or back-date anything on or before this date. Closing is for month-end or after the auditor signs off.
          {' '}Only the School Director can reopen.</Muted>
        {can && (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: space.sm }}>
            <Field label="Close up to" value={lockDate} onChangeText={setLockDate} placeholder={todayISO()} style={{ flex: 1, minWidth: 150 }} />
            <Button label="Close" icon="lock-outline" style={{ marginBottom: space.md }}
              onPress={() => (isISODate(lockDate) ? setAskLock({ until: lockDate }) : setMsg({ tone: 'danger', text: 'Enter the date as YYYY-MM-DD' }))} />
            {locked && perms.is_director && <Button label="Reopen" icon="lock-open-variant-outline" tone="secondary" style={{ marginBottom: space.md }} onPress={() => setAskLock({ until: null })} />}
          </View>
        )}
      </Card>

      <SectionTitle>Payment details</SectionTitle>
      <Card onPress={() => navigation?.navigate?.('FinPaymentDetails')}>
        <Text style={[type.bodyStrong, { color: c.text }]}>Paybill, bank accounts and M-PESA connection</Text>
        <Muted>{perms.can_edit_payment_details ? 'You can change these (School Director).' : 'View only. Only the School Director can change where money is paid.'}</Muted>
      </Card>
      <ErrorBanner message={error} />

      <ReasonPrompt visible={!!askLock} title={askLock?.until ? `Close the books up to ${fmtDate(askLock.until)}?` : 'Reopen the books?'}
        confirmLabel={askLock?.until ? 'Close books' : 'Reopen'} danger={!askLock?.until} minLength={3}
        onClose={() => setAskLock(null)}
        onSubmit={async (reason) => { await rpc('lock_books', { p_until: askLock.until, p_reason: reason }); setLockDate(''); reload(); }} />
    </FinPage>
  );
}
