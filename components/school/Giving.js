// Fundraising and alumni.
//  Office: GivingHome: campaigns (target, story, share link, M-PESA / paybill gifts, office-recorded gifts),
//          the alumni register (public sign-up link, search, verify, SMS), settings.
//  Public (no sign-in): PublicGive (<web>/give/<campaign code>) and PublicAlumni (<web>/alumni/<school code>).
import React, { useEffect, useRef, useState } from 'react';
import { Image, Platform, Share, Switch, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import * as Clipboard from 'expo-clipboard';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, Sheet } from '../finance/ui';
import { exportTable, fmtDate, formatKes, invokeFn, useLoad } from '../finance/lib';
import { Segments } from './ui';
import { flushSms, fmtWhen, rpc, smsParts } from './lib';
import { linkBase } from './Forms';

const CAMPAIGN_STATUS = { draft: ['Draft', 'neutral'], live: ['Taking gifts', 'success'], closed: ['Closed', 'warning'] };
const exportObjs = (name, rows, cols) => exportTable(name, cols.map((k) => k.label), rows.map((r) => cols.map((k) => r[k.key])));
const pct = (raised, target) => (Number(target) > 0 ? Math.min(100, Math.round((Number(raised) * 100) / Number(target))) : null);

function Toggle({ label, value, onChange, disabled }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Switch value={!!value} onValueChange={onChange} disabled={disabled} />
    </View>
  );
}

function Progress({ raised, target }) {
  const c = useColors();
  const p = pct(raised, target);
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(raised)}{Number(target) > 0 ? <Text style={[type.body, { color: c.muted }]}> of {formatKes(target)}</Text> : null}</Text>
      {p !== null && (
        <View style={{ height: 8, borderRadius: 4, backgroundColor: c.border, marginTop: 4, overflow: 'hidden' }}>
          <View style={{ width: `${p}%`, height: 8, backgroundColor: c.success || c.primary }} />
        </View>
      )}
    </View>
  );
}

async function shareLink(url, title) {
  if (!url) return;
  if (Platform.OS === 'web') { await Clipboard.setStringAsync(url); return 'Link copied.'; }
  await Share.share({ message: `${title}\n${url}` });
  return '';
}

export default function GivingHome({ tab: initialTab }) {
  const [tab, setTab] = useState(initialTab || 'campaigns');
  const o = useLoad(() => rpc('giving_overview'), []);
  const d = o.data || {};
  return (
    <FinPage title="Fundraising & alumni" subtitle="Run appeals parents, alumni and friends can give to by M-PESA, and keep in touch with former students."
      loading={o.data === undefined} error={o.error} onRetry={o.reload} refreshing={o.refreshing} onRefresh={o.refresh}>
      <Segments value={tab} onChange={setTab} options={[
        { value: 'campaigns', label: 'Campaigns', icon: 'hand-heart-outline' },
        { value: 'alumni', label: `Alumni${d.alumni ? ` (${d.alumni})` : ''}`, icon: 'school-outline' },
        ...(d.can_manage ? [{ value: 'settings', label: 'Settings', icon: 'cog-outline' }] : []),
      ]} />
      {o.data && tab === 'campaigns' && <Campaigns d={d} reload={o.reload} />}
      {o.data && tab === 'alumni' && <Alumni d={d} />}
      {o.data && tab === 'settings' && <GivingSettings d={d} onSaved={o.reload} />}
    </FinPage>
  );
}

// ── Campaigns ─────────────────────────────────────────────────────────────────────────────
function Campaigns({ d, reload }) {
  const c = useColors();
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState('');
  const base = linkBase();
  const list = d.campaigns || [];
  const raised = list.reduce((s, x) => s + Number(x.raised || 0), 0);
  return (
    <View style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Raised (all campaigns)" value={formatKes(raised)} icon="cash-plus" tone="success" />
        <StatTile label="Live campaigns" value={String(list.filter((x) => x.status === 'live').length)} icon="hand-heart-outline" />
        <StatTile label="Gifts" value={String(list.reduce((s, x) => s + Number(x.donors || 0), 0))} icon="account-heart-outline" tone="info" />
      </View>
      {!d.online && <InfoBanner tone="warning" style={{ marginTop: space.sm }}
        message={d.paybill ? `Online M-PESA prompts are off. Donors can still pay to paybill ${d.paybill} with the campaign code as the account number.` : 'Turn on M-PESA in Fees → Payment settings so donors can pay from the give page.'} />}
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {d.can_manage && <Button icon="plus" label="New campaign" onPress={() => setEdit({ status: 'draft', show_donors: true })} style={{ alignSelf: 'flex-start', marginTop: space.md }} />}
      {!list.length && <EmptyState icon="hand-heart-outline" title="No campaigns yet"
        message="Examples: new library, school bus, bursary fund, sports kit. Each one gets a page to share and a code for paybill gifts." />}
      {list.map((x) => {
        const url = base ? `${base}/give/${x.code}` : null;
        return (
          <Card key={x.id} style={{ marginTop: space.sm }} onPress={() => setOpen(x)}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{x.title}</Text>
              <Badge label={CAMPAIGN_STATUS[x.status]?.[0] || x.status} tone={CAMPAIGN_STATUS[x.status]?.[1]} />
            </View>
            <Progress raised={x.raised} target={x.target} />
            <Muted style={{ marginTop: 4 }}>
              {x.donors} gift{Number(x.donors) === 1 ? '' : 's'} · code {x.code}{d.paybill ? ` (paybill ${d.paybill}, account ${x.code})` : ''}{x.ends_on ? ` · ends ${fmtDate(x.ends_on)}` : ''}
            </Muted>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
              {d.can_manage && <Button small tone="secondary" icon="pencil-outline" label="Edit" onPress={() => setEdit(x)} />}
              {x.status !== 'draft' && url && <Button small tone="secondary" icon="share-variant-outline" label="Share page"
                onPress={async () => setMsg((await shareLink(url, x.title)) || '')} />}
            </View>
          </Card>
        );
      })}
      {edit && <CampaignEditor value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {open && <CampaignGifts campaign={open} canManage={d.can_manage} onClose={() => { setOpen(null); reload(); }} />}
    </View>
  );
}

function CampaignEditor({ value, onClose, onSaved }) {
  const [f, setF] = useState({ ...value, target: value.target ? String(value.target) : '', ends_on: value.ends_on || '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async (status) => {
    setBusy(true); setErr('');
    try {
      await rpc('campaign_save', { p: { id: f.id || null, title: f.title, story: f.story, target: f.target.replace(/[^\d.]/g, ''), ends_on: f.ends_on,
        cover_url: f.cover_url, show_donors: f.show_donors, status: status || f.status } });
      onSaved();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={f.id ? 'Edit campaign' : 'New campaign'} subtitle="Saved as a draft until you start taking gifts." onClose={onClose} maxWidth={640}
      footer={<>
        <Button tone="secondary" label="Save" loading={busy} onPress={() => save()} style={{ marginRight: 8 }} />
        {f.status !== 'live' && <Button icon="play" label="Start taking gifts" loading={busy} onPress={() => save('live')} />}
        {f.status === 'live' && <Button tone="danger" icon="stop" label="Close campaign" loading={busy} onPress={() => save('closed')} />}
      </>}>
      <Field label="Title" value={f.title || ''} onChangeText={(v) => setF({ ...f, title: v })} placeholder="e.g. New science lab" maxLength={150} />
      <Field label="Story (why, what it buys, who benefits)" value={f.story || ''} onChangeText={(v) => setF({ ...f, story: v })} multiline numberOfLines={5} style={{ minHeight: 110 }} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Target (KES, optional)" value={f.target} onChangeText={(v) => setF({ ...f, target: v })} keyboardType="numeric" style={{ flex: 1 }} />
        <Field label="Ends on (YYYY-MM-DD, optional)" value={f.ends_on} onChangeText={(v) => setF({ ...f, ends_on: v })} autoCapitalize="none" style={{ flex: 1 }} />
      </View>
      <Field label="Cover photo link (optional)" value={f.cover_url || ''} onChangeText={(v) => setF({ ...f, cover_url: v })} autoCapitalize="none" placeholder="https://…" />
      <Toggle label="Show recent givers on the page (first name + initial; anonymous gifts say “Well-wisher”)" value={f.show_donors} onChange={(v) => setF({ ...f, show_donors: v })} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function CampaignGifts({ campaign, canManage, onClose }) {
  const g = useLoad(() => (canManage ? rpc('campaign_donations', { p_id: campaign.id }) : Promise.resolve([])), [campaign.id]);
  const [rec, setRec] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      await rpc('donation_record', { p_campaign: campaign.id, p: { ...rec, amount: String(rec.amount || '').replace(/[^\d.]/g, '') } });
      setRec(null); g.reload(); flushSms().catch(() => {});
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const voidGift = async (id) => { try { await rpc('donation_void', { p_id: id }); g.reload(); } catch (e) { setErr(e.message); } };
  const rows = g.data || [];
  return (
    <Sheet visible title={campaign.title} subtitle={`Code ${campaign.code}`} onClose={onClose} maxWidth={760}
      footer={canManage ? <>
        <Button tone="secondary" icon="download" label="Export" onPress={() => exportObjs(`gifts-${campaign.code}`, rows, [
          { key: 'paid_at', label: 'Date' }, { key: 'donor_name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'amount', label: 'Amount' },
          { key: 'method', label: 'Method' }, { key: 'reference', label: 'Reference' }, { key: 'status', label: 'Status' }, { key: 'message', label: 'Message' },
        ])} style={{ marginRight: 8 }} />
        <Button icon="plus" label="Record a gift" onPress={() => setRec({ method: 'Cash', anonymous: false })} />
      </> : null}>
      <Progress raised={campaign.raised} target={campaign.target} />
      <ErrorBanner message={g.error || err} />
      {!canManage ? <Muted style={{ marginTop: space.md }}>The Director, Principal or Bursar can see the list of givers.</Muted> : (
        <DataTable rows={rows} empty={{ title: 'No gifts yet', message: 'Share the page, or record cash and cheques handed to the office.' }} columns={[
          { key: 'donor_name', label: 'Giver', flex: 2, render: (r) => `${r.donor_name || 'Well-wisher'}${r.anonymous ? ' (anonymous)' : ''}` },
          { key: 'amount', label: 'Amount', render: (r) => formatKes(r.amount) },
          { key: 'method', label: 'How', render: (r) => `${r.method}${r.reference ? ` · ${r.reference}` : ''}` },
          { key: 'paid_at', label: 'When', render: (r) => fmtWhen(r.paid_at || r.created_at) },
          { key: 'status', label: '', render: (r) => (r.status === 'paid' && r.source === 'office'
            ? <Button small tone="ghost" label="Void" onPress={() => voidGift(r.id)} />
            : <Badge label={r.status} tone={r.status === 'paid' ? 'success' : r.status === 'failed' ? 'danger' : 'neutral'} />) },
        ]} />
      )}
      {rec && (
        <Card style={{ marginTop: space.md }}>
          <SectionTitle>Record a gift</SectionTitle>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Amount (KES)" value={rec.amount || ''} onChangeText={(v) => setRec({ ...rec, amount: v })} keyboardType="numeric" style={{ flex: 1 }} />
            <Field label="Reference (optional)" value={rec.reference || ''} onChangeText={(v) => setRec({ ...rec, reference: v })} style={{ flex: 1 }} />
          </View>
          <LabeledChips label="Method" value={rec.method} onChange={(v) => setRec({ ...rec, method: v })}
            options={['Cash', 'Bank', 'Cheque', 'M-PESA', 'In kind'].map((x) => ({ value: x, label: x }))} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Field label="Giver's name" value={rec.donor_name || ''} onChangeText={(v) => setRec({ ...rec, donor_name: v })} style={{ flex: 1 }} />
            <Field label="Phone (for the thank-you SMS)" value={rec.phone || ''} onChangeText={(v) => setRec({ ...rec, phone: v })} keyboardType="phone-pad" style={{ flex: 1 }} />
          </View>
          <Toggle label="Keep the name off the public page" value={rec.anonymous} onChange={(v) => setRec({ ...rec, anonymous: v })} />
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            <Button tone="ghost" label="Cancel" onPress={() => setRec(null)} />
            <Button label="Save gift" loading={busy} onPress={save} />
          </View>
        </Card>
      )}
    </Sheet>
  );
}

// ── Alumni ────────────────────────────────────────────────────────────────────────────────
function Alumni({ d }) {
  const c = useColors();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const list = useLoad(() => rpc('alumni_list', { p_q: term || null }), [term]);
  const [compose, setCompose] = useState(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const url = linkBase() && d.settings?.public_code ? `${linkBase()}/alumni/${d.settings.public_code}` : null;
  const rows = list.data || [];
  const setStatus = async (id, status) => { try { await rpc('alumni_set', { p_id: id, p_status: status }); list.reload(); } catch (e) { setErr(e.message); } };
  const send = async () => {
    setErr('');
    try {
      const r = await rpc('alumni_message', { p_text: compose.text, p_year: compose.year ? Number(compose.year) : null, p_ids: null });
      setMsg(`${r.queued} SMS queued.`); setCompose(null); flushSms().catch(() => {});
    } catch (e) { setErr(e.message); }
  };
  return (
    <View style={{ marginTop: space.md }}>
      <Card>
        <Text style={[type.bodyStrong, { color: c.text }]}>Alumni sign-up page</Text>
        <Muted style={{ marginTop: 4 }}>Former students fill in their year, contacts and what they do now. Share it on the school's social pages and WhatsApp groups.</Muted>
        {url ? <Text selectable style={[type.body, { color: c.primary, marginTop: 6 }]}>{url}</Text> : <Muted>Open School360 on the web to get the link.</Muted>}
        {!d.settings?.alumni_open && <InfoBanner tone="warning" message="Sign-ups are closed (Settings)." style={{ marginTop: 6 }} />}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
          {url && <Button small tone="secondary" icon="share-variant-outline" label="Share link" onPress={async () => setMsg((await shareLink(url, 'Join our alumni network')) || '')} />}
          {d.can_message && <Button small icon="message-text-outline" label="SMS alumni" onPress={() => setCompose({ text: 'Hello {name}, ', year: '' })} />}
          <Button small tone="secondary" icon="download" label="Export" onPress={() => exportObjs('alumni', rows, [
            { key: 'name', label: 'Name' }, { key: 'year_left', label: 'Year left' }, { key: 'last_class', label: 'Class' }, { key: 'phone', label: 'Phone' },
            { key: 'email', label: 'Email' }, { key: 'town', label: 'Town' }, { key: 'occupation', label: 'Occupation' }, { key: 'employer', label: 'Employer' },
            { key: 'consent', label: 'May contact' }, { key: 'status', label: 'Status' },
          ])} />
        </View>
      </Card>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <ErrorBanner message={list.error || err} />
      {compose && (
        <Card style={{ marginTop: space.sm }}>
          <SectionTitle>SMS to alumni who agreed to be contacted</SectionTitle>
          <Field label="Message ({name} becomes their first name)" value={compose.text} onChangeText={(v) => setCompose({ ...compose, text: v })} multiline style={{ minHeight: 90 }}
            hint={`${compose.text.length} characters · ${smsParts(compose.text)} SMS each`} />
          <Field label="Only those who left in (year, optional)" value={compose.year} onChangeText={(v) => setCompose({ ...compose, year: v.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" style={{ width: 220 }} />
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            <Button tone="ghost" label="Cancel" onPress={() => setCompose(null)} />
            <Button icon="send" label="Send" onPress={send} />
          </View>
        </Card>
      )}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.md }}>
        <Field label="Search name, year, town or job" value={q} onChangeText={setQ} onSubmitEditing={() => setTerm(q.trim())} style={{ flex: 1 }} />
        <Button small tone="secondary" icon="magnify" label="Search" onPress={() => setTerm(q.trim())} style={{ marginBottom: space.md }} />
      </View>
      <DataTable rows={rows} empty={{ title: 'No alumni yet', message: 'Share the sign-up page to start the register.' }} columns={[
        { key: 'name', label: 'Name', flex: 2, render: (a) => `${a.name}${a.status === 'new' ? ' •' : ''}` },
        { key: 'year_left', label: 'Left', render: (a) => [a.year_left, a.last_class].filter(Boolean).join(' · ') || '—' },
        { key: 'occupation', label: 'Now', flex: 2, render: (a) => [a.occupation, a.employer, a.town].filter(Boolean).join(', ') || '—' },
        { key: 'phone', label: 'Contact', render: (a) => [a.phone, a.email].filter(Boolean).join(' · ') || '—' },
        { key: 'status', label: '', render: (a) => (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            {a.status === 'new' && <Button small tone="secondary" label="Verify" onPress={() => setStatus(a.id, 'verified')} />}
            <Button small tone="ghost" label="Hide" onPress={() => setStatus(a.id, 'hidden')} />
          </View>
        ) },
      ]} />
    </View>
  );
}

function GivingSettings({ d, onSaved }) {
  const [s, setS] = useState(d.settings || {});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try { await rpc('giving_save_settings', { p: { alumni_open: s.alumni_open, thank_you_sms: s.thank_you_sms, alumni_intro: s.alumni_intro || '' } }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Card style={{ marginTop: space.md }}>
      <Toggle label="Alumni sign-up page is open" value={s.alumni_open} onChange={(v) => setS({ ...s, alumni_open: v })} />
      <Toggle label="Send a thank-you SMS for every gift" value={s.thank_you_sms} onChange={(v) => setS({ ...s, thank_you_sms: v })} />
      <Field label="Welcome text on the alumni page (optional)" value={s.alumni_intro || ''} onChangeText={(v) => setS({ ...s, alumni_intro: v })} multiline style={{ minHeight: 80 }} />
      <KV label="School page code" value={s.public_code || '—'} />
      <ErrorBanner message={err} />
      <Button label="Save" loading={busy} onPress={save} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
    </Card>
  );
}

// ── Public pages ──────────────────────────────────────────────────────────────────────────
function SchoolHead({ logo, school, line }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: space.md }}>
      {logo ? <Image source={{ uri: logo }} style={{ width: 52, height: 52, borderRadius: radius.md }} /> : <Icon name="school-outline" size={40} color={c.primary} />}
      <View style={{ flex: 1 }}>
        <Text style={[type.heading, { color: c.text }]}>{school}</Text>
        {!!line && <Muted>{line}</Muted>}
      </View>
    </View>
  );
}

export function PublicGive({ code }) {
  const c = useColors();
  const p = useLoad(() => rpc('giving_page', { p_code: code }), [code]);
  const [f, setF] = useState({ name: '', phone: '', amount: '', anonymous: false, message: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [state, setState] = useState(null);   // { id, status, message }
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const x = p.data || {};
  if (!code) return <FinPage title="Give"><InfoBanner tone="warning" message="This link is incomplete." /></FinPage>;

  const poll = (id, tries = 0) => {
    timer.current = setTimeout(async () => {
      try {
        const r = await invokeFn('pay-donate', { action: 'status', id });
        if (r.status === 'paid') { setState({ id, status: 'paid' }); p.reload(); return; }
        if (r.status === 'failed') { setState({ id, status: 'failed', message: r.result_desc }); return; }
      } catch { /* keep trying */ }
      if (tries < 30) poll(id, tries + 1);
    }, 4000);
  };
  const give = async () => {
    const amount = Number(String(f.amount).replace(/[^\d]/g, ''));
    if (!amount || amount < 10) { setErr('Enter an amount of at least KES 10.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await invokeFn('pay-donate', { code, name: f.name, phone: f.phone, amount, anonymous: f.anonymous, message: f.message });
      setState({ id: r.id, status: 'pending', message: r.message });
      poll(r.id);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const prog = x.progress || {};
  return (
    <FinPage title={x.title || 'Give'} loading={p.data === undefined} error={p.error} maxWidth={720}>
      {p.data && !x.found && <InfoBanner tone="warning" message="This campaign link is not valid." style={{ marginTop: space.md }} />}
      {x.found && (
        <>
          <SchoolHead logo={x.logo_url} school={x.school} line={x.ends_on ? `Until ${fmtDate(x.ends_on)}` : null} />
          {!!x.cover_url && <Image source={{ uri: x.cover_url }} style={{ width: '100%', height: 220, borderRadius: radius.md, marginTop: space.md }} resizeMode="cover" />}
          <Card style={{ marginTop: space.md }}>
            <Progress raised={prog.raised} target={x.target} />
            <Muted style={{ marginTop: 4 }}>{prog.donors || 0} gift{Number(prog.donors) === 1 ? '' : 's'} so far</Muted>
            {!!x.story && <Text style={[type.body, { color: c.text, marginTop: space.sm }]}>{x.story}</Text>}
          </Card>
          {!x.open && <InfoBanner tone="info" message="This campaign has closed. Thank you to everyone who gave." style={{ marginTop: space.md }} />}
          {x.open && state?.status === 'paid' && (
            <Card style={{ marginTop: space.md }}>
              <Icon name="heart" size={40} color={c.danger || c.primary} />
              <Text style={[type.heading, { color: c.text, marginTop: space.sm }]}>Thank you!</Text>
              <Text style={[type.body, { color: c.text }]}>Your gift has been received. M-PESA has sent you a confirmation SMS.</Text>
            </Card>
          )}
          {x.open && state?.status !== 'paid' && (
            <Card style={{ marginTop: space.md }}>
              <SectionTitle>Give by M-PESA</SectionTitle>
              {x.online ? (
                <>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: space.sm }}>
                    {[500, 1000, 2500, 5000].map((a) => (
                      <Button key={a} small tone={Number(f.amount) === a ? 'primary' : 'secondary'} label={formatKes(a)} onPress={() => setF({ ...f, amount: String(a) })} />
                    ))}
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Field label="Amount (KES)" value={f.amount} onChangeText={(v) => setF({ ...f, amount: v.replace(/[^\d]/g, '') })} keyboardType="number-pad" style={{ flex: 1 }} />
                    <Field label="M-PESA phone" value={f.phone} onChangeText={(v) => setF({ ...f, phone: v })} keyboardType="phone-pad" placeholder="0712 345 678" style={{ flex: 1 }} />
                  </View>
                  <Field label="Your name (optional)" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} maxLength={80} />
                  <Field label="Message to the school (optional)" value={f.message} onChangeText={(v) => setF({ ...f, message: v })} maxLength={280} />
                  <Toggle label="Give anonymously" value={f.anonymous} onChange={(v) => setF({ ...f, anonymous: v })} />
                  <ErrorBanner message={err} />
                  {state?.status === 'pending' && <InfoBanner tone="info" message={state.message || 'Check your phone and enter your M-PESA PIN.'} />}
                  {state?.status === 'failed' && <InfoBanner tone="warning" message={`Not completed: ${state.message || 'try again'}.`} />}
                  <Button icon="cellphone-check" label={state?.status === 'pending' ? 'Waiting for your PIN…' : 'Send M-PESA prompt'} loading={busy}
                    disabled={state?.status === 'pending'} onPress={give} style={{ marginTop: space.sm }} />
                </>
              ) : null}
              {(x.paybill || x.till) && (
                <View style={{ marginTop: x.online ? space.md : 0 }}>
                  {x.online && <Muted>Or pay from the M-PESA menu:</Muted>}
                  {x.paybill ? <>
                    <KV label="Paybill number" value={x.paybill} strong />
                    <KV label="Account number" value={x.code} strong />
                  </> : <KV label="Till (Buy Goods)" value={x.till} strong />}
                </View>
              )}
              {!x.online && !x.paybill && !x.till && <Muted>Please contact the school to give.</Muted>}
            </Card>
          )}
          {(x.donors || []).length > 0 && (
            <>
              <SectionTitle>Recent gifts</SectionTitle>
              {x.donors.map((g, i) => (
                <View key={i} style={{ paddingVertical: 6, borderBottomWidth: 1, borderColor: c.border }}>
                  <Text style={[type.body, { color: c.text }]}><Text style={type.bodyStrong}>{g.name}</Text> · {formatKes(g.amount)}</Text>
                  {!!g.message && <Muted>“{g.message}”</Muted>}
                </View>
              ))}
            </>
          )}
          <Muted style={{ marginTop: space.lg, fontSize: 12 }}>Gifts go straight to the school's own M-PESA account. Powered by School360.</Muted>
        </>
      )}
    </FinPage>
  );
}

const ALUMNI_EMPTY = { name: '', phone: '', email: '', year_left: '', last_class: '', adm_no: '', town: '', occupation: '', employer: '', consent: true };
export function PublicAlumni({ code, onGive }) {
  const c = useColors();
  const p = useLoad(() => rpc('alumni_portal', { p_code: code }), [code]);
  const [f, setF] = useState(ALUMNI_EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const x = p.data || {};
  if (!code) return <FinPage title="Alumni"><InfoBanner tone="warning" message="This link is incomplete." /></FinPage>;
  const submit = async () => {
    setBusy(true); setErr('');
    try { await rpc('alumni_register', { p_code: code, p: f }); setDone(true); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const set = (k) => (v) => setF({ ...f, [k]: v });
  return (
    <FinPage title={x.school ? `${x.school} alumni` : 'Alumni'} loading={p.data === undefined} error={p.error} maxWidth={720}>
      {p.data && !x.found && <InfoBanner tone="warning" message="This alumni link is not valid." style={{ marginTop: space.md }} />}
      {x.found && (
        <>
          <SchoolHead logo={x.logo_url} school={x.school} line="Alumni network" />
          {!!x.intro && <Text style={[type.body, { color: c.text, marginTop: space.md }]}>{x.intro}</Text>}
          {done ? (
            <Card style={{ marginTop: space.md }}>
              <Icon name="check-circle" size={40} color={c.success || c.primary} />
              <Text style={[type.heading, { color: c.text, marginTop: space.sm }]}>Welcome back!</Text>
              <Text style={[type.body, { color: c.text }]}>You are on the {x.school} alumni register.</Text>
            </Card>
          ) : !x.open ? <InfoBanner tone="info" message="Sign-ups are closed for now." style={{ marginTop: space.md }} /> : (
            <Card style={{ marginTop: space.md }}>
              <Field label="Full name" value={f.name} onChangeText={set('name')} maxLength={120} />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" style={{ flex: 1 }} />
                <Field label="Email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" style={{ flex: 1 }} />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="Year you left" value={f.year_left} onChangeText={(v) => set('year_left')(v.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" style={{ flex: 1 }} />
                <Field label="Last class / form" value={f.last_class} onChangeText={set('last_class')} style={{ flex: 1 }} />
                <Field label="Adm. no (if you know it)" value={f.adm_no} onChangeText={set('adm_no')} autoCapitalize="characters" style={{ flex: 1 }} />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Field label="What you do now" value={f.occupation} onChangeText={set('occupation')} style={{ flex: 1 }} />
                <Field label="Employer / business" value={f.employer} onChangeText={set('employer')} style={{ flex: 1 }} />
              </View>
              <Field label="Town" value={f.town} onChangeText={set('town')} />
              <Toggle label="The school may contact me about alumni events, mentoring and appeals" value={f.consent} onChange={set('consent')} />
              <ErrorBanner message={err} />
              <Button label="Join" loading={busy} onPress={submit} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
            </Card>
          )}
          {(x.campaigns || []).length > 0 && (
            <>
              <SectionTitle>Support the school</SectionTitle>
              {x.campaigns.map((k) => (
                <Card key={k.code} style={{ marginBottom: space.sm }} onPress={() => onGive?.(k.code)}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Icon name="hand-heart-outline" size={22} color={c.primary} />
                    <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{k.title}</Text>
                    <Icon name="chevron-right" size={22} color={c.muted} />
                  </View>
                </Card>
              ))}
            </>
          )}
        </>
      )}
    </FinPage>
  );
}
