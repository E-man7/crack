// Accounts & invites: who is asking to come in, and codes that let the right people in
// without waiting. Knowing an admission number or TSC number alone opens nothing.
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, KV, ReasonPrompt } from '../finance/ui';
import { classesOf, fmtDate, loadRoster, loadSchoolDoc, useLoad } from '../finance/lib';
import { inviteSlipsHtml, printHtml, shareVia } from '../finance/docs';
import { confirmAsync } from '../../utils/classroom';
import { Segments } from './ui';
import { SMS_UNIT_COST, flushSms, fmtWhen, rpc, toggle, useStaffTools } from './lib';

const ROLES = [{ value: 'parent', label: 'Parents' }, { value: 'teacher', label: 'Teachers' }, { value: 'driver', label: 'Drivers' }, { value: 'admin', label: 'Office staff' }];
const ROLE_NAME = { parent: 'Parent', teacher: 'Teacher', driver: 'Driver', admin: 'Office staff' };

export default function Accounts({ tab: initialTab, role, q }) {
  const tools = useStaffTools();
  const [tab, setTab] = useState(initialTab || 'waiting');
  const l = useLoad(() => rpc('signup_queue'), []);
  const waiting = (l.data || []).filter((r) => r.status === 'pending').length;
  if (!tools) return <FinPage title="Accounts & invites" loading />;
  return (
    <FinPage title="Accounts & invites" subtitle="Nobody sees school information until you invite them or approve them." error={tab === 'waiting' ? l.error : ''} refreshing={l.refreshing} onRefresh={l.refresh}>
      <Segments value={tab} onChange={setTab} options={[{ value: 'waiting', label: waiting ? `Waiting (${waiting})` : 'Waiting', icon: 'account-clock-outline' }, { value: 'invite', label: 'Invite people', icon: 'key-outline' }]} />
      {tab === 'waiting' ? <Queue rows={l.data} onChange={l.reload} /> : <Invite role={role} q={q} school={tools.school_name} />}
    </FinPage>
  );
}

function Queue({ rows, onChange }) {
  const c = useColors();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [reject, setReject] = useState(null);
  const approve = async (r) => {
    if (!(await confirmAsync(`Let ${r.asked_name || r.email} in?`, r.role === 'parent' ? `They will see fees, results, messages and the bus of ${r.record?.name}.` : `They will have the access of ${r.record?.name} (${r.record?.detail}).`, 'Approve'))) return;
    setBusy(r.user_id); setErr('');
    try { await rpc('signup_decide', { p_user: r.user_id, p_approve: true }); onChange(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const pending = (rows || []).filter((r) => r.status === 'pending');
  const done = (rows || []).filter((r) => r.status !== 'pending');
  return (
    <View style={{ marginTop: space.md }}>
      {pending.length > 0 && <InfoBanner message="Before approving, call the phone number the school has on file, not the one the person typed. Anyone can type a number." />}
      <ErrorBanner message={err} />
      {pending.map((r) => (
        <Card key={r.user_id} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{r.asked_name || 'No name given'}</Text>
            <Badge label={ROLE_NAME[r.role]} tone="info" />
          </View>
          <KV label={r.role === 'parent' ? 'Says they are a parent of' : 'Says they are'} value={r.record ? `${r.record.name}${r.record.detail ? ` · ${r.record.detail}` : ''}${r.key ? ` · ${r.key}` : ''}` : 'No longer on record'} strong />
          <KV label="Phone on file (call this one)" value={r.record?.phone || 'None on file'} strong />
          <KV label="Phone they typed" value={r.asked_phone || '—'} />
          <KV label="Email" value={`${r.email || '—'}${r.email_confirmed === false ? ' (not confirmed)' : ''}`} />
          <KV label="Asked" value={fmtWhen(r.asked_at)} />
          {r.record?.accounts > 0 && <InfoBanner tone="warning" message={r.role === 'parent' ? `${r.record.accounts} parent account${r.record.accounts === 1 ? '' : 's'} already open for this learner.` : 'There is already an account for this person.'} style={{ marginTop: 6 }} />}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: space.sm }}>
            <Badge icon={r.phone_match ? 'check' : 'alert-outline'} tone={r.phone_match ? 'success' : 'warning'} label={r.phone_match ? 'Phone matches our record' : 'Phone does not match our record'} />
            {r.can_decide ? (<>
              <Button small icon="check" label="Approve" loading={busy === r.user_id} disabled={!!busy} onPress={() => approve(r)} />
              <Button small tone="secondary" label="Refuse" disabled={!!busy} onPress={() => setReject(r)} />
            </>) : <Muted>Only the Director or School Admin can decide this one, because the person holds a school role.</Muted>}
          </View>
        </Card>
      ))}
      {!!rows && !pending.length && <EmptyState icon="account-check-outline" title="Nobody is waiting" message="People who sign up without an invite code appear here." />}
      {done.length > 0 && <SectionTitle>Last 60 days</SectionTitle>}
      {done.map((r) => (
        <View key={r.user_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderColor: c.border }}>
          <View style={{ flex: 1 }}>
            <Text style={[type.body, { color: c.text }]}>{r.asked_name || r.email} · {ROLE_NAME[r.role]}{r.record ? ` · ${r.record.name}` : ''}</Text>
            <Muted style={{ fontSize: 12 }}>{r.via === 'invite' ? 'Used an invite code' : `${r.status === 'approved' ? 'Approved' : 'Refused'} by ${r.decided_by || 'the office'}`} · {fmtDate(r.decided_at || r.asked_at)}{r.note ? ` · ${r.note}` : ''}</Muted>
          </View>
          <Badge label={r.status === 'approved' ? 'In' : 'Refused'} tone={r.status === 'approved' ? 'success' : 'danger'} />
          {r.status === 'rejected' && r.can_decide && <Button small tone="ghost" label="Approve" loading={busy === r.user_id} onPress={() => approve(r)} />}
        </View>
      ))}
      <ReasonPrompt visible={!!reject} title={`Refuse ${reject?.asked_name || 'this person'}?`} message="They see this note. They still can’t see anything of the school." confirmLabel="Refuse" danger minLength={3} placeholder="e.g. We could not reach you. Please visit the office."
        onClose={() => setReject(null)} onSubmit={async (note) => { await rpc('signup_decide', { p_user: reject.user_id, p_approve: false, p_note: note }); onChange(); }} />
    </View>
  );
}

function Invite({ role: firstRole, q: firstQ, school }) {
  const c = useColors();
  const [role, setRole] = useState(firstRole || 'parent');
  const [klass, setKlass] = useState('');
  const [classes, setClasses] = useState([]);
  const [q, setQ] = useState(firstQ || '');
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { loadRoster().then((r) => { const k = classesOf(r); setClasses(k); setKlass((x) => x || (firstQ ? '' : k[0] || '')); }).catch(() => {}); }, [firstQ]);
  const ready = role !== 'parent' || !!klass || q.trim().length > 1;
  const l = useLoad(() => (ready ? rpc('signup_people', { p_role: role, p_class: role === 'parent' ? klass || null : null, p_q: q || null }) : Promise.resolve([])), [role, klass, q, ready]);
  useEffect(() => { setPicked([]); setMsg(''); }, [role, klass, q]);
  const rows = l.data || [];
  const open = rows.filter((r) => r.can_invite && !r.full);
  const all = open.length > 0 && open.every((r) => picked.includes(r.key));
  const chosen = open.filter((r) => picked.includes(r.key));

  const run = async (key, fn) => { setBusy(key); setErr(''); setMsg(''); try { await fn(); } catch (e) { setErr(e.message); } setBusy(''); };
  const make = () => run('make', async () => { const r = await rpc('signup_invite', { p_role: role, p_keys: picked }); setMsg(`${r.length} code${r.length === 1 ? '' : 's'} ready.`); await l.reload(); });
  const slips = () => run('print', async () => {
    const r = await rpc('signup_invite', { p_role: role, p_keys: picked });
    await printHtml(inviteSlipsHtml(r, { role, school: await loadSchoolDoc() }), 'invite-codes');
    l.reload();
  });
  const sms = async () => {
    const n = chosen.filter((r) => r.phone).length;
    if (!n) { setErr('None of the chosen people has a phone number on file.'); return; }
    if (!(await confirmAsync(`Send ${n} SMS?`, `About KES ${Math.ceil(n * SMS_UNIT_COST)} or a little more if the text is long. Codes go to the numbers the school already has.`, 'Send'))) return;
    run('sms', async () => {
      const r = await rpc('signup_invite_sms', { p_role: role, p_keys: picked });
      flushSms(); l.reload();
      setMsg(`${r.sent} SMS on the way.${r.no_phone ? ` ${r.no_phone} had no phone number.` : ''}`);
    });
  };
  const whatsapp = (r) => run(r.key, () => shareVia('whatsapp', { phone: r.phone, text: `${school || 'School'}: your School360 invite code${role === 'parent' ? ` for ${r.name}` : ''} is ${r.code}. Open the app, tap Sign Up and enter it. Please do not share it.` }));

  return (
    <View style={{ marginTop: space.md }}>
      <Muted>A code opens an account for one person’s record and works for 30 days. {role === 'parent' ? 'Both parents can use the same code.' : 'It works once.'}</Muted>
      <Chips options={ROLES} value={role} onChange={setRole} style={{ marginTop: space.sm }} />
      {role === 'parent' && classes.length > 0 && <Chips options={[{ value: '', label: 'Any class' }, ...classes.map((k) => ({ value: k, label: k }))]} value={klass} onChange={setKlass} style={{ marginTop: space.sm }} />}
      <Field placeholder={role === 'parent' ? 'Search learner or admission number' : 'Search name'} value={q} onChangeText={setQ} autoCorrect={false} style={{ marginTop: space.sm }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Button small tone="ghost" icon={all ? 'checkbox-marked' : 'checkbox-blank-outline'} label={all ? 'Clear' : `Choose all (${open.length})`} disabled={!open.length} onPress={() => setPicked(all ? [] : open.map((r) => r.key))} />
        <Button small icon="key-plus" label={`Make codes (${chosen.length})`} loading={busy === 'make'} disabled={!chosen.length || !!busy} onPress={make} />
        <Button small tone="secondary" icon="printer-outline" label="Print slips" loading={busy === 'print'} disabled={!chosen.length || !!busy} onPress={slips} />
        <Button small tone="secondary" icon="message-text-outline" label="Send by SMS" loading={busy === 'sms'} disabled={!chosen.length || !!busy} onPress={sms} />
      </View>
      <ErrorBanner message={err || l.error} onRetry={l.error ? l.reload : undefined} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {!ready && <Muted style={{ marginTop: space.md }}>Choose a class, or search for a learner.</Muted>}
      {rows.map((r) => {
        const can = r.can_invite && !r.full;
        const on = picked.includes(r.key);
        return (
          <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderColor: c.border }}>
            <Pressable disabled={!can} onPress={() => setPicked((p) => toggle(p, r.key))} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: !can }} accessibilityLabel={r.name}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: can ? 1 : 0.6 }}>
              <Icon name={on ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={on ? c.primary : c.muted} />
              <View style={{ flex: 1 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{r.name || r.key}</Text>
                <Muted style={{ fontSize: 12 }}>{[r.detail, r.phone || 'no phone on file', r.accounts ? `${r.accounts} account${r.accounts === 1 ? '' : 's'}` : 'no account yet'].filter(Boolean).join(' · ')}</Muted>
                {!r.can_invite && <Muted style={{ fontSize: 12 }}>Holds a school role: ask the Director or School Admin.</Muted>}
              </View>
            </Pressable>
            {!!r.code && (<>
              <View style={{ alignItems: 'flex-end' }}>
                <Text selectable style={[type.bodyStrong, { color: c.text, letterSpacing: 1 }]}>{r.code}</Text>
                <Muted style={{ fontSize: 11 }}>until {fmtDate(r.expires_at)}</Muted>
              </View>
              {!!r.phone && <Button small tone="ghost" icon="whatsapp" label="Send" onPress={() => whatsapp(r)} />}
              <Button small tone="ghost" label="Stop" loading={busy === `x${r.key}`} onPress={() => run(`x${r.key}`, async () => { await rpc('signup_invite_cancel', { p_role: role, p_key: r.key }); await l.reload(); })} />
            </>)}
          </View>
        );
      })}
      {ready && l.data && !rows.length && <Muted style={{ marginTop: space.md }}>Nobody found.</Muted>}
      {rows.length >= 500 && <Muted>Showing the first 500. Search or choose a class to narrow it.</Muted>}
    </View>
  );
}
