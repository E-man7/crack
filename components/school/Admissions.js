// Online admissions.
//  Office: AdmissionsHome (link to share, applicants list, bulk shortlist / interview / offer) → Applicant (details, documents,
//          score, offer letter, enrol = student + parent + first fee bill). Settings in a sheet.
//  Public (no sign-in): PublicApply (<web>/apply/<code>) and ApplicationTrack (<web>/application/<token>: status, offer letter,
//          accept / decline).
import React, { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, Share, Switch, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import * as Clipboard from 'expo-clipboard';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet } from '../finance/ui';
import { exportTable, formatKes, loadSchoolDoc, useLoad } from '../finance/lib';
import { admissionPosterHtml, offerLetterHtml, printHtml, reportHtml } from '../finance/docs';
import { MultiChips, Segments } from './ui';
import { flushSms, fmtWhen, keToIso, rpc } from './lib';
import { linkBase } from './Forms';

export const ADM_STATUS = {
  new: { label: 'New', tone: 'info' }, shortlisted: { label: 'Shortlisted', tone: 'info' },
  interview: { label: 'Interview', tone: 'warning' }, waitlisted: { label: 'Waiting list', tone: 'neutral' },
  offered: { label: 'Offered', tone: 'warning' }, accepted: { label: 'Accepted', tone: 'success' },
  declined: { label: 'Declined', tone: 'danger' }, rejected: { label: 'Not successful', tone: 'danger' },
  withdrawn: { label: 'Withdrawn', tone: 'neutral' }, enrolled: { label: 'Enrolled', tone: 'success' },
};
const FILTERS = {
  todo: ['new', 'shortlisted', 'interview', 'waitlisted'], offers: ['offered', 'accepted'], enrolled: ['enrolled'],
  closed: ['declined', 'rejected', 'withdrawn'],
};
const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const BOARDING = { day: 'Day scholar', boarder: 'Boarder' };
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const applyLink = (base, code) => (base && code ? `${base.replace(/\/$/, '')}/apply/${code}` : null);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

/** School letterhead for documents shown to a family (no sign-in): built from the public RPC's fields. */
const publicSchool = (x) => ({ name: x.school, logo_url: x.logo_url, address: x.address, phone: x.contact, email: x.email });

// ── Shared applicant form (public page and office) ────────────────────────────────────────────
const EMPTY = {
  name: '', gender: '', date_of_birth: '', class_applied: '', boarding: '', previous_school: '', previous_class: '',
  assessment_no: '', assessment_result: '', upi: '', birth_cert_no: '', medical_notes: '', special_needs: '',
  parent_name: '', parent_relationship: 'Parent', parent_phone: '', parent_email: '', parent_id_no: '',
  alt_contact_name: '', alt_contact_phone: '', home_area: '', how_heard: '', answers: {},
};

function ApplicantFields({ f, setF, classes = [], boardingOptions = 'both', questions = [], office }) {
  const c = useColors();
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const setAns = (id, v) => setF((x) => ({ ...x, answers: { ...(x.answers || {}), [id]: v } }));
  const row = { flexDirection: 'row', gap: 8, flexWrap: 'wrap' };
  return (
    <View>
      <SectionTitle>The child</SectionTitle>
      <Field label="Full name (as on the birth certificate) *" value={f.name} onChangeText={set('name')} autoCapitalize="words" />
      <View style={row}>
        <View style={{ flex: 1, minWidth: 200 }}>
          <LabeledChips label="Gender" value={f.gender} onChange={set('gender')} options={[{ value: 'male', label: 'Boy' }, { value: 'female', label: 'Girl' }]} />
        </View>
        <Field label="Date of birth (YYYY-MM-DD)" value={f.date_of_birth} onChangeText={set('date_of_birth')} placeholder="2014-05-21" style={{ flex: 1, minWidth: 180 }} />
      </View>
      {classes.length > 0 && !office
        ? <LabeledChips label="Applying for class / grade *" value={f.class_applied} onChange={set('class_applied')} options={classes.map((x) => ({ value: x, label: x }))} />
        : (
          <>
            {classes.length > 0 && <LabeledChips label="Class / grade *" value={f.class_applied} onChange={set('class_applied')} options={classes.map((x) => ({ value: x, label: x }))} />}
            <Field label={classes.length ? 'Or type the class' : 'Class / grade applying for *'} value={f.class_applied} onChangeText={(v) => set('class_applied')(v.toUpperCase())} autoCapitalize="characters" placeholder="GRADE 7" />
          </>
        )}
      {boardingOptions === 'both' && (
        <LabeledChips label="Day or boarding" value={f.boarding} onChange={set('boarding')} options={[{ value: 'day', label: 'Day scholar' }, { value: 'boarder', label: 'Boarder' }]} />
      )}
      <View style={row}>
        <Field label="Current / previous school" value={f.previous_school} onChangeText={set('previous_school')} style={{ flex: 2, minWidth: 220 }} />
        <Field label="Class there" value={f.previous_class} onChangeText={set('previous_class')} style={{ flex: 1, minWidth: 120 }} />
      </View>
      <View style={row}>
        <Field label="KPSEA / KJSEA / KCPE index no." value={f.assessment_no} onChangeText={set('assessment_no')} style={{ flex: 1, minWidth: 180 }} />
        <Field label="Result / marks / grade" value={f.assessment_result} onChangeText={set('assessment_result')} style={{ flex: 1, minWidth: 180 }} />
      </View>
      <View style={row}>
        <Field label="NEMIS / UPI number" value={f.upi} onChangeText={set('upi')} autoCapitalize="characters" style={{ flex: 1, minWidth: 180 }} />
        <Field label="Birth certificate no." value={f.birth_cert_no} onChangeText={set('birth_cert_no')} style={{ flex: 1, minWidth: 180 }} />
      </View>
      <Field label="Medical conditions / allergies" value={f.medical_notes} onChangeText={set('medical_notes')} multiline />
      <Field label="Special needs or support the school should know about" value={f.special_needs} onChangeText={set('special_needs')} multiline />

      <SectionTitle>Parent / guardian</SectionTitle>
      <View style={row}>
        <Field label="Full name *" value={f.parent_name} onChangeText={set('parent_name')} autoCapitalize="words" style={{ flex: 2, minWidth: 220 }} />
        <Field label="Relationship" value={f.parent_relationship} onChangeText={set('parent_relationship')} style={{ flex: 1, minWidth: 140 }} />
      </View>
      <View style={row}>
        <Field label="Mobile number * (for SMS updates)" value={f.parent_phone} onChangeText={set('parent_phone')} keyboardType="phone-pad" placeholder="0712 345 678" style={{ flex: 1, minWidth: 200 }} />
        <Field label="Email" value={f.parent_email} onChangeText={set('parent_email')} keyboardType="email-address" autoCapitalize="none" style={{ flex: 1, minWidth: 200 }} />
      </View>
      <View style={row}>
        <Field label="ID number" value={f.parent_id_no} onChangeText={set('parent_id_no')} style={{ flex: 1, minWidth: 160 }} />
        <Field label="Home area / estate" value={f.home_area} onChangeText={set('home_area')} style={{ flex: 2, minWidth: 200 }} />
      </View>
      <View style={row}>
        <Field label="Second contact name" value={f.alt_contact_name} onChangeText={set('alt_contact_name')} style={{ flex: 1, minWidth: 200 }} />
        <Field label="Second contact phone" value={f.alt_contact_phone} onChangeText={set('alt_contact_phone')} keyboardType="phone-pad" style={{ flex: 1, minWidth: 160 }} />
      </View>
      <LabeledChips label="How did you hear about us?" value={f.how_heard} onChange={set('how_heard')}
        options={['Friend / parent', 'Facebook', 'WhatsApp', 'Church / mosque', 'Signboard / flyer', 'Other'].map((x) => ({ value: x, label: x }))} />

      {questions.length > 0 && <SectionTitle>A few more questions</SectionTitle>}
      {questions.map((q) => {
        const label = `${q.label}${q.required ? ' *' : ''}`;
        const v = (f.answers || {})[q.id] || '';
        if (q.type === 'yesno') return <LabeledChips key={q.id} label={label} value={v} onChange={(x) => setAns(q.id, x)} options={[{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }]} />;
        if (q.type === 'choice' && (q.options || []).length) return <LabeledChips key={q.id} label={label} value={v} onChange={(x) => setAns(q.id, x)} options={q.options.map((o) => ({ value: o, label: o }))} />;
        return <Field key={q.id} label={label} value={v} onChangeText={(x) => setAns(q.id, x)} multiline />;
      })}
      {!office && <Muted style={{ marginTop: space.sm, color: c.muted }}>Fields marked * are required. The school uses these details only for admission.</Muted>}
    </View>
  );
}

const checkApplicant = (f) => {
  if ((f.name || '').trim().length < 3) return 'Enter the child’s full name.';
  if (!(f.class_applied || '').trim()) return 'Choose the class / grade.';
  if (f.date_of_birth && !isDate(f.date_of_birth)) return 'Enter the date of birth as YYYY-MM-DD, e.g. 2014-05-21.';
  if ((f.parent_name || '').trim().length < 3) return 'Enter the parent / guardian’s name.';
  if ((f.parent_phone || '').replace(/\D/g, '').length < 9) return 'Enter the parent’s mobile number.';
  return '';
};

// ── Office: home ──────────────────────────────────────────────────────────────────────────────
export default function AdmissionsHome({ navigation }) {
  const c = useColors();
  const [year, setYear] = useState(null);
  const d = useLoad(() => rpc('admission_board', { p_year: year }), [year]);
  const [filter, setFilter] = useState('todo');
  const [cls, setCls] = useState('');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState([]);
  const [sheet, setSheet] = useState(''); // settings | add | interview | offer | status:<status>
  const [msg, setMsg] = useState('');
  const x = d.data || {};
  const st = x.settings || {};
  const base = st.link_base || linkBase();
  const link = applyLink(base, st.public_code);
  const counts = x.counts || {};
  useEffect(() => navigation?.addListener?.('focus', () => d.refresh()), [navigation]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember the web address so SMS sent after an online application carry a working tracking link.
  useEffect(() => {
    const here = linkBase();
    if (x.settings && !x.settings.link_base && here) rpc('save_admission_settings', { p: { link_base: here } }).catch(() => {});
  }, [x.settings]); // eslint-disable-line react-hooks/exhaustive-deps

  const classes = useMemo(() => [...new Set((x.rows || []).map((r) => r.class_applied))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [x.rows]);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (x.rows || []).filter((r) => (filter === 'all' || FILTERS[filter].includes(r.status))
      && (!cls || r.class_applied === cls)
      && (!needle || [r.name, r.ref_no, r.parent_name, r.parent_phone, r.previous_school].some((v) => String(v || '').toLowerCase().includes(needle))));
  }, [x.rows, filter, cls, q]);
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((v) => v !== id) : [...s, id]));
  const done = (text) => { setSheet(''); setSel([]); setMsg(text); d.refresh(); flushSms(); };

  const share = async () => {
    const text = `${st.school || 'Our school'} admissions are open. Apply online: ${link}`;
    if (Platform.OS === 'web') { await Clipboard.setStringAsync(text); setMsg('Message copied. Paste it into WhatsApp, Facebook or an SMS.'); return; }
    Share.share({ message: text }).catch(() => {});
  };
  const poster = async () => printHtml(admissionPosterHtml(link, await loadSchoolDoc(), { closes: st.closes_on ? fmtDay(st.closes_on) : null }), 'admissions-poster');
  const exportRows = () => exportTable(`applications-${new Date().toISOString().slice(0, 10)}`,
    ['Ref', 'Name', 'Gender', 'Class', 'Day/boarder', 'Status', 'Parent', 'Phone', 'Previous school', 'Result', 'Home area', 'Applied', 'Interview', 'Score', 'Adm no'],
    rows.map((r) => [r.ref_no, r.name, r.gender, r.class_applied, r.boarding, ADM_STATUS[r.status]?.label, r.parent_name, r.parent_phone,
      r.previous_school, r.assessment_result, r.home_area, fmtDay(r.created_at), r.interview_at ? fmtWhen(r.interview_at) : '', r.score, r.adm_no]));
  const printList = async () => printHtml(reportHtml({ title: 'Applicants', subtitle: `${filter === 'all' ? 'All' : filter} · ${cls || 'all classes'}`, school: await loadSchoolDoc(),
    columns: ['Ref', 'Name', 'Class', 'Parent / phone', 'Status', 'Interview', 'Score'],
    rows: rows.map((r) => [r.ref_no, r.name, r.class_applied, `${r.parent_name} ${r.parent_phone}`, ADM_STATUS[r.status]?.label, r.interview_at ? fmtWhen(r.interview_at) : '', r.score ?? '']) }), 'applicants');

  return (
    <FinPage title="Admissions" subtitle="Online applications, interviews and entrance tests, offer letters and enrolment."
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined}
      actions={(
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button small tone="secondary" icon="cog-outline" label="Settings" onPress={() => setSheet('settings')} />
          <Button small icon="plus" label="Add application" onPress={() => setSheet('add')} />
        </View>
      )}>
      <Card style={{ marginTop: space.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Badge label={st.is_open ? 'Taking applications' : 'Closed'} tone={st.is_open ? 'success' : 'neutral'} icon={st.is_open ? 'door-open' : 'door-closed'} />
          {st.is_open && st.closes_on && <Muted>until {fmtDay(st.closes_on)}</Muted>}
          {st.entry_year && <Muted>· entry {st.entry_term || ''} {st.entry_year}</Muted>}
        </View>
        {link ? (
          <>
            <Text selectable style={[type.bodyStrong, { color: c.primary, marginTop: space.sm }]}>{link}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.sm }}>
              <Button small tone="secondary" icon="content-copy" label="Copy link" onPress={async () => { await Clipboard.setStringAsync(link); setMsg('Link copied.'); }} />
              <Button small tone="secondary" icon="share-variant" label="Share" onPress={share} />
              <Button small tone="secondary" icon="qrcode" label="QR poster" onPress={poster} />
              <Button small tone="ghost" icon="open-in-new" label="Open form" onPress={() => Linking.openURL(link)} />
            </View>
          </>
        ) : (
          <Muted style={{ marginTop: space.sm }}>Open the web app once (or set EXPO_PUBLIC_VERIFY_URL) to get the public link. School code: {st.public_code}</Muted>
        )}
        {!st.is_open && <InfoBanner tone="warning" message="The form is closed. Open it in Settings when you are ready to take applications." style={{ marginTop: space.sm }} />}
      </Card>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="New" value={String(counts.new || 0)} icon="inbox-arrow-down-outline" tone="info" />
        <StatTile label="Interview / test" value={String(counts.interview || 0)} icon="account-voice" tone="warning" />
        <StatTile label="Offers waiting" value={String(counts.offered || 0)} icon="email-fast-outline" tone="warning" />
        <StatTile label="Accepted (to enrol)" value={String(counts.accepted || 0)} icon="account-check-outline" tone="success" />
        <StatTile label="Enrolled" value={String(counts.enrolled || 0)} icon="school-outline" tone="primary" />
      </View>

      <View style={{ marginTop: space.md }}>
        <Segments value={filter} onChange={(v) => { setFilter(v); setSel([]); }} options={[
          { value: 'todo', label: `To review (${FILTERS.todo.reduce((n, s) => n + (counts[s] || 0), 0)})` },
          { value: 'offers', label: 'Offers' }, { value: 'enrolled', label: 'Enrolled' }, { value: 'closed', label: 'Closed' }, { value: 'all', label: 'All' }]} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm, alignItems: 'flex-end' }}>
        <Field label="Search name, ref, phone, school" value={q} onChangeText={setQ} style={{ flex: 1, minWidth: 220 }} />
        {(x.years || []).length > 1 && (
          <View style={{ minWidth: 200 }}>
            <LabeledChips label="Entry year" value={year || ''} onChange={(v) => setYear(v || null)} options={[{ value: '', label: 'All' }, ...x.years.map((y) => ({ value: y, label: y }))]} />
          </View>
        )}
      </View>
      {classes.length > 1 && <LabeledChips label="Class" value={cls} onChange={setCls} options={[{ value: '', label: 'All' }, ...classes.map((v) => ({ value: v, label: v }))]} />}

      {sel.length > 0 && (
        <Card style={{ marginTop: space.sm }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{sel.length} selected</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.sm }}>
            <Button small tone="secondary" icon="star-outline" label="Shortlist" onPress={() => setSheet('status:shortlisted')} />
            <Button small tone="secondary" icon="calendar-clock" label="Invite to interview / test" onPress={() => setSheet('interview')} />
            <Button small icon="email-fast-outline" label="Offer a place" onPress={() => setSheet('offer')} />
            <Button small tone="secondary" icon="timer-sand" label="Waiting list" onPress={() => setSheet('status:waitlisted')} />
            <Button small tone="danger" icon="close" label="Not successful" onPress={() => setSheet('status:rejected')} />
            <Button small tone="ghost" label="Clear" onPress={() => setSel([])} />
          </View>
        </Card>
      )}

      <SectionTitle right={(
        <View style={{ flexDirection: 'row' }}>
          <Button small tone="ghost" icon="checkbox-multiple-marked-outline" label="Select all" onPress={() => setSel(rows.filter((r) => r.status !== 'enrolled').map((r) => r.id))} />
          <Button small tone="ghost" icon="printer" label="Print" onPress={printList} />
          <Button small tone="ghost" icon="download" label="Export" onPress={exportRows} />
        </View>
      )}>
        Applicants ({rows.length})
      </SectionTitle>
      <DataTable rows={rows} keyField="id" onRowPress={(r) => navigation.navigate('SchApplicant', { id: r.id })}
        empty={x.rows?.length ? 'No applications match.' : 'No applications yet. Share the link above, or add a walk-in application.'}
        columns={[
          { key: 'pick', label: '', render: (r) => (r.status === 'enrolled' ? null : (
            <Pressable onPress={() => toggle(r.id)} hitSlop={10} accessibilityRole="checkbox" accessibilityState={{ checked: sel.includes(r.id) }}>
              <Icon name={sel.includes(r.id) ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={sel.includes(r.id) ? c.primary : c.muted} />
            </Pressable>
          )) },
          { key: 'name', label: 'Applicant', flex: 3, render: (r) => (
            <View>
              <Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text>
              <Muted style={{ fontSize: 12 }}>{r.ref_no} · {r.class_applied}{r.boarding ? ` · ${BOARDING[r.boarding]}` : ''}{r.source === 'office' ? ' · office' : ''}</Muted>
            </View>
          ) },
          { key: 'parent_name', label: 'Parent', flex: 2, render: (r) => `${r.parent_name} · ${r.parent_phone}` },
          { key: 'created_at', label: 'Applied', render: (r) => fmtDay(r.created_at) },
          { key: 'status', label: 'Status', render: (r) => (
            <View>
              <Badge label={ADM_STATUS[r.status]?.label || r.status} tone={ADM_STATUS[r.status]?.tone} />
              {r.status === 'interview' && r.interview_at && <Muted style={{ fontSize: 11 }}>{fmtWhen(r.interview_at)}</Muted>}
              {r.status === 'enrolled' && <Muted style={{ fontSize: 11 }}>{r.adm_no}</Muted>}
              {r.score != null && <Muted style={{ fontSize: 11 }}>Score {r.score}</Muted>}
            </View>
          ) },
        ]} />

      <SettingsSheet visible={sheet === 'settings'} onClose={() => setSheet('')} onSaved={() => { setSheet(''); d.refresh(); }} />
      <EditorSheet visible={sheet === 'add'} onClose={() => setSheet('')}
        onSaved={(r) => { done(`Application ${r.ref_no} added.`); navigation.navigate('SchApplicant', { id: r.id }); }} />
      <InterviewSheet visible={sheet === 'interview'} ids={sel} onClose={() => setSheet('')} onDone={(n) => done(`${n} invited.`)} />
      <OfferSheet visible={sheet === 'offer'} ids={sel} onClose={() => setSheet('')} onDone={(n) => done(`${n} offer${n === 1 ? '' : 's'} sent.`)} />
      <StatusSheet visible={sheet.startsWith('status:')} status={sheet.slice(7)} ids={sel} onClose={() => setSheet('')} onDone={(n) => done(`${n} updated.`)} />
    </FinPage>
  );
}

// ── Office: one applicant ─────────────────────────────────────────────────────────────────────
export function Applicant({ id, navigation }) {
  const c = useColors();
  const d = useLoad(() => rpc('application_detail', { p_id: id }), [id]);
  const [sheet, setSheet] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [chk, setChk] = useState(null);
  const a = d.data;
  useEffect(() => {
    if (a) setChk({ score: a.score == null ? '' : String(a.score), assessment_note: a.assessment_note || '', documents: a.documents || {}, app_fee_paid: !!a.app_fee_paid, app_fee_ref: a.app_fee_ref || '' });
  }, [a]);
  if (!id) return <FinPage title="Applicant"><InfoBanner tone="warning" message="No application chosen." /></FinPage>;

  const run = async (key, fn) => {
    setBusy(key); setErr(''); setMsg('');
    try { const m = await fn(); if (m) setMsg(m); d.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const after = (text) => { setSheet(''); setMsg(text); d.refresh(); flushSms(); };
  const status = a?.status;
  const open = ['new', 'shortlisted', 'interview', 'waitlisted'].includes(status);
  const printOffer = async () => printHtml(offerLetterHtml({ ...a, fees: a.fees }, await loadSchoolDoc()), `offer-${a.ref_no}`);
  const answers = (a?.questions || []).filter((q) => (a.answers || {})[q.id]);

  return (
    <FinPage title={a ? a.name : 'Applicant'} subtitle={a ? `${a.ref_no} · ${a.class_applied} · applied ${fmtDay(a.created_at)}${a.source === 'office' ? ' at the office' : ' online'}` : ''}
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined} maxWidth={900}
      actions={a && status !== 'enrolled' ? <Button small tone="secondary" icon="pencil-outline" label="Edit" onPress={() => setSheet('edit')} /> : null}>
      {a && (
        <>
          <Card style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Badge label={ADM_STATUS[status]?.label || status} tone={ADM_STATUS[status]?.tone} />
              {status === 'interview' && <Muted>{fmtWhen(a.interview_at)}{a.interview_venue ? ` · ${a.interview_venue}` : ''}</Muted>}
              {status === 'offered' && <Muted>Offer sent {fmtDay(a.offer_sent_at)}{a.offer_expires ? `, reply by ${fmtDay(a.offer_expires)}` : ''}</Muted>}
              {status === 'enrolled' && <Muted>Admission no. {a.adm_no} · {a.offer?.class}</Muted>}
              {a.reply_note && <Muted>“{a.reply_note}”</Muted>}
            </View>
            <ErrorBanner message={err} />
            {!!msg && <InfoBanner tone="success" message={msg} />}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: space.sm }}>
              {open && status !== 'shortlisted' && <Button small tone="secondary" icon="star-outline" label="Shortlist" onPress={() => setSheet('status:shortlisted')} />}
              {(open || status === 'declined') && <Button small tone="secondary" icon="calendar-clock" label={status === 'interview' ? 'Change interview' : 'Invite to interview / test'} onPress={() => setSheet('interview')} />}
              {(open || ['offered', 'declined'].includes(status)) && <Button small icon="email-fast-outline" label={status === 'offered' ? 'Change / resend offer' : 'Offer a place'} onPress={() => setSheet('offer')} />}
              {['offered', 'accepted'].includes(status) && <Button small icon="school-outline" label="Enrol" onPress={() => setSheet('enrol')} />}
              {status === 'offered' && <Button small tone="secondary" icon="check" label="Family accepted" loading={busy === 'acc'} onPress={() => run('acc', async () => { await rpc('record_offer_reply', { p_id: a.id, p_accept: true }); return 'Recorded as accepted.'; })} />}
              {status === 'offered' && <Button small tone="ghost" icon="close" label="Family declined" loading={busy === 'dec'} onPress={() => run('dec', async () => { await rpc('record_offer_reply', { p_id: a.id, p_accept: false }); return 'Recorded as declined.'; })} />}
              {['offered', 'accepted', 'enrolled', 'declined'].includes(status) && a.offer && <Button small tone="secondary" icon="printer" label="Offer letter" onPress={printOffer} />}
              {open && status !== 'waitlisted' && <Button small tone="secondary" icon="timer-sand" label="Waiting list" onPress={() => setSheet('status:waitlisted')} />}
              {open && <Button small tone="danger" icon="close" label="Not successful" onPress={() => setSheet('status:rejected')} />}
              {(open || status === 'offered' || status === 'accepted') && <Button small tone="ghost" label="Withdrawn" onPress={() => setSheet('status:withdrawn')} />}
              {['rejected', 'withdrawn', 'declined'].includes(status) && <Button small tone="secondary" icon="restore" label="Reopen" onPress={() => setSheet('status:new')} />}
            </View>
          </Card>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
            <Card style={{ flex: 1, minWidth: 280, marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }}>Child</SectionTitle>
              <KV label="Gender" value={a.gender === 'male' ? 'Boy' : a.gender === 'female' ? 'Girl' : '—'} />
              <KV label="Date of birth" value={fmtDay(a.date_of_birth)} />
              <KV label="Class applied" value={a.class_applied} />
              <KV label="Day / boarding" value={BOARDING[a.boarding] || '—'} />
              <KV label="Entry" value={`${a.entry_term_resolved || ''} ${a.entry_year_resolved || ''}`} />
              <KV label="Previous school" value={[a.previous_school, a.previous_class].filter(Boolean).join(', ') || '—'} />
              <KV label="Assessment" value={[a.assessment_no, a.assessment_result].filter(Boolean).join(' · ') || '—'} />
              <KV label="UPI / birth cert." value={[a.upi, a.birth_cert_no].filter(Boolean).join(' · ') || '—'} />
              {!!a.medical_notes && <KV label="Medical" value={a.medical_notes} />}
              {!!a.special_needs && <KV label="Special needs" value={a.special_needs} />}
            </Card>
            <Card style={{ flex: 1, minWidth: 280, marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }}>Parent / guardian</SectionTitle>
              <KV label={a.parent_relationship || 'Parent'} value={a.parent_name} />
              <Pressable onPress={() => Linking.openURL(`tel:+${a.parent_phone}`)}><KV label="Phone" value={`+${a.parent_phone}`} /></Pressable>
              {!!a.parent_email && <KV label="Email" value={a.parent_email} />}
              {!!a.parent_id_no && <KV label="ID no." value={a.parent_id_no} />}
              {!!a.alt_contact_name && <KV label="Second contact" value={`${a.alt_contact_name} ${a.alt_contact_phone || ''}`} />}
              {!!a.home_area && <KV label="Home area" value={a.home_area} />}
              {!!a.how_heard && <KV label="Heard via" value={a.how_heard} />}
              {answers.map((q) => <KV key={q.id} label={q.label} value={a.answers[q.id]} />)}
              {!!a.link && (
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
                  <Muted style={{ flex: 1 }} numberOfLines={1}>Family’s tracking link: {a.link}</Muted>
                  <Button small tone="ghost" icon="content-copy" label="Copy" onPress={() => Clipboard.setStringAsync(a.link)} />
                </View>
              )}
            </Card>
          </View>

          {chk && status !== 'enrolled' && (
            <Card style={{ marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }}>Interview / test, documents and fee</SectionTitle>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <Field label="Score / marks" value={chk.score} onChangeText={(v) => setChk({ ...chk, score: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" style={{ width: 140 }} />
                <Field label="Notes from the interview / test" value={chk.assessment_note} onChangeText={(v) => setChk({ ...chk, assessment_note: v })} multiline style={{ flex: 1, minWidth: 220 }} />
              </View>
              <Muted style={{ marginBottom: 4 }}>Documents seen</Muted>
              {(a.required_documents || []).map((doc) => (
                <View key={doc} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 2 }}>
                  <Switch value={!!chk.documents[doc]} onValueChange={(v) => setChk({ ...chk, documents: { ...chk.documents, [doc]: v } })} />
                  <Text style={[type.body, { color: c.text, marginLeft: 8 }]}>{doc}</Text>
                </View>
              ))}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
                <Switch value={chk.app_fee_paid} onValueChange={(v) => setChk({ ...chk, app_fee_paid: v })} />
                <Text style={[type.body, { color: c.text }]}>Application / interview fee paid</Text>
                {chk.app_fee_paid && <Field label="Receipt / M-PESA code" value={chk.app_fee_ref} onChangeText={(v) => setChk({ ...chk, app_fee_ref: v.toUpperCase() })} style={{ minWidth: 180 }} />}
              </View>
              <Button small label="Save" icon="content-save-outline" loading={busy === 'chk'} style={{ marginTop: space.sm, alignSelf: 'flex-start' }}
                onPress={() => run('chk', async () => { await rpc('record_assessment', { p_id: a.id, p: chk }); return 'Saved.'; })} />
            </Card>
          )}

          {(a.fees?.items || []).length > 0 && (
            <>
              <SectionTitle>First-term fees ({a.fees.term} {a.fees.year}, {BOARDING[a.offer?.boarding || a.boarding || 'day']})</SectionTitle>
              <DataTable rows={[...a.fees.items, { name: 'Total', amount: a.fees.total }]} keyField="name"
                columns={[{ key: 'name', label: 'Item', flex: 2 }, { key: 'amount', label: 'Amount', render: (r) => formatKes(r.amount) }]} />
            </>
          )}
          {!(a.fees?.items || []).length && status !== 'enrolled' && (
            <InfoBanner tone="warning" style={{ marginTop: space.md }}
              message={`There is no fee structure for ${a.offer?.class || a.class_applied}, ${a.fees?.term} ${a.fees?.year}. Offer letters will not list fees and enrolment will not create a bill until the Bursar sets it.`} />
          )}

          <SectionTitle>History</SectionTitle>
          {(a.events || []).map((e, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, paddingVertical: 4 }}>
              <Muted style={{ width: 150 }}>{fmtWhen(e.at)}</Muted>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>
                <Text style={type.bodyStrong}>{(ADM_STATUS[e.action]?.label || e.action).replace(/^./, (s) => s.toUpperCase())}</Text>
                {e.note ? ` · ${e.note}` : ''} <Text style={{ color: c.muted }}>({e.actor})</Text>
              </Text>
            </View>
          ))}

          <EditorSheet visible={sheet === 'edit'} initial={a} onClose={() => setSheet('')} onSaved={() => after('Saved.')} />
          <InterviewSheet visible={sheet === 'interview'} ids={[a.id]} initial={a} onClose={() => setSheet('')} onDone={() => after('Interview / test date sent.')} />
          <OfferSheet visible={sheet === 'offer'} ids={[a.id]} initial={a} onClose={() => setSheet('')} onDone={() => after('Offer sent.')} />
          <StatusSheet visible={sheet.startsWith('status:')} status={sheet.slice(7)} ids={[a.id]} onClose={() => setSheet('')} onDone={() => after('Updated.')} />
          <EnrolSheet visible={sheet === 'enrol'} a={a} onClose={() => setSheet('')}
            onDone={(r) => after(`Enrolled as ${r.adm_no} in ${r.class}. ${billText(r)}`)} navigation={navigation} />
        </>
      )}
    </FinPage>
  );
}

const billText = (r) => {
  if (r.bill === 'billed' || r.bill === 'rebilled') return `First bill: ${formatKes(r.bill_total)} for ${r.term} ${r.year}.`;
  if (r.bill === 'no_charges') return `No bill made: there is no fee structure for ${r.class}, ${r.term} ${r.year}. Bill from Billing once it is set.`;
  if (r.bill === 'failed') return `The student was added but the bill failed: ${r.bill_error}`;
  if (r.bill === 'not_billed') return 'No bill made.';
  return `Bill: ${r.bill}.`;
};

// ── Sheets ────────────────────────────────────────────────────────────────────────────────────
function EditorSheet({ visible, initial, onClose, onSaved }) {
  const [f, setF] = useState(EMPTY);
  const [sms, setSms] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const s = useLoad(() => (visible ? rpc('admission_settings_get') : Promise.resolve(null)), [visible]);
  useEffect(() => {
    if (!visible) return;
    setErr('');
    setF(initial ? Object.fromEntries(Object.keys(EMPTY).map((k) => [k, initial[k] == null ? EMPTY[k] : (k === 'parent_phone' || k === 'alt_contact_phone') && /^254\d{9}$/.test(initial[k]) ? `0${initial[k].slice(3)}` : initial[k]])) : EMPTY);
  }, [visible, initial]);
  const classes = s.data ? (s.data.classes?.length ? s.data.classes : s.data.known_classes || []) : [];
  const save = async () => {
    const problem = checkApplicant(f);
    if (problem) { setErr(problem); return; }
    setBusy(true); setErr('');
    try { onSaved(await rpc('save_application', { p: { ...f, id: initial?.id, send_sms: !initial && sms } })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={initial ? 'Edit application' : 'Add an application'} maxWidth={720}
      subtitle={initial ? initial.ref_no : 'For a walk-in or a paper form.'}
      footer={<Button label={initial ? 'Save' : 'Add application'} icon="check" loading={busy} onPress={save} />}>
      <ApplicantFields f={f} setF={setF} classes={classes} questions={s.data?.questions || []} office />
      {!initial && (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
          <Switch value={sms} onValueChange={setSms} />
          <Muted style={{ marginLeft: 8, flex: 1 }}>SMS the parent the reference number and tracking link</Muted>
        </View>
      )}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function NotifySwitch({ value, onChange, label = 'Tell the family by SMS' }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
      <Switch value={value} onValueChange={onChange} />
      <Text style={[type.body, { color: c.text, marginLeft: 8 }]}>{label}</Text>
    </View>
  );
}

function StatusSheet({ visible, status, ids, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (visible) { setNote(''); setErr(''); setNotify(['rejected', 'waitlisted'].includes(status)); } }, [visible, status]);
  const label = ADM_STATUS[status]?.label || status;
  const canNotify = ['rejected', 'waitlisted', 'shortlisted'].includes(status);
  const go = async () => {
    setBusy(true); setErr('');
    try { onDone(await rpc('set_application_status', { p_ids: ids, p_status: status, p_note: note || null, p_notify: canNotify && notify })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={status === 'new' ? 'Reopen' : `Mark as ${label.toLowerCase()}`}
      subtitle={`${ids.length} application${ids.length === 1 ? '' : 's'}`}
      footer={<Button label="Confirm" icon="check" tone={status === 'rejected' ? 'danger' : 'primary'} loading={busy} onPress={go} />}>
      <Field label="Note (staff only)" value={note} onChangeText={setNote} multiline />
      {canNotify && <NotifySwitch value={notify} onChange={setNotify} />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function InterviewSheet({ visible, ids, initial, onClose, onDone }) {
  const [f, setF] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setErr('');
    const at = initial?.interview_at ? new Date(new Date(initial.interview_at).getTime() + 3 * 3600e3).toISOString() : '';
    setF({ date: at.slice(0, 10), time: at.slice(11, 16) || '09:00', venue: initial?.interview_venue || '', note: initial?.interview_note || 'Bring the documents listed and a pen.', notify: true });
  }, [visible, initial]);
  const go = async () => {
    const at = keToIso(f.date, f.time);
    if (!at) { setErr('Enter the date (YYYY-MM-DD) and time (HH:MM).'); return; }
    setBusy(true); setErr('');
    try { onDone(await rpc('schedule_interview', { p_ids: ids, p_at: at, p_venue: f.venue || null, p_note: f.note || null, p_notify: f.notify })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Interview / entrance test" subtitle={`${ids.length} applicant${ids.length === 1 ? '' : 's'}`}
      footer={<Button label="Save and invite" icon="calendar-check" loading={busy} onPress={go} />}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Date (YYYY-MM-DD)" value={f.date} onChangeText={(v) => setF({ ...f, date: v })} placeholder="2027-01-09" style={{ flex: 1 }} />
        <Field label="Time" value={f.time} onChangeText={(v) => setF({ ...f, time: v })} placeholder="09:00" style={{ width: 110 }} />
      </View>
      <Field label="Venue" value={f.venue} onChangeText={(v) => setF({ ...f, venue: v })} placeholder="School hall" />
      <Field label="Note for the family (in the SMS)" value={f.note} onChangeText={(v) => setF({ ...f, note: v })} multiline />
      <NotifySwitch value={!!f.notify} onChange={(v) => setF({ ...f, notify: v })} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function OfferSheet({ visible, ids, initial, onClose, onDone }) {
  const s = useLoad(() => (visible ? rpc('admission_settings_get') : Promise.resolve(null)), [visible]);
  const [f, setF] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setErr('');
    const o = initial?.offer || {};
    const in14 = new Date(Date.now() + 14 * 864e5 + 3 * 3600e3).toISOString().slice(0, 10);
    setF({ class: o.class || initial?.class_applied || '', boarding: o.boarding || initial?.boarding || '', entry_year: o.entry_year || initial?.entry_year_resolved || '',
      entry_term: o.entry_term || initial?.entry_term_resolved || '', report_date: o.report_date || '', expires: initial?.offer_expires || in14,
      requirements: o.requirements || '', note: o.note || '', notify: true });
  }, [visible, initial]);
  useEffect(() => {
    if (s.data && visible && !initial) setF((x) => ({ ...x, entry_year: x.entry_year || s.data.entry_year || '', entry_term: x.entry_term || s.data.entry_term || '' }));
  }, [s.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const classes = s.data ? (s.data.classes?.length ? s.data.classes : s.data.known_classes || []) : [];
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const go = async () => {
    if (f.expires && !isDate(f.expires)) { setErr('Enter the reply-by date as YYYY-MM-DD.'); return; }
    if (f.report_date && !isDate(f.report_date)) { setErr('Enter the reporting date as YYYY-MM-DD.'); return; }
    setBusy(true); setErr('');
    try { onDone(await rpc('make_offer', { p_ids: ids, p_offer: f, p_notify: f.notify })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Offer a place" maxWidth={640}
      subtitle={ids.length > 1 ? `${ids.length} applicants. Leave the class empty to offer each the class they applied for.` : initial?.name}
      footer={<Button label="Send offer" icon="email-fast-outline" loading={busy} onPress={go} />}>
      {classes.length > 0 && <LabeledChips label="Class" value={f.class} onChange={set('class')} options={[...(ids.length > 1 ? [{ value: '', label: 'As applied' }] : []), ...classes.map((x) => ({ value: x, label: x }))]} />}
      <LabeledChips label="Day or boarding" value={f.boarding} onChange={set('boarding')} options={[{ value: '', label: 'As applied' }, { value: 'day', label: 'Day scholar' }, { value: 'boarder', label: 'Boarder' }]} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Field label="Entry year" value={f.entry_year} onChangeText={set('entry_year')} keyboardType="number-pad" style={{ width: 120 }} />
        <View style={{ flex: 1, minWidth: 220 }}><LabeledChips label="Entry term" value={f.entry_term} onChange={set('entry_term')} options={TERMS.map((t) => ({ value: t, label: t }))} /></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Reporting date (YYYY-MM-DD)" value={f.report_date} onChangeText={set('report_date')} style={{ flex: 1 }} />
        <Field label="Reply by (YYYY-MM-DD)" value={f.expires} onChangeText={set('expires')} style={{ flex: 1 }} />
      </View>
      <Field label="Requirements / what to bring" value={f.requirements} onChangeText={set('requirements')} multiline placeholder="Uniform, shoes, mattress, books list…" />
      <Field label="Note in the letter" value={f.note} onChangeText={set('note')} multiline />
      <Muted>The letter lists the first-term fees from the fee structure and your standard terms from Settings.</Muted>
      <NotifySwitch value={!!f.notify} onChange={set('notify')} label="SMS the family the offer with a link to accept" />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function EnrolSheet({ visible, a, onClose, onDone }) {
  const [f, setF] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible && a) { setErr(''); setF({ adm: '', cls: a.offer?.class || a.class_applied, boarding: a.offer?.boarding || a.boarding || 'day', bill: true }); }
  }, [visible, a]);
  const go = async () => {
    setBusy(true); setErr('');
    try { onDone(await rpc('enrol_applicant', { p_id: a.id, p_adm_no: f.adm || null, p_class: f.cls || null, p_boarding: f.boarding, p_bill: f.bill })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={`Enrol ${a?.name || ''}`} subtitle="Adds the student and parent contact, and bills the first term."
      footer={<Button label="Enrol" icon="school-outline" loading={busy} onPress={go} />}>
      <Field label="Admission number" value={f.adm} onChangeText={(v) => setF({ ...f, adm: v.toUpperCase() })} autoCapitalize="characters"
        placeholder={a?.next_adm_no || ''} hint={`Leave empty to use the next number: ${a?.next_adm_no || '—'}`} />
      <Field label="Class" value={f.cls} onChangeText={(v) => setF({ ...f, cls: v.toUpperCase() })} autoCapitalize="characters" />
      <LabeledChips label="Day or boarding" value={f.boarding} onChange={(v) => setF({ ...f, boarding: v })} options={[{ value: 'day', label: 'Day scholar' }, { value: 'boarder', label: 'Boarder' }]} />
      <NotifySwitch value={!!f.bill} onChange={(v) => setF({ ...f, bill: v })}
        label={`Bill ${a?.fees?.term || 'the first term'} ${a?.fees?.year || ''} now${a?.fees?.total ? ` (about ${formatKes(a.fees.total)})` : ''}`} />
      <Muted style={{ marginTop: space.sm }}>The family gets an SMS with the admission number{f.bill ? ' and the fee amount' : ''}. Parents sign in to the app with the admission number.</Muted>
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// Questions are edited as lines: "Label", "Label *" (required), "Label [Yes|No]" (choice), "Label ?" (yes / no).
const questionsToText = (qs = []) => qs.map((q) => `${q.label}${q.type === 'choice' ? ` [${(q.options || []).join('|')}]` : q.type === 'yesno' ? ' ?' : ''}${q.required ? ' *' : ''}`).join('\n');
const textToQuestions = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 15).map((line, i) => {
  let l = line; let required = false; let qt = 'text'; let options = [];
  if (/\*\s*$/.test(l)) { required = true; l = l.replace(/\*\s*$/, '').trim(); }
  const m = l.match(/\[([^\]]+)\]\s*$/);
  if (m) { qt = 'choice'; options = m[1].split('|').map((o) => o.trim()).filter(Boolean); l = l.slice(0, m.index).trim(); } else if (/\s\?$/.test(l)) { qt = 'yesno'; l = l.replace(/\s\?$/, '?'); }
  return { id: `q${i + 1}`, label: l, type: qt, options, required };
});

function SettingsSheet({ visible, onClose, onSaved }) {
  const c = useColors();
  const s = useLoad(() => (visible ? rpc('admission_settings_get') : Promise.resolve(null)), [visible]);
  const [f, setF] = useState(null);
  const [extra, setExtra] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!s.data) return;
    const x = s.data;
    setF({ is_open: x.is_open, closes_on: x.closes_on || '', intro: x.intro || '', classes: x.classes || [], boarding_options: x.boarding_options,
      entry_year: x.entry_year || '', entry_term: x.entry_term || '', documents: (x.documents || []).join('\n'), questions: questionsToText(x.questions),
      application_fee: String(x.application_fee || 0), fee_instructions: x.fee_instructions || '', adm_prefix: x.adm_prefix || '', adm_digits: String(x.adm_digits || 4),
      contact_phone: x.contact_phone || '', offer_terms: x.offer_terms || '', sms_updates: x.sms_updates });
    setExtra('');
  }, [s.data]);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (newCode = false) => {
    if (f.closes_on && !isDate(f.closes_on)) { setErr('Enter the closing date as YYYY-MM-DD.'); return; }
    setBusy(true); setErr('');
    try {
      const classes = [...f.classes, ...extra.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)];
      await rpc('save_admission_settings', { p: { ...f, classes, closes_on: f.closes_on || null, documents: f.documents.split('\n').map((x) => x.trim()).filter(Boolean),
        questions: textToQuestions(f.questions), application_fee: Number(f.application_fee) || 0, adm_digits: Number(f.adm_digits) || 4,
        link_base: linkBase(), new_code: newCode } });
      onSaved();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const known = [...new Set([...(s.data?.known_classes || []), ...(f?.classes || [])])];
  return (
    <Sheet visible={visible} onClose={onClose} title="Admission settings" maxWidth={680}
      footer={<Button label="Save" icon="content-save-outline" loading={busy} disabled={!f} onPress={() => save(false)} />}>
      {!f ? <Muted>Loading…</Muted> : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
            <Switch value={f.is_open} onValueChange={set('is_open')} />
            <Text style={[type.bodyStrong, { color: c.text, marginLeft: 8 }]}>{f.is_open ? 'Taking applications' : 'Applications closed'}</Text>
          </View>
          <Field label="Closing date (YYYY-MM-DD, optional)" value={f.closes_on} onChangeText={set('closes_on')} />
          <Field label="Welcome text on the form" value={f.intro} onChangeText={set('intro')} multiline placeholder="We are admitting Grade 7 and Grade 10 for 2027. Interviews are on Saturdays." />
          <MultiChips label="Classes taking applications (none = any class)" options={known.map((x) => ({ value: x, label: x }))} value={f.classes} onChange={set('classes')} />
          <Field label="Add classes (comma separated)" value={extra} onChangeText={setExtra} autoCapitalize="characters" placeholder="GRADE 7, FORM 1" />
          <LabeledChips label="Day / boarding" value={f.boarding_options} onChange={set('boarding_options')}
            options={[{ value: 'both', label: 'Both' }, { value: 'day', label: 'Day only' }, { value: 'boarder', label: 'Boarding only' }]} />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Field label="Entry year" value={f.entry_year} onChangeText={set('entry_year')} keyboardType="number-pad" style={{ width: 120 }} />
            <View style={{ flex: 1, minWidth: 220 }}><LabeledChips label="Entry term" value={f.entry_term} onChange={set('entry_term')} options={TERMS.map((t) => ({ value: t, label: t }))} /></View>
          </View>
          <Field label="Documents to bring (one per line)" value={f.documents} onChangeText={set('documents')} multiline />
          <Field label="Extra questions (one per line)" value={f.questions} onChangeText={set('questions')} multiline
            hint="Add * at the end if required, ? for a yes / no question, [Option A|Option B] for choices. E.g. Needs school transport? *" placeholder="Religion [Christian|Muslim|Hindu|Other]" />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Field label="Application / interview fee (KES)" value={f.application_fee} onChangeText={set('application_fee')} keyboardType="number-pad" style={{ width: 200 }} />
            <Field label="How to pay it" value={f.fee_instructions} onChangeText={set('fee_instructions')} style={{ flex: 1, minWidth: 220 }} placeholder="Pay at the office on interview day" />
          </View>
          <Field label="Office phone shown to families" value={f.contact_phone} onChangeText={set('contact_phone')} keyboardType="phone-pad" />
          <Field label="Standard terms on offer letters" value={f.offer_terms} onChangeText={set('offer_terms')} multiline placeholder="Fees are payable before reporting. The school rules apply…" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Admission no. prefix" value={f.adm_prefix} onChangeText={(v) => set('adm_prefix')(v.toUpperCase())} autoCapitalize="characters" style={{ flex: 1 }} />
            <Field label="Digits" value={f.adm_digits} onChangeText={set('adm_digits')} keyboardType="number-pad" style={{ width: 90 }} />
          </View>
          <Muted>Next admission number: {s.data?.next_adm_no} (saved pattern).</Muted>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
            <Switch value={f.sms_updates} onValueChange={set('sms_updates')} />
            <Muted style={{ marginLeft: 8, flex: 1 }}>SMS families when they apply and at each step (about KES 0.80 per SMS)</Muted>
          </View>
          <View style={{ marginTop: space.md }}>
            <Muted>Public code: {s.data?.public_code}. A new code stops the old link working.</Muted>
            <Button small tone="ghost" icon="refresh" label="Make a new link" onPress={() => save(true)} style={{ alignSelf: 'flex-start' }} />
          </View>
        </>
      )}
      <ErrorBanner message={err || s.error} />
    </Sheet>
  );
}

// ── Public: application form ──────────────────────────────────────────────────────────────────
export function PublicApply({ code, onSubmitted }) {
  const c = useColors();
  const [branch, setBranch] = useState(null);   // group link: the branch the family picked
  const eff = branch?.code || code;
  const p = useLoad(() => rpc('admission_portal', { p_code: eff }), [eff]);
  const [f, setF] = useState(EMPTY);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const x = p.data || {};
  if (!code) return <FinPage title="Apply"><InfoBanner tone="warning" message="This link is incomplete. Ask the school for the right one." /></FinPage>;

  const submit = async () => {
    const problem = checkApplicant(f);
    if (problem) { setErr(problem); return; }
    const missing = (x.questions || []).find((q) => q.required && !String((f.answers || {})[q.id] || '').trim());
    if (missing) { setErr(`Please answer: ${missing.label}`); return; }
    setBusy(true); setErr('');
    try { setDone(await rpc('submit_application', { p_code: eff, p: { ...f, boarding: x.boarding_options === 'both' ? f.boarding : x.boarding_options } })); } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <FinPage title={x.school || 'Apply'} subtitle={x.group ? 'Choose the branch you are applying to' : x.group_name ? `Online admission application · ${x.group_name}` : 'Online admission application'}
      loading={p.data === undefined} error={p.error} maxWidth={760}>
      {branch && !done && <Button small tone="ghost" icon="arrow-left" label="Choose another branch" style={{ alignSelf: 'flex-start', marginTop: space.sm }}
        onPress={() => { setBranch(null); setErr(''); }} />}
      {x.found && x.group && (
        <View style={{ marginTop: space.md }}>
          {!!x.motto && <Muted style={{ marginBottom: space.sm }}>{x.motto}</Muted>}
          {(x.branches || []).map((b) => (
            <Card key={b.code} style={{ marginBottom: space.sm }} onPress={b.is_open ? () => setBranch(b) : undefined} accessibilityLabel={b.name}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Icon name="domain" size={24} color={b.is_open ? c.primary : c.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={[type.bodyStrong, { color: c.text }]}>{b.short_name || b.name}</Text>
                  <Muted style={{ fontSize: 12 }}>{[b.short_name ? b.name : null, b.town, (b.classes || []).length ? `Classes: ${(b.classes || []).slice(0, 8).join(', ')}${b.classes.length > 8 ? '…' : ''}` : null].filter(Boolean).join(' · ')}</Muted>
                </View>
                <Badge label={b.is_open ? 'Apply' : 'Closed'} tone={b.is_open ? 'success' : 'neutral'} />
              </View>
            </Card>
          ))}
          {!(x.branches || []).length && <InfoBanner tone="warning" message="No branch is taking applications yet. Please call the school." />}
        </View>
      )}
      {p.data && !x.found && <InfoBanner tone="warning" message="This application link is not valid. Ask the school for the right one." style={{ marginTop: space.md }} />}
      {x.found && !x.group && done && (
        <Card style={{ marginTop: space.md }}>
          <Icon name="check-circle" size={40} color={c.success || c.primary} />
          <Text style={[type.heading, { color: c.text, marginTop: space.sm }]}>Application sent</Text>
          <Text style={[type.body, { color: c.text, marginTop: 4 }]}>Your reference number is <Text style={type.bodyStrong}>{done.ref_no}</Text>. The school will contact you on the phone number you gave.</Text>
          {Number(done.application_fee) > 0 && <InfoBanner tone="info" style={{ marginTop: space.sm }} message={`Application fee: ${formatKes(done.application_fee)}. ${done.fee_instructions || ''}`} />}
          {(done.documents || []).length > 0 && <Muted style={{ marginTop: space.sm }}>Bring these when you are invited: {done.documents.join(', ')}.</Muted>}
          <Button icon="progress-check" label="Track this application" style={{ marginTop: space.md, alignSelf: 'flex-start' }} onPress={() => onSubmitted?.(done.token)} />
          <Muted style={{ marginTop: space.sm }}>Keep the SMS with the tracking link. You can follow the application and accept an offer there.</Muted>
        </Card>
      )}
      {x.found && !x.group && !done && (
        <>
          <Card style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Badge label={x.is_open ? 'Applications open' : 'Applications closed'} tone={x.is_open ? 'success' : 'neutral'} />
              {x.entry_year && <Muted>Entry {x.entry_term || ''} {x.entry_year}</Muted>}
              {x.closes_on && <Muted>· closes {fmtDay(x.closes_on)}</Muted>}
            </View>
            {!!x.intro && <Text style={[type.body, { color: c.text, marginTop: space.sm }]}>{x.intro}</Text>}
            {Number(x.application_fee) > 0 && <Muted style={{ marginTop: space.sm }}>Application fee {formatKes(x.application_fee)}. {x.fee_instructions || ''}</Muted>}
            {!!x.contact && <Muted style={{ marginTop: 4 }}>Questions? Call {x.contact}</Muted>}
          </Card>
          {x.is_open ? (
            <Card style={{ marginTop: space.md }}>
              <ApplicantFields f={f} setF={setF} classes={x.classes || []} boardingOptions={x.boarding_options} questions={x.questions || []} />
              <ErrorBanner message={err} />
              <Button label="Send application" icon="send" loading={busy} onPress={submit} style={{ marginTop: space.md }} />
            </Card>
          ) : <InfoBanner tone="warning" message="The school is not taking applications at the moment. Please check again later or call the school." style={{ marginTop: space.md }} />}
        </>
      )}
    </FinPage>
  );
}

// ── Public: track an application / offer letter ───────────────────────────────────────────────
const STEPS = [['applied', 'Applied'], ['interview', 'Interview / test'], ['offered', 'Offer'], ['enrolled', 'Admitted']];
const stepOf = (s) => ({ new: 0, shortlisted: 0, waitlisted: 0, interview: 1, offered: 2, accepted: 2, declined: 2, enrolled: 3, rejected: 0, withdrawn: 0 }[s] ?? 0);

export function ApplicationTrack({ token }) {
  const c = useColors();
  const d = useLoad(() => rpc('application_by_token', { p_token: token }), [token]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const a = d.data || {};
  if (!token) return <FinPage title="Application"><InfoBanner tone="warning" message="This link is incomplete." /></FinPage>;
  const reply = async (accept) => {
    setBusy(accept ? 'yes' : 'no'); setErr('');
    try { await rpc('reply_offer_by_token', { p_token: token, p_accept: accept, p_note: note || null }); d.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const step = stepOf(a.status);
  const closed = ['rejected', 'withdrawn', 'declined'].includes(a.status);
  const words = {
    new: 'The school has received the application and will contact you.', shortlisted: 'Shortlisted. The school will send the interview / test date.',
    interview: 'Invited for an interview / assessment.', waitlisted: 'On the waiting list. The school will contact you if a place opens.',
    offered: 'A place has been offered. Please read the offer letter and reply.', accepted: 'You accepted the offer. The school will confirm the admission.',
    declined: 'You declined the offer.', rejected: 'The school could not offer a place this time. Thank you for applying.',
    withdrawn: 'This application was withdrawn.', enrolled: `Admitted. Admission number ${a.adm_no || ''}.`,
  };
  return (
    <FinPage title={a.school || 'Application'} subtitle={a.found ? `${a.name} · ${a.ref_no}` : 'Track an application'} loading={d.data === undefined} error={d.error}
      refreshing={d.refreshing} onRefresh={d.refresh} maxWidth={760}>
      {d.data && !a.found && <InfoBanner tone="warning" message="This link is not valid. Please call the school." style={{ marginTop: space.md }} />}
      {a.found && (
        <>
          <Card style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              {STEPS.map(([k, label], i) => {
                const on = !closed && i <= step;
                return (
                  <View key={k} style={{ alignItems: 'center', flex: 1 }}>
                    <Icon name={on ? 'check-circle' : 'circle-outline'} size={26} color={on ? c.primary : c.muted} />
                    <Muted style={{ fontSize: 12, textAlign: 'center' }}>{label}</Muted>
                  </View>
                );
              })}
            </View>
            <View style={{ marginTop: space.md }}><Badge label={ADM_STATUS[a.status]?.label || a.status} tone={ADM_STATUS[a.status]?.tone} /></View>
            <Text style={[type.body, { color: c.text, marginTop: space.sm }]}>{words[a.status]}</Text>
            <Muted style={{ marginTop: 4 }}>Applied {fmtDay(a.applied_on)} for {a.class_applied}.{a.contact ? ` School: ${a.contact}` : ''}</Muted>
          </Card>
          {a.status === 'interview' && a.interview_at && (
            <Card style={{ marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }}>Interview / assessment</SectionTitle>
              <Text style={[type.bodyStrong, { color: c.text }]}>{fmtWhen(a.interview_at)}{a.interview_venue ? ` · ${a.interview_venue}` : ''}</Text>
              {!!a.interview_note && <Text style={[type.body, { color: c.text, marginTop: 4 }]}>{a.interview_note}</Text>}
              {(a.documents || []).length > 0 && <Muted style={{ marginTop: space.sm }}>Bring: {a.documents.join(', ')}.</Muted>}
            </Card>
          )}
          {a.offer && (
            <Card style={{ marginTop: space.md }}>
              <SectionTitle style={{ marginTop: 0 }} right={<Button small tone="secondary" icon="printer" label="Offer letter" onPress={() => printHtml(offerLetterHtml(a, publicSchool(a)), `offer-${a.ref_no}`)} />}>
                Offer of admission
              </SectionTitle>
              <KV label="Class" value={a.offer.class} />
              <KV label="Day / boarding" value={BOARDING[a.offer.boarding] || '—'} />
              <KV label="Starting" value={`${a.offer.entry_term || a.entry_term} ${a.offer.entry_year || a.entry_year}`} />
              {a.offer.report_date && <KV label="Report on" value={fmtDay(a.offer.report_date)} />}
              {a.fees?.total > 0 && <KV label={`Fees ${a.fees.term}`} value={formatKes(a.fees.total)} strong />}
              {a.offer_expires && a.status === 'offered' && <KV label="Reply by" value={fmtDay(a.offer_expires)} />}
              {!!a.offer.requirements && <Muted style={{ marginTop: space.sm }}>{a.offer.requirements}</Muted>}
              {a.can_reply && (
                <>
                  <Field label="Message to the school (optional)" value={note} onChangeText={setNote} multiline style={{ marginTop: space.sm }} />
                  <ErrorBanner message={err} />
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
                    <Button icon="check" label="Accept the place" loading={busy === 'yes'} onPress={() => reply(true)} />
                    <Button tone="secondary" icon="close" label="Decline" loading={busy === 'no'} onPress={() => reply(false)} />
                  </View>
                </>
              )}
              {a.status === 'offered' && !a.can_reply && <InfoBanner tone="warning" message="The reply date has passed. Please call the school." style={{ marginTop: space.sm }} />}
            </Card>
          )}
        </>
      )}
    </FinPage>
  );
}
