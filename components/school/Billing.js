// School360 subscription.
//  SubscriptionBanner: trial / grace / locked notice at the top of the School hub.
//  Billing: the school's plan, invoices and "Pay by M-PESA" (Director / School Admin).
//  PlatformConsole: School360 owners only: every school, plans, trial length, billing a term, recording payments.
import React, { useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet } from '../finance/ui';
import { fmtDate, formatKes, invokeFn, useLoad } from '../finance/lib';
import { Segments } from './ui';
import { clearStaffToolsCache, rpc } from './lib';

const STATE = {
  free: ['Free', 'success'], active: ['Active', 'success'], trial: ['Free trial', 'info'], grace: ['Payment overdue', 'warning'], locked: ['Locked', 'danger'],
};

export function SubscriptionBanner({ sub, onOpen }) {
  if (!sub || sub.state === 'free' || sub.state === 'active' && !(Number(sub.unpaid) > 0)) return null;
  const msg = sub.state === 'trial' ? `Free trial: ${sub.days_left} day${sub.days_left === 1 ? '' : 's'} left.`
    : sub.state === 'grace' ? `Your School360 subscription is overdue. ${sub.days_left} day${sub.days_left === 1 ? '' : 's'} before the school tools are locked.`
    : sub.state === 'locked' ? (sub.suspended ? 'School360 is paused for this school. Contact School360.' : 'School360 is locked until the subscription is paid. Parents and students can still sign in.')
    : `An invoice of ${formatKes(sub.unpaid)} is waiting.`;
  return (
    <InfoBanner tone={sub.state === 'locked' ? 'danger' : sub.state === 'grace' ? 'warning' : 'info'} icon="card-account-details-star-outline" message={msg} style={{ marginTop: space.sm }}>
      {onOpen && <Button small tone="secondary" label="Plan & payment" onPress={onOpen} style={{ marginTop: 6, alignSelf: 'flex-start' }} />}
    </InfoBanner>
  );
}

export default function Billing() {
  const c = useColors();
  const s = useLoad(() => rpc('my_subscription'), []);
  const [pay, setPay] = useState(null);
  const d = s.data || {};
  const st = d.state || {};
  const plan = d.plan;
  const est = plan ? Math.max(Number(plan.min || 0), Number(d.students || 0) * Number(plan.rate || 0)) : null;
  return (
    <FinPage title="School360 plan" subtitle={d.school} loading={s.data === undefined} error={s.error} onRetry={s.reload} refreshing={s.refreshing} onRefresh={s.refresh} maxWidth={860}>
      {s.data && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.md }}>
            <StatTile label="Status" value={STATE[st.state]?.[0] || '—'} icon="shield-check-outline" tone={STATE[st.state]?.[1] === 'danger' ? 'danger' : 'primary'} />
            {st.state === 'trial' && <StatTile label="Trial ends" value={fmtDate(st.trial_ends)} icon="calendar-clock" tone="info" />}
            {st.paid_until && <StatTile label="Paid until" value={fmtDate(st.paid_until)} icon="calendar-check" tone="success" />}
            <StatTile label="Unpaid" value={formatKes(st.unpaid || 0)} icon="file-document-alert-outline" tone={Number(st.unpaid) > 0 ? 'warning' : 'success'} />
          </View>
          <SubscriptionBanner sub={st} />
          {st.state === 'free' && <InfoBanner tone="success" message="Your school is on a free plan. Nothing to pay." style={{ marginTop: space.sm }} />}
          {plan && st.state !== 'free' && (
            <Card style={{ marginTop: space.md }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{plan.name} plan</Text>
              <KV label="Price per learner per term" value={formatKes(plan.rate)} />
              {Number(plan.min) > 0 && <KV label="Minimum per term" value={formatKes(plan.min)} />}
              <KV label="Learners now" value={String(d.students)} />
              <KV label="This term would be about" value={formatKes(est)} strong />
            </Card>
          )}
          {d.invoices && (
            <>
              <SectionTitle>Invoices</SectionTitle>
              <DataTable rows={d.invoices} empty={{ title: 'No invoices yet', message: 'School360 invoices appear here at the start of each term.' }} columns={[
                { key: 'invoice_no', label: 'Invoice' },
                { key: 'period', label: 'Period' },
                { key: 'amount', label: 'Amount', render: (i) => `${formatKes(i.amount)}${Number(i.paid_amount) > 0 && i.status !== 'paid' ? ` (paid ${formatKes(i.paid_amount)})` : ''}` },
                { key: 'due_on', label: 'Due', render: (i) => fmtDate(i.due_on) },
                { key: 'status', label: '', render: (i) => (i.status === 'paid' ? <Badge label="Paid" tone="success" />
                  : d.can_pay ? <Button small icon="cellphone" label="Pay by M-PESA" onPress={() => setPay(i)} /> : <Badge label="Unpaid" tone="warning" />) },
              ]} />
            </>
          )}
          {(d.paybill || d.support_phone) && (
            <Card style={{ marginTop: space.md }}>
              {d.paybill && <><KV label="Or pay to School360 paybill" value={d.paybill} strong /><KV label="Account number" value={d.account_hint || 'Invoice number'} /></>}
              {d.support_phone && <KV label="Help" value={d.support_phone} />}
            </Card>
          )}
          {!d.can_pay && <Muted style={{ marginTop: space.md }}>Only the School Director or School Admin can pay.</Muted>}
        </>
      )}
      {pay && <PaySheet invoice={pay} onClose={() => setPay(null)} onPaid={() => { setPay(null); clearStaffToolsCache(); s.reload(); }} />}
    </FinPage>
  );
}

function PaySheet({ invoice, onClose, onPaid }) {
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const poll = (id, tries = 0) => {
    timer.current = setTimeout(async () => {
      try {
        const r = await invokeFn('pay-platform', { action: 'check', id });
        if (r.status === 'paid') { onPaid(); return; }
        if (r.status === 'failed') { setInfo(''); setErr(`Not completed: ${r.result_desc || 'try again'}`); setBusy(false); return; }
      } catch { /* keep trying */ }
      if (tries < 30) poll(id, tries + 1); else setBusy(false);
    }, 4000);
  };
  const start = async () => {
    setBusy(true); setErr(''); setInfo('');
    try {
      const r = await invokeFn('pay-platform', { invoice_id: invoice.id, phone });
      setInfo(r.message || 'Check your phone and enter your M-PESA PIN.');
      poll(r.id);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Sheet visible title={`Pay ${invoice.invoice_no}`} subtitle={`${invoice.period} · ${formatKes(Number(invoice.amount) - Number(invoice.paid_amount || 0))}`} onClose={onClose}
      footer={<Button icon="cellphone-check" label={busy ? 'Waiting for the PIN…' : 'Send M-PESA prompt'} loading={busy} onPress={start} />}>
      <Field label="M-PESA phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712 345 678" />
      {!!info && <InfoBanner tone="info" message={info} />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Platform console (School360 owners) ───────────────────────────────────────────────────
export function PlatformConsole() {
  const o = useLoad(() => rpc('platform_overview'), []);
  const [tab, setTab] = useState('schools');
  const d = o.data || {};
  return (
    <FinPage title="School360 console" subtitle="Schools, plans, billing." loading={o.data === undefined} error={o.error} onRetry={o.reload} refreshing={o.refreshing} onRefresh={o.refresh}>
      {o.data && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.md }}>
            <StatTile label="Schools" value={String((d.schools || []).length)} icon="domain" />
            <StatTile label="Paying / trial" value={`${(d.schools || []).filter((s) => s.status === 'active').length} / ${(d.schools || []).filter((s) => s.status === 'trial').length}`} icon="account-cash-outline" tone="info" />
            <StatTile label="Unpaid invoices" value={formatKes(d.totals?.unpaid || 0)} icon="file-document-alert-outline" tone="warning" />
            <StatTile label="Collected (30 days)" value={formatKes(d.totals?.paid_30d || 0)} icon="cash-check" tone="success" />
          </View>
          <Segments value={tab} onChange={setTab} options={[
            { value: 'schools', label: 'Schools', icon: 'domain' }, { value: 'invoices', label: 'Invoices', icon: 'file-document-outline' },
            { value: 'bill', label: 'Bill a term', icon: 'cash-plus' }, { value: 'settings', label: 'Plans & settings', icon: 'cog-outline' },
          ]} />
          {tab === 'schools' && <PlatformSchools d={d} onChange={o.reload} />}
          {tab === 'invoices' && <PlatformInvoices d={d} onChange={o.reload} />}
          {tab === 'bill' && <PlatformBill d={d} onDone={() => { o.reload(); setTab('invoices'); }} />}
          {tab === 'settings' && <PlatformSettings d={d} onChange={o.reload} />}
        </>
      )}
    </FinPage>
  );
}

function PlatformSchools({ d, onChange }) {
  const [edit, setEdit] = useState(null);
  const [err, setErr] = useState('');
  const ok = useLoad(() => rpc('platform_confirmed'), []);
  const sure = (id) => (ok.data || []).includes(id);
  const confirm = async (s) => { setErr(''); try { await rpc('platform_confirm_school', { p_school: s.school_id, p_on: !sure(s.school_id) }); ok.reload(); } catch (e) { setErr(e.message); } };
  const save = async () => {
    setErr('');
    try {
      await rpc('platform_set_school', { p_school: edit.school_id, p: { status: edit.status, plan_code: edit.plan_code || '', trial_ends: edit.trial_ends || '',
        paid_until: edit.paid_until || '', price_override: String(edit.price_override ?? '').replace(/[^\d.]/g, ''), note: edit.note || '' } });
      setEdit(null); onChange();
    } catch (e) { setErr(e.message); }
  };
  return (
    <View style={{ marginTop: space.md }}>
      <DataTable rows={d.schools || []} keyField="school_id" onRowPress={(s) => setEdit({ ...s })} columns={[
        { key: 'name', label: 'School', flex: 2, render: (s) => `${s.name}${s.group ? ` (${s.group})` : ''}` },
        { key: 'students', label: 'Learners' },
        { key: 'state', label: 'State', render: (s) => <Badge label={STATE[s.state?.state]?.[0] || s.status} tone={STATE[s.state?.state]?.[1]} /> },
        { key: 'until', label: 'Until', render: (s) => fmtDate(s.paid_until || s.trial_ends) },
        { key: 'sure', label: 'Confirmed', render: (s) => (sure(s.school_id) ? 'Yes' : 'No') },
        { key: 'last_active', label: 'Last notice', render: (s) => fmtDate(s.last_active) },
      ]} />
      {edit && (
        <Sheet visible title={edit.name} onClose={() => setEdit(null)} footer={<Button label="Save" onPress={save} />}>
          <Muted>{sure(edit.school_id) ? 'Confirmed: its certificates check as genuine.' : 'Not confirmed: people who scan its certificates see a warning. Confirm only after you have checked the school is real.'}</Muted>
          <Button small tone="secondary" icon="shield-check-outline" label={sure(edit.school_id) ? 'Remove confirmation' : 'Confirm this school'} onPress={() => confirm(edit)} style={{ alignSelf: 'flex-start', marginVertical: 6 }} />
          <LabeledChips label="Status" value={edit.status} onChange={(v) => setEdit({ ...edit, status: v })}
            options={['trial', 'active', 'free', 'suspended'].map((x) => ({ value: x, label: x }))} />
          <LabeledChips label="Plan" value={edit.plan_code} onChange={(v) => setEdit({ ...edit, plan_code: v })}
            options={(d.plans || []).map((p) => ({ value: p.code, label: p.name }))} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Trial ends" value={edit.trial_ends || ''} onChangeText={(v) => setEdit({ ...edit, trial_ends: v })} autoCapitalize="none" style={{ flex: 1 }} />
            <Field label="Paid until" value={edit.paid_until || ''} onChangeText={(v) => setEdit({ ...edit, paid_until: v })} autoCapitalize="none" style={{ flex: 1 }} />
          </View>
          <Field label="Special price per learner per term (blank = plan price)" value={edit.price_override == null ? '' : String(edit.price_override)}
            onChangeText={(v) => setEdit({ ...edit, price_override: v })} keyboardType="numeric" />
          <Field label="Note" value={edit.note || ''} onChangeText={(v) => setEdit({ ...edit, note: v })} />
          <ErrorBanner message={err} />
        </Sheet>
      )}
    </View>
  );
}

function PlatformInvoices({ d, onChange }) {
  const [rec, setRec] = useState(null);
  const [err, setErr] = useState('');
  const save = async () => {
    setErr('');
    try { await rpc('platform_record_payment', { p_invoice: rec.id, p_amount: Number(String(rec.amount).replace(/[^\d.]/g, '')), p_method: rec.method, p_reference: rec.reference || '' }); setRec(null); onChange(); }
    catch (e) { setErr(e.message); }
  };
  const voidIt = async (id) => { try { await rpc('platform_void_invoice', { p_invoice: id }); onChange(); } catch (e) { setErr(e.message); } };
  return (
    <View style={{ marginTop: space.md }}>
      <ErrorBanner message={err} />
      <DataTable rows={d.invoices || []} columns={[
        { key: 'invoice_no', label: 'Invoice' }, { key: 'school', label: 'School', flex: 2 }, { key: 'period', label: 'Period' },
        { key: 'amount', label: 'Amount', render: (i) => `${formatKes(i.amount)}${Number(i.paid_amount) > 0 && i.status === 'unpaid' ? ` (paid ${formatKes(i.paid_amount)})` : ''}` },
        { key: 'status', label: '', render: (i) => (i.status !== 'unpaid' ? <Badge label={i.status} tone={i.status === 'paid' ? 'success' : 'neutral'} /> : (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <Button small label="Record payment" onPress={() => setRec({ id: i.id, no: i.invoice_no, amount: String(Number(i.amount) - Number(i.paid_amount)), method: 'Bank' })} />
            <Button small tone="ghost" label="Void" onPress={() => voidIt(i.id)} />
          </View>
        )) },
      ]} />
      {rec && (
        <Sheet visible title={`Payment for ${rec.no}`} onClose={() => setRec(null)} footer={<Button label="Save" onPress={save} />}>
          <Field label="Amount" value={rec.amount} onChangeText={(v) => setRec({ ...rec, amount: v })} keyboardType="numeric" />
          <LabeledChips label="Method" value={rec.method} onChange={(v) => setRec({ ...rec, method: v })} options={['Bank', 'M-PESA', 'Cheque', 'Cash'].map((x) => ({ value: x, label: x }))} />
          <Field label="Reference" value={rec.reference || ''} onChangeText={(v) => setRec({ ...rec, reference: v })} />
          <ErrorBanner message={err} />
        </Sheet>
      )}
    </View>
  );
}

function PlatformBill({ d, onDone }) {
  const [f, setF] = useState({ period: '', due: '', covers: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await rpc('platform_bill', { p_period: f.period, p_due: f.due || null, p_covers_until: f.covers || null, p_schools: null });
      if (!r.invoices) setErr('No new invoices: every trial / active school already has one for this period.'); else onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      {!d.settings?.billing_on && <InfoBanner tone="warning" message="Billing is paused. Turn on “Charge schools” in Plans & settings first." />}
      <Muted>One invoice for every school on trial or active (free and suspended schools are skipped): learners × plan price, at least the plan minimum.</Muted>
      <Field label="Period" value={f.period} onChangeText={(v) => setF({ ...f, period: v })} placeholder="e.g. 2027 Term 1" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Due on (YYYY-MM-DD)" value={f.due} onChangeText={(v) => setF({ ...f, due: v })} autoCapitalize="none" style={{ flex: 1 }} />
        <Field label="Paid covers until (YYYY-MM-DD)" value={f.covers} onChangeText={(v) => setF({ ...f, covers: v })} autoCapitalize="none" style={{ flex: 1 }} />
      </View>
      <ErrorBanner message={err} />
      <Button label="Create invoices" loading={busy} onPress={go} style={{ alignSelf: 'flex-start', marginTop: space.sm }} />
    </Card>
  );
}

function PlatformSettings({ d, onChange }) {
  const [s, setS] = useState({ ...(d.settings || {}) });
  const [plans, setPlans] = useState((d.plans || []).map((p) => ({ ...p, price_per_student: String(p.price_per_student), min_per_term: String(p.min_per_term) })));
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const save = async () => {
    setErr(''); setOk('');
    try {
      await rpc('platform_save_settings', { p: { billing_on: !!s.billing_on, trial_days: String(s.trial_days), grace_days: String(s.grace_days), paybill: s.paybill || '', account_hint: s.account_hint, support_phone: s.support_phone || '',
        plans: plans.filter((p) => p.code && p.name) } });
      setOk('Saved.'); onChange();
    } catch (e) { setErr(e.message); }
  };
  const setPlan = (i, k, v) => setPlans(plans.map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  return (
    <Card style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
        <Muted style={{ flex: 1 }}>Charge schools (off = billing paused: every school is free, nothing locks, no invoices)</Muted>
        <Switch value={!!s.billing_on} onValueChange={(v) => setS({ ...s, billing_on: v })} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Free trial for new schools (days)" value={String(s.trial_days ?? '')} onChangeText={(v) => setS({ ...s, trial_days: v.replace(/\D/g, '') })} keyboardType="number-pad" style={{ flex: 1 }} />
        <Field label="Grace after expiry (days)" value={String(s.grace_days ?? '')} onChangeText={(v) => setS({ ...s, grace_days: v.replace(/\D/g, '') })} keyboardType="number-pad" style={{ flex: 1 }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="School360 paybill (shown on invoices)" value={s.paybill || ''} onChangeText={(v) => setS({ ...s, paybill: v })} style={{ flex: 1 }} />
        <Field label="Support phone" value={s.support_phone || ''} onChangeText={(v) => setS({ ...s, support_phone: v })} style={{ flex: 1 }} />
      </View>
      <SectionTitle>Plans (price per learner per term)</SectionTitle>
      {plans.map((p, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Code" value={p.code} onChangeText={(v) => setPlan(i, 'code', v)} autoCapitalize="none" editable={!p.saved && !(d.plans || []).some((x) => x.code === p.code)} style={{ flex: 1 }} />
          <Field label="Name" value={p.name} onChangeText={(v) => setPlan(i, 'name', v)} style={{ flex: 1.4 }} />
          <Field label="KES / learner" value={p.price_per_student} onChangeText={(v) => setPlan(i, 'price_per_student', v)} keyboardType="numeric" style={{ flex: 1 }} />
          <Field label="Minimum / term" value={p.min_per_term} onChangeText={(v) => setPlan(i, 'min_per_term', v)} keyboardType="numeric" style={{ flex: 1 }} />
        </View>
      ))}
      <Button small tone="ghost" icon="plus" label="Add plan" onPress={() => setPlans([...plans, { code: '', name: '', price_per_student: '0', min_per_term: '0', active: true, sort: plans.length + 1 }])} style={{ alignSelf: 'flex-start' }} />
      <ErrorBanner message={err} />
      {!!ok && <InfoBanner tone="success" message={ok} />}
      <Button label="Save" onPress={save} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
    </Card>
  );
}
