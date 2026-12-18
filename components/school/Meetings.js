// Parent–teacher meetings: the office sets the day and times, families book a slot in the app,
// teachers run their queue on the day ("done" tells the next family they are next).
import React, { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, LabeledChips, Sheet } from '../finance/ui';
import { fmtDate, useLoad } from '../finance/lib';
import { MultiChips } from './ui';
import { rpc } from './lib';

const hm = (iso) => new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Nairobi' });
const STATUS = { free: ['Free', 'neutral'], booked: ['Booked', 'info'], done: ['Done', 'success'], missed: ['Missed', 'danger'], blocked: ['Blocked', 'neutral'] };

function Toggle({ label, value, onChange }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Switch value={!!value} onValueChange={onChange} />
    </View>
  );
}

export default function MeetingsHome({ navigation }) {
  const c = useColors();
  const list = useLoad(() => rpc('pt_list'), []);
  const [edit, setEdit] = useState(null);
  const d = list.data || {};
  return (
    <FinPage title="Parent–teacher meetings" subtitle="Families book a time in the app; on the day teachers call the next family from their phone."
      loading={list.data === undefined} error={list.error} refreshing={list.refreshing} onRefresh={list.refresh}
      actions={d.can_manage ? <Button small icon="plus" label="New meeting" onPress={() => setEdit({})} /> : null}>
      {!list.loading && !(d.meetings || []).length && <EmptyState icon="account-multiple-outline" title="No meetings yet"
        message={d.can_manage ? 'Create one: pick the day, times and classes. Class teachers are the hosts, or choose teachers.' : 'Meetings the office sets up appear here.'} />}
      {(d.meetings || []).map((m) => (
        <Card key={m.id} style={{ marginTop: space.sm }} onPress={() => (m.status === 'draft' ? setEdit({ id: m.id }) : navigation.navigate('SchMeeting', { meetingId: m.id }))}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="calendar-account-outline" size={24} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{m.title}</Text>
              <Muted style={{ fontSize: 12 }}>{fmtDate(m.day)} · {String(m.start_time).slice(0, 5)}–{String(m.end_time).slice(0, 5)}{m.place ? ` · ${m.place}` : ''}
                {m.classes?.length ? ` · ${m.classes.join(', ')}` : ' · all classes'}</Muted>
              <Muted style={{ fontSize: 12 }}>{m.hosts} teacher{m.hosts === 1 ? '' : 's'} · {m.booked}/{m.slots} booked</Muted>
            </View>
            {m.i_host && <Badge label="You host" tone="info" />}
            <Badge label={m.status} tone={m.status === 'open' ? 'success' : 'neutral'} />
          </View>
        </Card>
      ))}
      {edit && <Editor id={edit.id} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); list.reload(); }} />}
    </FinPage>
  );
}

function Editor({ id, onClose, onSaved }) {
  const teachers = useLoad(() => rpc('pt_teachers'), []);
  const detail = useLoad(() => (id ? rpc('pt_detail', { p_id: id }) : Promise.resolve(null)), [id]);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (id && !detail.data) return;
    const m = detail.data?.meeting;
    setF(m ? {
      id: m.id, title: m.title, day: m.day, start_time: String(m.start_time).slice(0, 5), end_time: String(m.end_time).slice(0, 5),
      slot_minutes: String(m.slot_minutes), gap_minutes: String(m.gap_minutes), classes: m.classes || [], hosts_mode: m.hosts_mode,
      hosts: (detail.data.hosts || []).map((h) => h.tsc_number), place: m.place || '', notes: m.notes || '',
      sms_invite: m.sms_invite, sms_reminders: m.sms_reminders, sms_next: m.sms_next,
    } : { title: 'Parent–teacher meeting', day: '', start_time: '09:00', end_time: '13:00', slot_minutes: '10', gap_minutes: '0', classes: [],
      hosts_mode: 'class_teacher', hosts: [], place: '', notes: '', sms_invite: false, sms_reminders: true, sms_next: false });
  }, [id, detail.data]);
  const t = teachers.data || [];
  const classes = [...new Set(t.map((x) => x.class_teacher).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async (open) => {
    setBusy(open ? 'open' : 'save'); setErr('');
    try {
      const mid = await rpc('pt_save', { p: { ...f, slot_minutes: Number(f.slot_minutes) || 10, gap_minutes: Number(f.gap_minutes) || 0,
        hosts: f.hosts_mode === 'chosen' ? f.hosts.map((tsc) => ({ tsc_number: tsc })) : [] } });
      if (open) await rpc('pt_open', { p_id: mid });
      onSaved();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const remove = async () => { setBusy('del'); try { await rpc('pt_delete', { p_id: id }); onSaved(); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <Sheet visible title={id ? 'Edit meeting' : 'New meeting'} subtitle="Saved as a draft until you open booking." onClose={onClose} maxWidth={640}
      footer={<>
        {id && <Button tone="ghost" icon="delete-outline" label="Delete" loading={busy === 'del'} onPress={remove} style={{ marginRight: 'auto' }} />}
        <Button tone="secondary" label="Save draft" loading={busy === 'save'} onPress={() => save(false)} style={{ marginRight: 8 }} />
        <Button icon="send" label="Open booking" loading={busy === 'open'} onPress={() => save(true)} />
      </>}>
      {!f ? <Muted>Loading…</Muted> : (<>
        <Field label="Title" value={f.title} onChangeText={set('title')} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Day" value={f.day} onChangeText={set('day')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
          <Field label="From" value={f.start_time} onChangeText={set('start_time')} placeholder="09:00" style={{ width: 90 }} />
          <Field label="To" value={f.end_time} onChangeText={set('end_time')} placeholder="13:00" style={{ width: 90 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Minutes per family" value={f.slot_minutes} onChangeText={set('slot_minutes')} keyboardType="numeric" style={{ flex: 1 }} />
          <Field label="Gap between (min)" value={f.gap_minutes} onChangeText={set('gap_minutes')} keyboardType="numeric" style={{ flex: 1 }} />
        </View>
        <Field label="Where" value={f.place} onChangeText={set('place')} placeholder="e.g. School hall / each classroom" />
        <MultiChips label="Classes (none = every class)" options={classes} value={f.classes} onChange={set('classes')} />
        <LabeledChips label="Families meet" options={[{ value: 'class_teacher', label: 'Their class teacher' }, { value: 'chosen', label: 'Teachers I choose' }]}
          value={f.hosts_mode} onChange={set('hosts_mode')} />
        {f.hosts_mode === 'chosen' && <MultiChips label="Teachers" options={t.map((x) => ({ value: x.tsc_number, label: x.name }))} value={f.hosts} onChange={set('hosts')} />}
        <Field label="Note to families (optional)" value={f.notes} onChangeText={set('notes')} multiline placeholder="e.g. Report cards will be discussed. Come with your child." />
        <Toggle label="Also invite families by SMS" value={f.sms_invite} onChange={set('sms_invite')} />
        <Toggle label="SMS reminder the day before" value={f.sms_reminders} onChange={set('sms_reminders')} />
        <Toggle label="SMS “you are next” on the day" value={f.sms_next} onChange={set('sms_next')} />
        <ErrorBanner message={err} />
      </>)}
    </Sheet>
  );
}

// ── A meeting: every host's queue (office) or your own queue (teacher) ────────────────────────
export function MeetingDetail({ meetingId }) {
  const c = useColors();
  const d = useLoad(() => rpc('pt_detail', { p_id: meetingId }), [meetingId]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const x = d.data || {};
  const m = x.meeting || {};
  const mark = async (sl, status) => {
    setBusy(sl.id + status); setErr('');
    try { d.setData(await rpc('pt_mark', { p_slot: sl.id, p_status: status })); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const close = async () => { setBusy('close'); try { await rpc('pt_close', { p_id: meetingId }); d.reload(); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <FinPage title={m.title || 'Meeting'} subtitle={m.day ? `${fmtDate(m.day)} · ${String(m.start_time).slice(0, 5)}–${String(m.end_time).slice(0, 5)}${m.place ? ` · ${m.place}` : ''}` : ''}
      loading={d.data === undefined} error={d.error} refreshing={d.refreshing} onRefresh={d.refresh}
      actions={x.can_manage && m.status === 'open' ? <Button small tone="secondary" icon="lock-outline" label="Close booking" loading={busy === 'close'} onPress={close} /> : null}>
      <ErrorBanner message={err} />
      {!(x.hosts || []).length && d.data && <InfoBanner message="You are not hosting this meeting." />}
      {(x.hosts || []).map((h) => {
        const booked = h.slots.filter((s) => s.adm_no);
        const next = h.slots.find((s) => s.status === 'booked');
        return (
          <View key={h.tsc_number}>
            <SectionTitle>{h.name}{h.room ? ` · ${h.room}` : ''}{h.classes?.length ? ` · ${h.classes.join(', ')}` : ''}</SectionTitle>
            <Muted>{booked.length} booked · {h.slots.filter((s) => s.status === 'done').length} seen{next ? ` · next: ${next.student} at ${hm(next.starts_at)}` : ''}</Muted>
            {h.slots.filter((s) => s.adm_no || x.can_manage || h.tsc_number === x.my_tsc).map((s) => (
              <Card key={s.id} style={{ marginTop: 6, borderLeftWidth: 4, borderLeftColor: s.id === next?.id ? c.primary : c.border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={[type.bodyStrong, { color: c.text, width: 52 }]}>{hm(s.starts_at)}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[type.body, { color: s.adm_no ? c.text : c.muted }]}>{s.adm_no ? `${s.student} (${s.class || '—'})` : 'Free'}</Text>
                    {!!s.parent && <Muted style={{ fontSize: 12 }}>{s.parent}</Muted>}
                  </View>
                  <Badge label={STATUS[s.status][0]} tone={STATUS[s.status][1]} />
                </View>
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  {s.status === 'booked' && <Button small icon="check" label="Done" loading={busy === `${s.id}done`} onPress={() => mark(s, 'done')} />}
                  {s.status === 'booked' && <Button small tone="secondary" icon="account-off-outline" label="Didn't come" loading={busy === `${s.id}missed`} onPress={() => mark(s, 'missed')} />}
                  {s.status === 'free' && <Button small tone="ghost" icon="cancel" label="Block" onPress={() => mark(s, 'blocked')} />}
                  {s.status === 'blocked' && <Button small tone="ghost" icon="lock-open-outline" label="Unblock" onPress={() => mark(s, 'free')} />}
                  {['done', 'missed'].includes(s.status) && <Button small tone="ghost" icon="undo" label="Undo" onPress={() => mark(s, 'booked')} />}
                </View>
              </Card>
            ))}
          </View>
        );
      })}
      <Muted style={{ marginTop: space.md }}>Tapping Done tells the next family in the app{m.sms_next ? ' and by SMS' : ''} that it is their turn.</Muted>
    </FinPage>
  );
}

// ── Family: book a time ────────────────────────────────────────────────────────────────────────
export function ParentMeetings() {
  const c = useColors();
  const d = useLoad(() => rpc('pt_parent'), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const act = async (fn, key) => { setBusy(key); setErr(''); try { d.setData(await fn()); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <FinPage title="Meetings" subtitle="Book a time to meet your child’s teacher." loading={d.data === undefined} error={d.error} refreshing={d.refreshing} onRefresh={d.refresh}>
      <ErrorBanner message={err} />
      {!d.loading && !(d.data || []).length && <EmptyState icon="calendar-account-outline" title="No meetings open" message="When the school opens booking for a parent–teacher meeting, choose your time here." />}
      {(d.data || []).map((m) => (
        <Card key={m.id} style={{ marginTop: space.sm }}>
          <Text style={[type.heading, { color: c.text }]}>{m.title}</Text>
          <Muted>{fmtDate(m.day)} · {String(m.start_time).slice(0, 5)}–{String(m.end_time).slice(0, 5)}{m.place ? ` · ${m.place}` : ''}</Muted>
          {!!m.notes && <Muted style={{ marginTop: 4 }}>{m.notes}</Muted>}
          {(m.hosts || []).map((h) => (
            <View key={h.tsc_number} style={{ marginTop: space.md }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{h.name}{h.room ? ` · ${h.room}` : ''}</Text>
              {h.mine ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 }}>
                  <Icon name="calendar-check" size={20} color={c.success || c.primary} />
                  <Text style={[type.body, { color: c.text, flex: 1 }]}>Your time: <Text style={type.bodyStrong}>{hm(h.mine.starts_at)}</Text>
                    {h.mine.status !== 'booked' ? ` (${STATUS[h.mine.status]?.[0]})` : ''}</Text>
                  {h.mine.status === 'booked' && <Button small tone="ghost" label="Cancel" loading={busy === h.mine.id} onPress={() => act(() => rpc('pt_cancel', { p_slot: h.mine.id }), h.mine.id)} />}
                </View>
              ) : null}
              {(!h.mine || h.mine.status === 'booked') && (
                <>
                  <Muted style={{ marginTop: 6 }}>{h.mine ? 'Change to:' : h.free.length ? 'Choose a time:' : 'No free times left.'}</Muted>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                    {h.free.map((s) => (
                      <Pressable key={s.id} disabled={!!busy} onPress={() => act(() => rpc('pt_book', { p_slot: s.id }), s.id)}
                        style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: c.primary, opacity: busy === s.id ? 0.5 : 1 }}>
                        <Text style={[type.label, { color: c.primary }]}>{hm(s.starts_at)}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
            </View>
          ))}
          {!(m.hosts || []).length && <Muted style={{ marginTop: 6 }}>Your child’s class teacher is not on the list for this meeting. Please call the school.</Muted>}
        </Card>
      ))}
      <Muted style={{ marginTop: space.md }}>On the day you get a message when it is your turn.</Muted>
    </FinPage>
  );
}

