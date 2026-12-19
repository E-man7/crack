// Parent–teacher chat: one private thread per child and teacher. Nobody sees anyone's
// phone number. Notifications wait during quiet hours, and the office can open a
// conversation when it gives a reason (which is recorded).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, ReasonPrompt, Sheet } from '../finance/ui';
import { fmtDate, useLoad } from '../finance/lib';
import { Segments } from './ui';
import { fmtWhen, rpc } from './lib';

const POLL_MS = 8000;

// Run fn every `ms` while the app is in front.
function usePolling(fn, ms) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const t = setInterval(() => { if (!AppState.currentState || AppState.currentState === 'active') ref.current(); }, ms);
    return () => clearInterval(t);
  }, [ms]);
}

const quietText = (v) => `Quiet hours: your message is delivered now, but their phone will only ring from ${fmtWhen(v)}.`;

function ThreadRow({ t, side, onPress }) {
  const c = useColors();
  return (
    <Card style={{ marginTop: space.sm }} onPress={onPress} accessibilityLabel={`Chat about ${t.student}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="message-text-outline" size={24} color={t.unread ? c.primary : c.muted} />
        <View style={{ flex: 1 }}>
          <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{side === 'parent' ? t.teacher || 'Teacher' : `Parent of ${t.student || t.adm_no}`}</Text>
          <Muted style={{ fontSize: 12 }} numberOfLines={1}>{side === 'parent' ? `${t.student || t.adm_no}${t.subjects ? ` · ${t.subjects}` : ''}` : `${t.class || '—'} · ${t.adm_no}`}</Muted>
          <Text style={[type.body, { color: t.unread ? c.text : c.muted }]} numberOfLines={1}>{t.last_body ? `${t.last_side !== side ? '' : side === 'parent' ? 'Sent: ' : 'You: '}${t.last_body}` : 'No messages yet'}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          {!!t.last_at && <Muted style={{ fontSize: 11 }}>{fmtWhen(t.last_at)}</Muted>}
          {t.unread > 0 && <Badge tone="danger" label={String(t.unread)} />}
          {t.closed && <Badge label="Closed" />}
        </View>
      </View>
    </Card>
  );
}

function Bubble({ m, mine, onLongPress }) {
  const c = useColors();
  return (
    <Pressable onLongPress={onLongPress} disabled={!onLongPress} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '84%', marginTop: 8 }}>
      <View style={{ backgroundColor: mine ? c.primary : c.card, borderWidth: mine ? 0 : 1, borderColor: c.border, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 8 }}>
        {m.removed && m.body == null
          ? <Text style={[type.body, { color: mine ? '#fff' : c.muted, fontStyle: 'italic' }]}>Removed by the school office</Text>
          : <Text selectable style={[type.body, { color: mine ? '#fff' : c.text }]}>{m.body}</Text>}
      </View>
      <Muted style={{ fontSize: 11, marginTop: 2, textAlign: mine ? 'right' : 'left' }}>{mine ? '' : `${m.name || ''} · `}{fmtWhen(m.at)}</Muted>
    </Pressable>
  );
}

// One conversation, full height with the box to write in at the bottom.
function Conversation({ id, onBack }) {
  const c = useColors();
  const [t, setT] = useState(null);
  const [older, setOlder] = useState([]);
  const [more, setMore] = useState(true);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [report, setReport] = useState(false);
  const [note, setNote] = useState('');
  const scroll = useRef(null);
  const lastId = useRef(null);
  const sending = useRef(false);

  const take = useCallback((r) => {
    setT((prev) => {
      // Keep messages that have scrolled out of the newest page.
      if (prev?.messages?.length && r.messages?.length && prev.messages[0].id < r.messages[0].id) {
        const gone = prev.messages.filter((m) => m.id < r.messages[0].id);
        setOlder((o) => [...o, ...gone.filter((g) => !o.some((x) => x.id === g.id))]);
      }
      return r;
    });
    const newest = r.messages?.[r.messages.length - 1]?.id;
    if (newest && newest !== lastId.current) { lastId.current = newest; setTimeout(() => scroll.current?.scrollToEnd?.({ animated: true }), 60); }
  }, []);
  const load = useCallback(async () => {
    if (sending.current) return;
    try { take(await rpc('chat_thread', { p_id: id })); setErr(''); } catch (e) { setErr(e.message); }
  }, [id, take]);
  useEffect(() => { load(); }, [load]);
  usePolling(load, POLL_MS);

  const messages = [...older, ...(t?.messages || [])];
  const loadOlder = async () => {
    setBusy('older');
    try {
      const r = await rpc('chat_thread', { p_id: id, p_before: messages[0]?.id });
      setOlder((o) => [...(r.messages || []), ...o]);
      if ((r.messages || []).length < 50) setMore(false);
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const send = async () => {
    const body = text.trim();
    if (!body || sending.current) return;
    sending.current = true; setBusy('send'); setErr('');
    try { take(await rpc('chat_send', { p_id: id, p_body: body })); setText(''); } catch (e) { setErr(e.message); }
    sending.current = false; setBusy('');
  };
  const parent = t?.side === 'parent';
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: space.md, borderBottomWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="All conversations" hitSlop={10}><Icon name="chevron-left" size={26} color={c.primary} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[type.bodyStrong, { color: c.text }]} numberOfLines={1}>{!t ? 'Loading…' : parent ? t.teacher || 'Teacher' : `Parent of ${t.student || t.adm_no}`}</Text>
          {!!t && <Muted style={{ fontSize: 12 }} numberOfLines={1}>{parent ? `About ${t.student}${t.subjects ? ` · ${t.subjects}` : ''}` : `${t.class || '—'} · ${t.adm_no}`}</Muted>}
        </View>
        <Button small tone="ghost" icon="flag-outline" label="Report" onPress={() => setReport(true)} />
      </View>
      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: space.md, width: '100%', maxWidth: 820, alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
        <Muted style={{ fontSize: 12, textAlign: 'center' }}>Between this teacher and the child’s parents: every parent with an account for the child sees it. The school office can open it if there is a concern.</Muted>
        {more && (t?.messages || []).length >= 50 && <Button small tone="ghost" label="Earlier messages" loading={busy === 'older'} onPress={loadOlder} />}
        {messages.map((m) => <Bubble key={m.id} m={m} mine={m.mine ?? m.side === t?.side} />)}
        {!!t && !messages.length && <Muted style={{ marginTop: space.lg, textAlign: 'center' }}>Say hello. For an emergency, call the school.</Muted>}
        {!!t?.other_read_at && messages.length > 0 && messages[messages.length - 1].side === t.side
          && new Date(t.other_read_at) >= new Date(messages[messages.length - 1].at) && <Muted style={{ fontSize: 11, textAlign: 'right' }}>Seen</Muted>}
      </ScrollView>
      <View style={{ padding: space.md, borderTopWidth: 1, borderColor: c.border, backgroundColor: c.card }}>
        <ErrorBanner message={err} onRetry={load} />
        {!!note && <InfoBanner message={note} />}
        {!!t?.away_until && <InfoBanner tone="warning" message={`This teacher is away until ${fmtDate(t.away_until)}. For anything urgent, call the school.`} />}
        {!!t?.quiet_until && t.can_send && <Muted style={{ fontSize: 12, marginBottom: 6 }}>{quietText(t.quiet_until)}</Muted>}
        {t && !t.can_send ? <InfoBanner message={t.why_not || 'You can read this conversation but not write in it.'} /> : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <TextInput value={text} onChangeText={setText} multiline maxLength={2000} placeholder="Write a message" placeholderTextColor={c.muted} accessibilityLabel="Message"
              style={[type.body, { flex: 1, color: c.text, backgroundColor: c.input, borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 10, maxHeight: 130 }]} />
            <Button icon="send" label="Send" loading={busy === 'send'} disabled={!text.trim() || !t} onPress={send} />
          </View>
        )}
      </View>
      <ReasonPrompt visible={report} title="Report to the office" message="The Principal, Deputy or School Admin will be told and can read this conversation. Anyone who is part of it can’t handle the report." confirmLabel="Report" danger minLength={3}
        placeholder="What is wrong?" onClose={() => setReport(false)} onSubmit={async (r) => { await rpc('chat_report', { p_id: id, p_reason: r }); setNote('Reported. The office will look at it.'); }} />
    </KeyboardAvoidingView>
  );
}

// ── Family ────────────────────────────────────────────────────────────────────────────
export function ParentChat({ route }) {
  const c = useColors();
  const [open, setOpen] = useState(route?.params?.threadId || null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  useEffect(() => { if (route?.params?.threadId) setOpen(route.params.threadId); }, [route?.params?.threadId]);
  const h = useLoad(() => rpc('chat_home'), []);
  usePolling(() => { if (!open) h.reload(); }, 20000);
  if (open) return <Conversation key={open} id={open} onBack={() => { setOpen(null); h.reload(); }} />;
  const d = h.data || {};
  const start = async (adm, tsc) => {
    setBusy(adm + tsc); setErr('');
    try { setOpen(await rpc('chat_open', { p_adm: adm, p_tsc: tsc })); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <FinPage title="Chat with teachers" subtitle="Write to the teachers who teach your child. Your phone number is not shown." loading={h.loading} error={h.error} refreshing={h.refreshing} onRefresh={h.refresh}>
      <ErrorBanner message={err} />
      {h.data && d.side !== 'parent' && <InfoBanner message="Chat is for parents. Ask your parent to sign in with their own account." />}
      {(d.threads || []).filter((t) => t.last_at).map((t) => <ThreadRow key={t.id} t={t} side="parent" onPress={() => setOpen(t.id)} />)}
      {(d.children || []).map((k) => {
        const free = (k.teachers || []).filter((x) => !(d.threads || []).some((t) => t.last_at && t.adm_no === k.adm_no && t.teacher_tsc === x.tsc));
        return (
          <View key={k.adm_no}>
            <SectionTitle>{k.name}’s teachers{k.class ? ` · ${k.class}` : ''}</SectionTitle>
            {!k.enabled ? <Muted>The school has turned chat off. Please call the office.</Muted>
              : !k.can_start ? <Muted>At this school the teacher starts the conversation.</Muted>
              : !k.teachers.length ? <Muted>No teachers on the timetable for this class yet.</Muted>
              : !free.length ? <Muted>You already have a conversation with every teacher.</Muted>
              : free.map((x) => (
                <Card key={x.tsc} style={{ marginTop: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[type.bodyStrong, { color: c.text }]}>{x.name}</Text>
                      <Muted style={{ fontSize: 12 }}>{[x.is_class_teacher ? 'Class teacher' : null, x.subjects].filter(Boolean).join(' · ')}</Muted>
                    </View>
                    <Button small tone="secondary" icon="message-plus-outline" label="Message" loading={busy === k.adm_no + x.tsc} onPress={() => start(k.adm_no, x.tsc)} />
                  </View>
                </Card>
              ))}
          </View>
        );
      })}
    </FinPage>
  );
}

// ── Staff: a teacher's conversations, and the office review ──────────────────────────────────
export default function StaffChat({ threadId, tab: initialTab }) {
  const [open, setOpen] = useState(threadId || null);
  const [tab, setTab] = useState(initialTab || 'mine');
  const [find, setFind] = useState(false);
  useEffect(() => { if (threadId) setOpen(threadId); }, [threadId]);
  const h = useLoad(() => rpc('chat_home'), []);
  usePolling(() => { if (!open) h.reload(); }, 20000);
  if (open) return <Conversation key={open} id={open} onBack={() => { setOpen(null); h.reload(); }} />;
  const d = h.data || {};
  const teacher = d.side === 'teacher';
  const tabs = [...(teacher ? [{ value: 'mine', label: 'My chats', icon: 'message-text-outline' }] : []),
    ...(d.can_review ? [{ value: 'office', label: 'Office review', icon: 'shield-search' }, { value: 'settings', label: 'Settings', icon: 'cog-outline' }] : [])];
  const now = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;
  return (
    <FinPage title="Chat with parents" subtitle="A private thread per child. Parents never see your phone number." loading={h.loading} error={h.error} refreshing={h.refreshing} onRefresh={h.refresh}
      actions={teacher && d.enabled && now === 'mine' ? <Button small icon="message-plus-outline" label="New message" onPress={() => setFind(true)} /> : null}>
      {h.data && !tabs.length && <InfoBanner message="Chat is between teachers and parents. The Director, Principal, Deputy and School Admin can review it." />}
      {tabs.length > 1 && <Segments value={now} onChange={setTab} options={tabs} />}
      {d.enabled === false && <InfoBanner tone="warning" message="Chat is turned off for this school. Old conversations can still be read." />}
      {now === 'mine' && (<>
        {!!d.quiet_until && <InfoBanner message={`Quiet hours. You are not expected to reply now; phones ring again from ${fmtWhen(d.quiet_until)}.`} />}
        {(d.threads || []).map((t) => <ThreadRow key={t.id} t={t} side="teacher" onPress={() => setOpen(t.id)} />)}
        {!h.loading && !(d.threads || []).length && <EmptyState icon="message-outline" title="No conversations yet" message="Tap New message to write to the parent of a learner you teach." />}
      </>)}
      {now === 'office' && <OfficeReview />}
      {now === 'settings' && <ChatSettings settings={d.settings} onSaved={h.reload} />}
      {find && <FindLearner onClose={() => setFind(false)} onOpen={(id) => { setFind(false); setOpen(id); }} />}
    </FinPage>
  );
}

function FindLearner({ onClose, onOpen }) {
  const c = useColors();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => { rpc('chat_students', { p_q: q }).then((r) => on && setRows(r || [])).catch((e) => on && setErr(e.message)); }, 300);
    return () => { on = false; clearTimeout(t); };
  }, [q]);
  const pick = async (s) => { setErr(''); try { onOpen(await rpc('chat_open', { p_adm: s.adm_no })); } catch (e) { setErr(e.message); } };
  return (
    <Sheet visible title="Write to a parent" subtitle="Learners you teach" onClose={onClose}>
      <Field placeholder="Name, admission number or class" value={q} onChangeText={setQ} autoCorrect={false} />
      <ErrorBanner message={err} />
      {rows === null ? <Muted>Loading…</Muted> : !rows.length ? <Muted>No learners found. You can write to parents of the classes on your timetable.</Muted> : rows.map((s) => (
        <Pressable key={s.adm_no} onPress={() => pick(s)} accessibilityRole="button" style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: c.border }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text>
          <Muted>{s.class} · {s.adm_no}{s.has_parent ? '' : ' · parent has not joined the app yet'}</Muted>
        </Pressable>
      ))}
    </Sheet>
  );
}

function OfficeReview() {
  const c = useColors();
  const [q, setQ] = useState('');
  const l = useLoad(() => rpc('chat_office_list', { p_q: q }), [q]);
  const [ask, setAsk] = useState(null);
  const [view, setView] = useState(null);
  const d = l.data || {};
  return (
    <View style={{ marginTop: space.md }}>
      <InfoBanner message="Opening a conversation needs a reason. The reason and your name are kept below. Conversations you are part of are not listed: someone else has to review them." />
      <Field placeholder="Search learner or teacher" value={q} onChangeText={setQ} autoCorrect={false} style={{ marginTop: space.sm }} />
      <ErrorBanner message={l.error} onRetry={l.reload} />
      {(d.threads || []).map((t) => (
        <Card key={t.id} style={{ marginTop: space.sm, borderColor: t.reported_at ? c.danger : c.border }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{t.student || t.adm_no} · {t.teacher || 'Teacher'}</Text>
              <Muted style={{ fontSize: 12 }}>{t.class || '—'} · {t.messages} message{t.messages === 1 ? '' : 's'}{t.last_at ? ` · ${fmtWhen(t.last_at)}` : ''}</Muted>
              {!!t.reported_at && <Text style={[type.body, { color: c.danger }]}>Reported by the {t.reported_by}: {t.report_reason}</Text>}
            </View>
            {t.closed && <Badge label="Closed" />}
            <Button small tone="secondary" icon="eye-outline" label="Open" onPress={() => setAsk(t)} />
          </View>
        </Card>
      ))}
      {l.data && !(d.threads || []).length && <Muted style={{ marginTop: space.md }}>No conversations.</Muted>}
      {(d.reviews || []).length > 0 && <SectionTitle>Who opened what</SectionTitle>}
      {(d.reviews || []).map((r, i) => <Muted key={`${r.at}${i}`} style={{ marginTop: 4 }}>{fmtWhen(r.at)} · {r.by} opened {r.student || 'a conversation'}: {r.reason}</Muted>)}
      <ReasonPrompt visible={!!ask} title="Why are you opening this?" confirmLabel="Open" minLength={3} placeholder="e.g. Parent reported a message"
        onClose={() => setAsk(null)} onSubmit={async (reason) => { const t = ask; setView({ ...(await rpc('chat_review', { p_id: t.id, p_reason: reason })), reason }); l.reload(); }} />
      {view && <ReviewSheet view={view} onClose={() => { setView(null); l.reload(); }} />}
    </View>
  );
}

function ReviewSheet({ view, onClose }) {
  const [t, setT] = useState(view);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [settle, setSettle] = useState(false);
  const act = async (action, message, note) => {
    setBusy(action + (message || '')); setErr('');
    try {
      await rpc('chat_office_action', { p_id: t.id, p_action: action, p_message: message || null, p_note: note || null });
      setT((x) => ({ ...x, closed: action === 'close' ? true : action === 'reopen' ? false : x.closed, reported_at: action === 'resolve' ? null : x.reported_at,
        messages: x.messages.map((m) => (m.id === message ? { ...m, removed: true } : m)) }));
    } catch (e) { setErr(e.message); setBusy(''); if (note) throw e; }
    setBusy('');
  };
  return (
    <Sheet visible title={`${t.student || t.adm_no} · ${t.teacher || 'Teacher'}`} subtitle={`Opened for: ${view.reason}`} onClose={onClose} maxWidth={720}
      footer={<>
        {!!t.reported_at && <Button tone="secondary" icon="check" label="Report dealt with" loading={busy === 'resolve'} onPress={() => setSettle(true)} style={{ marginRight: 8 }} />}
        {t.closed ? <Button icon="lock-open-outline" label="Reopen chat" loading={busy === 'reopen'} onPress={() => act('reopen')} />
          : <Button tone="danger" icon="lock-outline" label="Close chat" loading={busy === 'close'} onPress={() => act('close')} />}
      </>}>
      <ErrorBanner message={err} />
      {!!t.reported_at && <InfoBanner tone="warning" message={`Reported by the ${t.reported_by}: ${t.report_reason}`} />}
      {(t.messages || []).map((m) => (
        <View key={m.id}>
          <Bubble m={m} mine={m.side === 'teacher'} />
          {m.removed ? <Badge tone="danger" label="Removed" /> : <Button small tone="ghost" icon="delete-outline" label="Remove" loading={busy === `remove${m.id}`} onPress={() => act('remove', m.id)} style={{ alignSelf: m.side === 'teacher' ? 'flex-end' : 'flex-start' }} />}
        </View>
      ))}
      {!(t.messages || []).length && <Muted>No messages.</Muted>}
      {(t.reports || []).length > 0 && <SectionTitle>Reports</SectionTitle>}
      {(t.reports || []).map((r) => (
        <Muted key={r.at} style={{ marginTop: 4 }}>{fmtWhen(r.at)} · by the {r.by}: {r.reason}{r.resolved_at ? `. Dealt with by ${r.resolved_by}, ${fmtWhen(r.resolved_at)}: ${r.resolution}` : ''}</Muted>
      ))}
      <ReasonPrompt visible={settle} title="What was done?" message="Kept with the report, with your name." confirmLabel="Report dealt with" minLength={3} placeholder="e.g. Spoke to the teacher and called the parent"
        onClose={() => setSettle(false)} onSubmit={(note) => act('resolve', null, note)} />
    </Sheet>
  );
}

function ChatSettings({ settings, onSaved }) {
  const c = useColors();
  const [f, setF] = useState({ ...settings, quiet_from: String(settings?.quiet_from || '18:30').slice(0, 5), quiet_to: String(settings?.quiet_to || '07:00').slice(0, 5) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const row = (label, key) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Switch value={!!f[key]} onValueChange={(v) => setF((x) => ({ ...x, [key]: v }))} accessibilityLabel={label} />
    </View>
  );
  const save = async () => {
    setErr(''); setMsg('');
    if (![f.quiet_from, f.quiet_to].every((v) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v))) { setErr('Enter times like 18:30.'); return; }
    setBusy(true);
    try { await rpc('chat_save_settings', { p: f }); setMsg('Saved.'); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      {row('Chat is on', 'enabled')}
      {row('Parents can start a conversation', 'parents_start')}
      <SectionTitle>Quiet hours</SectionTitle>
      <Muted>Messages still arrive, but phones don’t ring until quiet hours end.</Muted>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
        <Field label="From" value={f.quiet_from} onChangeText={(v) => setF((x) => ({ ...x, quiet_from: v }))} placeholder="18:30" style={{ width: 110 }} />
        <Field label="To" value={f.quiet_to} onChangeText={(v) => setF((x) => ({ ...x, quiet_to: v }))} placeholder="07:00" style={{ width: 110 }} />
      </View>
      {row('Quiet all weekend', 'quiet_weekends')}
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <Button icon="content-save-outline" label="Save" loading={busy} onPress={save} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
    </Card>
  );
}
