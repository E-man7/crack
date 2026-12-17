// Student health records for every student (day and boarding).
//  HealthHome: health alerts by class (allergies, conditions, medicines; printable for trips), parent updates to
//              review, frequent sick-bay visitors, common complaints, medicine given today. Opens the sick bay.
//  HealthProfile: one student's profile (nurse edits), medicines given, sick-bay visits.
//  ParentHealth: the family keeps allergies, conditions, doctor and SHA details up to date.
import React, { useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet, StudentPicker } from '../finance/ui';
import { loadSchoolDoc, useLoad } from '../finance/lib';
import { printHtml, reportHtml } from '../finance/docs';
import { HubTile } from './ui';
import { fmtWhen, rpc } from './lib';

const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const ACTION_LABEL = { returned_to_class: 'Back to class', rest_in_dorm: 'Rest in dorm', admitted: 'Admitted', sent_home: 'Sent home', referred: 'Referred to hospital' };
const FIELDS = [
  ['allergies', 'Allergies (food, medicine, insects)', 'Peanuts, penicillin…'],
  ['conditions', 'Medical conditions', 'Asthma, epilepsy, diabetes, sickle cell…'],
  ['medications', 'Regular medicines', 'Inhaler before games, …'],
  ['disability', 'Disability / support needs', ''],
  ['dietary', 'Diet', 'Vegetarian, no pork…'],
  ['emergency_note', 'In an emergency', 'Inhaler is in the bag; call the doctor first…'],
  ['doctor_name', 'Family doctor', ''],
  ['doctor_phone', 'Doctor’s phone', ''],
  ['hospital', 'Preferred hospital', ''],
  ['insurance_no', 'SHA / insurance no.', ''],
];
const alertText = (a) => [a.allergies && `Allergies: ${a.allergies}`, a.conditions && `Conditions: ${a.conditions}`, a.medications && `Medicines: ${a.medications}`,
  a.dietary && `Diet: ${a.dietary}`, a.emergency_note && `Emergency: ${a.emergency_note}`].filter(Boolean).join(' · ');

export default function HealthHome({ navigation }) {
  const c = useColors();
  const [cls, setCls] = useState(null);
  const d = useLoad(() => rpc('health_dashboard', { p_class: cls }), [cls]);
  const [pick, setPick] = useState(false);
  const x = d.data || {};
  useEffect(() => navigation?.addListener?.('focus', () => d.refresh()), [navigation]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (x.my_class && cls === null && !x.can_manage) setCls(x.my_class); }, [x.my_class]); // eslint-disable-line react-hooks/exhaustive-deps
  const classes = [...new Set((x.alerts || []).map((a) => a.class))];
  const open = (adm) => navigation.navigate('SchHealthProfile', { adm });
  const printAlerts = async () => printHtml(reportHtml({
    title: 'Student health alerts', subtitle: `${cls || 'All classes'} · confidential: for staff on duty, trips and games`, school: await loadSchoolDoc(),
    columns: ['Student', 'Class', 'Allergies', 'Conditions', 'Medicines', 'In an emergency'],
    rows: (x.alerts || []).map((a) => [a.name, a.class, a.allergies || '', a.conditions || '', a.medications || '', a.emergency_note || '']),
  }), 'health-alerts');

  return (
    <FinPage title="Health" subtitle={x.can_manage ? 'Health records, alerts, medicines and the sick bay.' : 'Health alerts for students you teach: allergies, conditions and what to do in an emergency.'}
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined}
      actions={<Button small icon="account-search-outline" label="Find a student" onPress={() => setPick(true)} />}>
      {x.can_manage && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
            <StatTile label={`Health records (of ${x.students || 0})`} value={String(x.profiles || 0)} icon="clipboard-pulse-outline" tone="primary" />
            <StatTile label="In sick bay now" value={String(x.in_sickbay || 0)} icon="bed-outline" tone={x.in_sickbay ? 'warning' : 'success'} />
            <StatTile label="Sick bay visits (30 days)" value={String(x.visits_30 || 0)} icon="medical-bag" tone="info" />
            <StatTile label="Medicine given today" value={String((x.meds_today || []).length)} icon="pill" tone="info" />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
            <HubTile icon="medical-bag" label="Sick bay" hint="Record a visit, admit, discharge, send home; parents are told" onPress={() => navigation.navigate('SchSickbay')} />
          </View>
        </>
      )}
      {(x.to_review || []).length > 0 && (
        <>
          <SectionTitle>Updated by parents: please review</SectionTitle>
          <DataTable rows={x.to_review} keyField="adm_no" onRowPress={(r) => open(r.adm_no)} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` }, { key: 'at', label: 'Updated', render: (r) => fmtWhen(r.at) },
          ]} />
        </>
      )}

      <SectionTitle right={<Button small tone="ghost" icon="printer" label="Print for a trip" onPress={printAlerts} />}>Health alerts</SectionTitle>
      {classes.length > 1 || cls ? (
        <LabeledChips label="Class" value={cls || ''} onChange={(v) => setCls(v || null)}
          options={[{ value: '', label: 'All' }, ...[...new Set([...(cls ? [cls] : []), ...classes])].sort().map((k) => ({ value: k, label: k }))]} />
      ) : null}
      {(x.alerts || []).length === 0 && <Muted>No allergies or conditions recorded{cls ? ` in ${cls}` : ''}.</Muted>}
      {(x.alerts || []).map((a) => (
        <Card key={a.adm_no} onPress={() => open(a.adm_no)} style={{ marginBottom: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{a.name} <Text style={{ color: c.muted }}>({a.class})</Text></Text>
            {!!a.allergies && <Badge label="Allergy" tone="danger" />}
            {!!a.conditions && <Badge label="Condition" tone="warning" />}
          </View>
          <Muted style={{ marginTop: 2 }}>{alertText(a)}</Muted>
        </Card>
      ))}

      {x.can_manage && (x.frequent || []).length > 0 && (
        <>
          <SectionTitle>Frequent sick-bay visitors (30 days)</SectionTitle>
          <Muted>Three or more visits can point to a health problem, or to something else worth a conversation.</Muted>
          <DataTable rows={x.frequent} keyField="adm_no" onRowPress={(r) => open(r.adm_no)} columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` }, { key: 'visits', label: 'Visits' },
          ]} />
        </>
      )}
      {x.can_manage && (x.complaints || []).length > 0 && (
        <>
          <SectionTitle>Most common complaints (30 days)</SectionTitle>
          <DataTable rows={x.complaints} keyField="complaint" columns={[{ key: 'complaint', label: 'Complaint', flex: 3 }, { key: 'n', label: 'Visits' }]} />
        </>
      )}
      {x.can_manage && (x.meds_today || []).length > 0 && (
        <>
          <SectionTitle>Medicine given today</SectionTitle>
          <DataTable rows={x.meds_today} keyField="at" columns={[
            { key: 'name', label: 'Student', flex: 2, render: (r) => `${r.name} (${r.class})` },
            { key: 'medicine', label: 'Medicine', flex: 2, render: (r) => `${r.medicine}${r.dose ? ` · ${r.dose}` : ''}` },
            { key: 'at', label: 'Time', render: (r) => new Date(r.at).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) },
            { key: 'by', label: 'By' },
          ]} />
        </>
      )}
      <StudentPicker visible={pick} onClose={() => setPick(false)} onPick={(s) => { setPick(false); open(s.adm_no); }} />
    </FinPage>
  );
}

function ProfileForm({ initial, onSave, parent }) {
  const c = useColors();
  const [f, setF] = useState(() => Object.fromEntries([...FIELDS.map(([k]) => [k, initial?.[k] || '']), ['blood_group', initial?.blood_group || ''],
    ['immunisations', initial?.immunisations || []]]));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true); setErr('');
    try { await onSave(parent ? { ...f, immunisations: undefined } : f); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <View>
      <LabeledChips label="Blood group" value={f.blood_group} onChange={set('blood_group')} options={[{ value: '', label: 'Not known' }, ...BLOOD.map((b) => ({ value: b, label: b }))]} />
      {FIELDS.map(([k, label, ph]) => (
        <Field key={k} label={label} value={f[k]} onChangeText={set(k)} placeholder={ph} multiline={['allergies', 'conditions', 'medications', 'emergency_note'].includes(k)}
          keyboardType={k === 'doctor_phone' ? 'phone-pad' : 'default'} />
      ))}
      {!parent && (
        <>
          <Text style={[type.bodyStrong, { color: c.text, marginTop: space.sm }]}>Immunisations</Text>
          {f.immunisations.map((im, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-end' }}>
              <Field label="Vaccine" value={im.name} onChangeText={(v) => set('immunisations')(f.immunisations.map((x, j) => (j === i ? { ...x, name: v } : x)))} style={{ flex: 2 }} />
              <Field label="Date" value={im.date || ''} onChangeText={(v) => set('immunisations')(f.immunisations.map((x, j) => (j === i ? { ...x, date: v } : x)))} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
              <Button small tone="ghost" icon="close" label="" onPress={() => set('immunisations')(f.immunisations.filter((_, j) => j !== i))} />
            </View>
          ))}
          <LabeledChips label="Add" value="" onChange={(v) => v && set('immunisations')([...f.immunisations, { name: v, date: '' }])}
            options={['HPV', 'Measles-Rubella', 'Tetanus (TD)', 'COVID-19', 'Typhoid', 'Hepatitis B', 'Other'].map((v) => ({ value: v, label: v }))} />
        </>
      )}
      <ErrorBanner message={err} />
      <Button label="Save" icon="content-save-outline" loading={busy} onPress={save} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
    </View>
  );
}

export function HealthProfile({ adm }) {
  const d = useLoad(() => rpc('health_profile', { p_adm: adm }), [adm]);
  const [edit, setEdit] = useState(false);
  const [med, setMed] = useState(false);
  const [msg, setMsg] = useState('');
  const x = d.data || {};
  const s = x.student || {};
  const p = x.profile || {};
  const review = async () => { await rpc('review_health', { p_adm: adm }); setMsg('Marked as reviewed.'); d.refresh(); };
  return (
    <FinPage title={s.name || 'Student'} subtitle={s.adm_no ? `${s.adm_no} · ${s.class}` : ''} refreshing={d.refreshing} onRefresh={d.refresh}
      error={d.error} loading={d.data === undefined} maxWidth={820}
      actions={x.can_edit ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <Button small icon="pill" label="Give medicine" onPress={() => setMed(true)} />
          <Button small tone="secondary" icon="pencil-outline" label="Edit" onPress={() => setEdit(true)} />
        </View>
      ) : null}>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {p.needs_review && x.can_edit && (
        <InfoBanner tone="warning" message={`The parent updated this on ${fmtWhen(p.parent_updated_at)}. Check it and confirm.`} style={{ marginTop: space.sm }}>
          <Button small label="Reviewed" onPress={review} style={{ marginTop: 6, alignSelf: 'flex-start' }} />
        </InfoBanner>
      )}
      <Card style={{ marginTop: space.md }}>
        {!x.profile && <Muted>No health record yet.{x.can_edit ? ' Tap Edit to add one, or ask the parent to fill it in from the app.' : ''}</Muted>}
        {x.profile && (
          <>
            {!!p.blood_group && <KV label="Blood group" value={p.blood_group} />}
            {FIELDS.filter(([k]) => p[k]).map(([k, label]) => <KV key={k} label={label} value={p[k]} strong={['allergies', 'conditions', 'emergency_note'].includes(k)} />)}
            {(p.immunisations || []).length > 0 && <KV label="Immunisations" value={p.immunisations.map((i) => `${i.name}${i.date ? ` (${i.date})` : ''}`).join(', ')} />}
            {!!p.updated_by_name && <Muted style={{ marginTop: 4, fontSize: 12 }}>Last updated by {p.updated_by_name} {fmtWhen(p.updated_at)}</Muted>}
          </>
        )}
        {!!x.parent_phone && <Button small tone="ghost" icon="phone" label={`Call parent +${x.parent_phone}`} onPress={() => Linking.openURL(`tel:+${x.parent_phone}`)} style={{ alignSelf: 'flex-start', marginTop: 6 }} />}
      </Card>
      {x.medicines && (
        <>
          <SectionTitle>Medicine given</SectionTitle>
          <DataTable rows={x.medicines} keyField="id" empty="None recorded." columns={[
            { key: 'given_at', label: 'When', render: (m) => fmtWhen(m.given_at) }, { key: 'medicine', label: 'Medicine', flex: 2, render: (m) => `${m.medicine}${m.dose ? ` · ${m.dose}` : ''}` },
            { key: 'given_by_name', label: 'By' }, { key: 'note', label: 'Note', flex: 2 },
          ]} />
        </>
      )}
      {x.visits && (
        <>
          <SectionTitle>Sick bay visits</SectionTitle>
          <DataTable rows={x.visits} keyField="id" empty="No visits." columns={[
            { key: 'at', label: 'When', render: (v) => fmtWhen(v.at) },
            { key: 'complaint', label: 'Complaint', flex: 2, render: (v) => `${v.complaint}${v.temperature ? ` · ${v.temperature}°C` : ''}` },
            { key: 'diagnosis', label: 'Diagnosis / treatment', flex: 2, render: (v) => [v.diagnosis, v.treatment].filter(Boolean).join(' · ') },
            { key: 'action', label: 'Outcome', render: (v) => ACTION_LABEL[v.action] || v.action },
          ]} />
        </>
      )}
      <Sheet visible={edit} onClose={() => setEdit(false)} title={`Health record: ${s.name || ''}`} maxWidth={640}>
        {edit && <ProfileForm initial={p} onSave={async (f) => { await rpc('save_health_profile', { p_adm: adm, p: f }); setEdit(false); setMsg('Saved.'); d.refresh(); }} />}
      </Sheet>
      {med && <MedSheet adm={adm} name={s.name} warn={p.allergies} onClose={() => setMed(false)} onDone={() => { setMed(false); setMsg('Medicine recorded.'); d.refresh(); }} />}
    </FinPage>
  );
}

function MedSheet({ adm, name, warn, onClose, onDone }) {
  const [f, setF] = useState({ medicine: '', dose: '', note: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try { await rpc('give_medication', { p_adm: adm, p_medicine: f.medicine, p_dose: f.dose || null, p_note: f.note || null }); onDone(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible onClose={onClose} title={`Give medicine: ${name || ''}`} footer={<Button label="Record" icon="check" loading={busy} onPress={go} />}>
      {!!warn && <InfoBanner tone="danger" message={`Allergies: ${warn}`} />}
      <LabeledChips label="Medicine" value={f.medicine} onChange={(v) => setF({ ...f, medicine: v })}
        options={['Paracetamol', 'Ibuprofen', 'ORS', 'Antacid', 'Antihistamine', 'Inhaler', 'Prescribed medicine'].map((v) => ({ value: v, label: v }))} />
      <Field label="Or type it" value={f.medicine} onChangeText={(v) => setF({ ...f, medicine: v })} />
      <Field label="Dose" value={f.dose} onChangeText={(v) => setF({ ...f, dose: v })} placeholder="500 mg" />
      <Field label="Note" value={f.note} onChangeText={(v) => setF({ ...f, note: v })} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

/** Parent / student: the child's health record (editable) and sick-bay visits the school shared. */
export function ParentHealth() {
  const d = useLoad(() => rpc('health_profile', {}), []);
  const [edit, setEdit] = useState(false);
  const [msg, setMsg] = useState('');
  const x = d.data || {};
  const p = x.profile || {};
  return (
    <FinPage title="Health" subtitle="Keep the school informed about allergies, conditions and medicines." refreshing={d.refreshing} onRefresh={d.refresh}
      error={d.error} loading={d.data === undefined} maxWidth={760}
      actions={<Button small icon="pencil-outline" label={x.profile ? 'Update' : 'Fill in'} onPress={() => setEdit(true)} />}>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {!x.profile && d.data && <InfoBanner tone="warning" message="The school has no health record for your child. Please fill it in so staff know what to do in an emergency." style={{ marginTop: space.md }} />}
      {x.profile && (
        <Card style={{ marginTop: space.md }}>
          {!!p.blood_group && <KV label="Blood group" value={p.blood_group} />}
          {FIELDS.filter(([k]) => p[k]).map(([k, label]) => <KV key={k} label={label} value={p[k]} />)}
          {(p.immunisations || []).length > 0 && <KV label="Immunisations" value={p.immunisations.map((i) => `${i.name}${i.date ? ` (${i.date})` : ''}`).join(', ')} />}
          {p.needs_review && <Muted style={{ marginTop: 4 }}>Sent to the school nurse.</Muted>}
        </Card>
      )}
      {(x.visits || []).length > 0 && (
        <>
          <SectionTitle>Sick bay visits</SectionTitle>
          <DataTable rows={x.visits} keyField="id" columns={[
            { key: 'at', label: 'When', render: (v) => fmtWhen(v.at) }, { key: 'complaint', label: 'Reason', flex: 2 },
            { key: 'action', label: 'Outcome', render: (v) => ACTION_LABEL[v.action] || v.action },
          ]} />
        </>
      )}
      <Sheet visible={edit} onClose={() => setEdit(false)} title="Health record" subtitle="The school nurse will see your changes." maxWidth={640}>
        {edit && <ProfileForm parent initial={p} onSave={async (f) => { await rpc('parent_update_health', { p: f }); setEdit(false); setMsg('Thank you. The school has your update.'); d.refresh(); }} />}
      </Sheet>
    </FinPage>
  );
}
