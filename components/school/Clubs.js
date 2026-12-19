// Clubs and sports: sign-ups, teams, fixtures and results. The office sets clubs up;
// each patron runs their own. Families ask to join and follow fixtures.
import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { FinPage, LabeledChips, Sheet, StudentPicker } from '../finance/ui';
import { isISODate, useLoad } from '../finance/lib';
import { confirmAsync } from '../../utils/classroom';
import { MultiChips, Segments } from './ui';
import { fmtWhen, keToIso, rpc, sortClasses } from './lib';

const OUTCOME = { won: ['Won', 'success'], lost: ['Lost', 'danger'], drew: ['Drew', 'neutral'] };
const FX_TONE = { scheduled: 'info', played: 'success', postponed: 'warning', cancelled: 'neutral' };
const score = (f) => (f.our_score == null ? f.outcome || 'Played' : `${Number(f.our_score)} – ${Number(f.their_score)}`);
const keParts = (iso) => { const d = new Date(new Date(iso).getTime() + 3 * 3600e3).toISOString(); return [d.slice(0, 10), d.slice(11, 16)]; };

function Toggle({ label, value, onChange }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Switch value={!!value} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

function FixtureCard({ f, children, showClub = true, mine }) {
  const c = useColors();
  const r = OUTCOME[f.result];
  return (
    <Card style={{ marginTop: space.sm, borderLeftWidth: mine ? 4 : 1, borderLeftColor: mine ? c.primary : c.border }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{showClub ? `${f.club}${f.team ? ` ${f.team}` : ''} ` : f.team ? `${f.team} ` : ''}{f.kind === 'match' ? 'vs ' : showClub || f.team ? '· ' : ''}{f.title}</Text>
          <Muted>{fmtWhen(f.starts_at)} · {f.venue || f.place}{f.competition ? ` · ${f.competition}` : ''}</Muted>
          {f.status === 'played' && <Text style={[type.heading, { color: c.text }]}>{score(f)}{f.our_score != null && f.outcome ? ` · ${f.outcome}` : ''}</Text>}
          {!!f.report && <Muted>{f.report}</Muted>}
        </View>
        {r ? <Badge label={r[0]} tone={r[1]} /> : <Badge label={f.status} tone={FX_TONE[f.status]} />}
      </View>
      {children}
    </Card>
  );
}

const upcoming = (list) => (list || []).filter((f) => f.status !== 'played' && new Date(f.starts_at) > new Date(Date.now() - 12 * 3600e3));
const results = (list) => (list || []).filter((f) => f.status === 'played').sort((a, b) => new Date(b.starts_at) - new Date(a.starts_at));

// ── Staff ────────────────────────────────────────────────────────────────────────────────
export default function ClubsHome({ navigation }) {
  const c = useColors();
  const h = useLoad(() => rpc('clubs_home'), []);
  const [tab, setTab] = useState('clubs');
  const [edit, setEdit] = useState(null);
  const d = h.data || {};
  return (
    <FinPage title="Clubs & sports" subtitle="Sign-ups, teams, fixtures and results." loading={h.loading} error={h.error} refreshing={h.refreshing} onRefresh={h.refresh}
      actions={d.can_manage ? <Button small icon="plus" label="New club" onPress={() => setEdit({})} /> : null}>
      <Segments value={tab} onChange={setTab} options={[{ value: 'clubs', label: 'Clubs & teams', icon: 'account-group-outline' }, { value: 'fixtures', label: 'Fixtures', icon: 'calendar-star' }, { value: 'results', label: 'Results', icon: 'trophy-outline' }]} />
      {tab === 'clubs' && (d.clubs || []).map((k) => (
        <Card key={k.id} style={{ marginTop: space.sm, opacity: k.active ? 1 : 0.6 }} onPress={() => navigation.navigate('SchClub', { clubId: k.id })}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={k.kind === 'sport' ? 'soccer' : 'puzzle-outline'} size={24} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{k.name}</Text>
              <Muted style={{ fontSize: 12 }}>{[k.patron ? `Patron ${k.patron}` : 'No patron', k.meets, `${k.members}${k.capacity ? ` of ${k.capacity}` : ''} member${k.members === 1 && !k.capacity ? '' : 's'}`].filter(Boolean).join(' · ')}</Muted>
            </View>
            {k.mine && k.pending > 0 && <Badge tone="danger" label={`${k.pending} asking`} />}
            {k.mine && !d.can_manage && <Badge tone="info" label="Yours" />}
            {!k.active && <Badge label="Closed" />}
          </View>
        </Card>
      ))}
      {tab === 'clubs' && h.data && !(d.clubs || []).length && <EmptyState icon="soccer" title="No clubs yet" message={d.can_manage ? 'Add one and choose its patron. Families can then ask to join in the app.' : 'Clubs the office sets up appear here.'} />}
      {tab === 'fixtures' && (upcoming(d.fixtures).length ? upcoming(d.fixtures).map((f) => <FixtureCard key={f.id} f={f} />) : <EmptyState icon="calendar-star" title="No fixtures coming up" message="Open a club to add one." />)}
      {tab === 'results' && (results(d.fixtures).length ? results(d.fixtures).map((f) => <FixtureCard key={f.id} f={f} />) : <EmptyState icon="trophy-outline" title="No results in the last 60 days" />)}
      {edit && <ClubForm club={edit} teachers={d.teachers} classes={d.classes} canManage={d.can_manage} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); h.reload(); }} />}
    </FinPage>
  );
}

function ClubForm({ club, teachers, classes, canManage, onClose, onSaved }) {
  const [f, setF] = useState({ id: club.id, name: club.name || '', kind: club.kind || 'club', patron_tsc: club.patron_tsc || '', meets: club.meets || '', venue: club.venue || '', about: club.about || '',
    capacity: club.capacity ? String(club.capacity) : '', classes: club.classes || [], sign_up: club.sign_up ?? true, active: club.active ?? true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    if (f.capacity && !/^[1-9]\d*$/.test(f.capacity)) { setErr('Places must be a whole number.'); return; }
    setBusy(true); setErr('');
    const { patron_tsc: patron, ...rest } = f;
    try { await rpc('club_save', { p: canManage ? { ...rest, patron_tsc: patron } : rest }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={club.id ? 'Edit club' : 'New club'} onClose={onClose} maxWidth={640} footer={<Button icon="content-save-outline" label="Save" loading={busy} onPress={save} />}>
      <Field label="Name" value={f.name} onChangeText={set('name')} placeholder="e.g. Football, Drama, Scouts" />
      <LabeledChips label="Kind" options={[{ value: 'club', label: 'Club or society' }, { value: 'sport', label: 'Sport' }]} value={f.kind} onChange={set('kind')} />
      {canManage && <LabeledChips label="Patron / coach" options={[{ value: '', label: 'None yet' }, ...(teachers || []).map((t) => ({ value: t.tsc, label: t.name }))]} value={f.patron_tsc} onChange={set('patron_tsc')} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Meets" value={f.meets} onChangeText={set('meets')} placeholder="Tuesdays 4pm" style={{ flex: 1 }} />
        <Field label="Where" value={f.venue} onChangeText={set('venue')} style={{ flex: 1 }} />
      </View>
      <Field label="About (families see this)" value={f.about} onChangeText={set('about')} multiline />
      <Field label="Places (empty = no limit)" value={f.capacity} onChangeText={set('capacity')} keyboardType="numeric" />
      <MultiChips label="Classes that can join (none = all)" options={sortClasses(classes)} value={f.classes} onChange={set('classes')} />
      <Toggle label="Families can ask to join in the app" value={f.sign_up} onChange={set('sign_up')} />
      <Toggle label="Running now" value={f.active} onChange={set('active')} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

export function ClubDetail({ clubId }) {
  const c = useColors();
  const r = useLoad(() => rpc('club_detail', { p_club: clubId }), [clubId]);
  const home = useLoad(() => rpc('clubs_home'), []);
  const [tab, setTab] = useState('members');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [sheet, setSheet] = useState(null); // { kind: 'edit' | 'add' | 'post' | 'team' | 'fixture' | 'result', item }
  const k = r.data || {};
  const members = (k.members || []).filter((m) => m.status === 'member');
  const pending = (k.members || []).filter((m) => m.status === 'pending');
  const act = async (key, fn) => { setBusy(key); setErr(''); try { await fn(); await r.reload(); } catch (e) { setErr(e.message); } setBusy(''); };
  const setMember = (adms, status, post) => rpc('club_set_members', { p_club: clubId, p_adms: adms, p_status: status, p_post: post ?? null });
  const close = () => setSheet(null);
  const saved = () => { setSheet(null); r.reload(); };
  return (
    <FinPage title={k.name || 'Club'} subtitle={[k.patron && `Patron ${k.patron}`, k.meets, k.venue].filter(Boolean).join(' · ')} loading={r.loading} error={r.error} refreshing={r.refreshing} onRefresh={r.refresh}
      actions={k.mine ? <Button small tone="secondary" icon="pencil-outline" label="Edit" onPress={() => setSheet({ kind: 'edit' })} /> : null}>
      {!!k.about && <Muted>{k.about}</Muted>}
      <Segments value={tab} onChange={setTab} options={[{ value: 'members', label: `Members (${members.length})` }, { value: 'teams', label: 'Teams' }, { value: 'fixtures', label: 'Fixtures & results' }]} />
      <ErrorBanner message={err} />
      {tab === 'members' && (<>
        {k.mine && <View style={{ flexDirection: 'row', marginTop: space.sm }}><Button small icon="account-plus-outline" label="Add a learner" loading={busy === 'add'} onPress={() => setSheet({ kind: 'add' })} /></View>}
        {pending.length > 0 && <SectionTitle right={k.mine ? <Button small tone="ghost" label="Accept all" loading={busy === 'all'} onPress={() => act('all', () => setMember(pending.map((m) => m.adm_no), 'member'))} /> : null}>Asking to join</SectionTitle>}
        {pending.map((m) => (
          <Card key={m.adm_no} style={{ marginTop: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>{m.name} · {m.class}</Text>
              {k.mine && <Button small icon="check" label="Accept" loading={busy === m.adm_no} onPress={() => act(m.adm_no, () => setMember([m.adm_no], 'member'))} />}
              {k.mine && <Button small tone="ghost" label="Decline" disabled={!!busy} onPress={() => act(`n${m.adm_no}`, () => setMember([m.adm_no], 'declined'))} />}
            </View>
          </Card>
        ))}
        {members.length > 0 && <SectionTitle>Members</SectionTitle>}
        {members.map((m) => (
          <Card key={m.adm_no} style={{ marginTop: 6 }} onPress={k.mine ? () => setSheet({ kind: 'post', item: m }) : undefined}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>{m.name} · {m.class}</Text>
              {!!m.post && <Badge tone="info" label={m.post} />}
            </View>
          </Card>
        ))}
        {r.data && !members.length && !pending.length && <EmptyState icon="account-group-outline" title="No members yet" />}
      </>)}
      {tab === 'teams' && (<>
        {k.mine && <View style={{ flexDirection: 'row', marginTop: space.sm }}><Button small icon="plus" label="New team" disabled={!members.length} onPress={() => setSheet({ kind: 'team', item: {} })} /></View>}
        {(k.teams || []).map((t) => (
          <Card key={t.id} style={{ marginTop: space.sm }} onPress={k.mine ? () => setSheet({ kind: 'team', item: t }) : undefined}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{t.name} · {t.players.length}</Text>
            {t.players.map((p) => <Muted key={p.adm_no}>{p.jersey ? `#${p.jersey} ` : ''}{p.name}{p.position ? ` · ${p.position}` : ''}</Muted>)}
          </Card>
        ))}
        {!(k.teams || []).length && <EmptyState icon="tshirt-crew-outline" title="No teams yet" message="Pick members into a team, e.g. U14 boys." />}
      </>)}
      {tab === 'fixtures' && (<>
        {k.mine && <View style={{ flexDirection: 'row', marginTop: space.sm }}><Button small icon="plus" label="New fixture" onPress={() => setSheet({ kind: 'fixture', item: {} })} /></View>}
        {(k.fixtures || []).map((f) => (
          <FixtureCard key={f.id} f={f} showClub={false}>
            {k.mine && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                {f.status !== 'cancelled' && new Date(f.starts_at) < new Date() && <Button small icon="trophy-outline" label={f.status === 'played' ? 'Change result' : 'Enter result'} onPress={() => setSheet({ kind: 'result', item: f })} />}
                {f.status !== 'played' && <Button small tone="secondary" label="Edit" onPress={() => setSheet({ kind: 'fixture', item: f })} />}
                <Button small tone="ghost" label="Delete" loading={busy === f.id} onPress={async () => { if (await confirmAsync('Delete this fixture?', f.title, 'Delete', true)) act(f.id, () => rpc('fixture_delete', { p_id: f.id })); }} />
              </View>
            )}
          </FixtureCard>
        ))}
        {!(k.fixtures || []).length && <EmptyState icon="calendar-star" title="No fixtures yet" message="Players and their parents are told when you add one, and again the evening before." />}
      </>)}
      {sheet?.kind === 'edit' && <ClubForm club={k} teachers={home.data?.teachers} classes={home.data?.classes} canManage={home.data?.can_manage} onClose={close} onSaved={saved} />}
      <StudentPicker visible={sheet?.kind === 'add'} title="Add a learner" onClose={() => setSheet((s) => (s?.kind === 'add' ? null : s))} onPick={(s) => act('add', () => setMember([s.adm_no], 'member'))} />
      {sheet?.kind === 'post' && <PostSheet m={sheet.item} onClose={close} onSave={async (status, post) => { await setMember([sheet.item.adm_no], status, post); saved(); }} />}
      {sheet?.kind === 'team' && <TeamForm clubId={clubId} team={sheet.item} members={members} onClose={close} onSaved={saved} />}
      {sheet?.kind === 'fixture' && <FixtureForm clubId={clubId} sport={k.kind === 'sport'} fixture={sheet.item} teams={k.teams || []} onClose={close} onSaved={saved} />}
      {sheet?.kind === 'result' && <ResultForm f={sheet.item} onClose={close} onSaved={saved} />}
    </FinPage>
  );
}

function PostSheet({ m, onClose, onSave }) {
  const [post, setPost] = useState(m.post || '');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const go = async (status) => { setBusy(status); setErr(''); try { await onSave(status, post); } catch (e) { setErr(e.message); setBusy(''); } };
  return (
    <Sheet visible title={m.name} subtitle={m.class} onClose={onClose}
      footer={<><Button tone="danger" label="Remove from club" loading={busy === 'left'} onPress={() => go('left')} style={{ marginRight: 'auto' }} /><Button label="Save" loading={busy === 'member'} onPress={() => go('member')} /></>}>
      <Field label="Position held (optional)" value={post} onChangeText={setPost} placeholder="e.g. Captain, Chairperson" hint="Shown on the leaving certificate." />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function TeamForm({ clubId, team, members, onClose, onSaved }) {
  const c = useColors();
  const [name, setName] = useState(team.name || '');
  const [players, setPlayers] = useState(Object.fromEntries((team.players || []).map((p) => [p.adm_no, { jersey: p.jersey || '', position: p.position || '' }])));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const run = async (key, fn) => { setBusy(key); setErr(''); try { await fn(); onSaved(); } catch (e) { setErr(e.message); setBusy(''); } };
  const save = () => run('save', () => rpc('club_save_team', { p_club: clubId, p: { id: team.id, name, players: Object.entries(players).map(([adm, p]) => ({ adm_no: adm, ...p })) } }));
  return (
    <Sheet visible title={team.id ? 'Edit team' : 'New team'} onClose={onClose} maxWidth={640}
      footer={<>{!!team.id && <Button tone="ghost" label="Delete team" loading={busy === 'del'} onPress={() => run('del', () => rpc('club_delete_team', { p_team: team.id }))} style={{ marginRight: 'auto' }} />}<Button label="Save" loading={busy === 'save'} onPress={save} /></>}>
      <Field label="Team name" value={name} onChangeText={setName} placeholder="e.g. U14 girls" />
      <MultiChips label="Players" options={members.map((m) => ({ value: m.adm_no, label: `${m.name} (${m.class})` }))} value={Object.keys(players)}
        onChange={(v) => setPlayers((old) => Object.fromEntries(v.map((a) => [a, old[a] || { jersey: '', position: '' }])))} />
      {members.filter((m) => players[m.adm_no]).map((m) => (
        <View key={m.adm_no} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Text style={[type.body, { color: c.text, flex: 1 }]} numberOfLines={1}>{m.name}</Text>
          <Field placeholder="No." value={players[m.adm_no].jersey} onChangeText={(v) => setPlayers((x) => ({ ...x, [m.adm_no]: { ...x[m.adm_no], jersey: v } }))} style={{ width: 64, marginBottom: 0 }} />
          <Field placeholder="Position" value={players[m.adm_no].position} onChangeText={(v) => setPlayers((x) => ({ ...x, [m.adm_no]: { ...x[m.adm_no], position: v } }))} style={{ width: 130, marginBottom: 0 }} />
        </View>
      ))}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function FixtureForm({ clubId, sport, fixture, teams, onClose, onSaved }) {
  const [day, time] = fixture.starts_at ? keParts(fixture.starts_at) : ['', '14:00'];
  const [f, setF] = useState({ kind: fixture.kind || (sport ? 'match' : 'event'), title: fixture.title || '', team_id: fixture.team_id || '', day, time, place: fixture.place || 'home', venue: fixture.venue || '', competition: fixture.competition || '', status: fixture.status || 'scheduled' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    const at = isISODate(f.day) ? keToIso(f.day, f.time) : null;
    if (!at) { setErr('Enter the day as YYYY-MM-DD and the time like 14:00.'); return; }
    setBusy(true); setErr('');
    try { await rpc('fixture_save', { p: { ...f, id: fixture.id, club_id: clubId, starts_at: at } }); onSaved(); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Sheet visible title={fixture.id ? 'Edit fixture' : 'New fixture'} subtitle="Players and their parents are told." onClose={onClose} footer={<Button icon="content-save-outline" label="Save" loading={busy} onPress={save} />}>
      <LabeledChips label="Kind" options={[{ value: 'match', label: 'Match' }, { value: 'event', label: 'Event / competition' }]} value={f.kind} onChange={set('kind')} />
      <Field label={f.kind === 'match' ? 'Opponent' : 'Event'} value={f.title} onChangeText={set('title')} placeholder={f.kind === 'match' ? 'e.g. St Mary’s' : 'e.g. County drama festival'} />
      {teams.length > 0 && <LabeledChips label="Team" options={[{ value: '', label: 'Whole club' }, ...teams.map((t) => ({ value: t.id, label: t.name }))]} value={f.team_id} onChange={set('team_id')} />}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Day" value={f.day} onChangeText={set('day')} placeholder="YYYY-MM-DD" style={{ flex: 1 }} />
        <Field label="Time" value={f.time} onChangeText={set('time')} placeholder="14:00" style={{ width: 100 }} />
      </View>
      <LabeledChips label="Where" options={[{ value: 'home', label: 'Home' }, { value: 'away', label: 'Away' }, { value: 'neutral', label: 'Neutral' }]} value={f.place} onChange={set('place')} />
      <Field label="Venue" value={f.venue} onChangeText={set('venue')} />
      <Field label="Competition (optional)" value={f.competition} onChangeText={set('competition')} placeholder="e.g. Sub-county league" />
      {!!fixture.id && <LabeledChips label="Status" options={[{ value: 'scheduled', label: 'On' }, { value: 'postponed', label: 'Postponed' }, { value: 'cancelled', label: 'Cancelled' }]} value={f.status} onChange={set('status')} />}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function ResultForm({ f, onClose, onSaved }) {
  const [x, setX] = useState({ our_score: f.our_score == null ? '' : String(Number(f.our_score)), their_score: f.their_score == null ? '' : String(Number(f.their_score)), outcome: f.outcome || '', report: f.report || '', tell_school: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setX((o) => ({ ...o, [k]: v }));
  const save = async () => {
    if (f.kind === 'match' && [x.our_score, x.their_score].some((v) => !/^\d+(\.\d+)?$/.test(v))) { setErr('Enter both scores as numbers.'); return; }
    setBusy(true); setErr('');
    try { await rpc('fixture_result', { p_id: f.id, p: x }); onSaved(); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <Sheet visible title="Result" subtitle={f.title} onClose={onClose} footer={<Button icon="check" label="Save result" loading={busy} onPress={save} />}>
      {f.kind === 'match' && <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Us" value={x.our_score} onChangeText={set('our_score')} keyboardType="numeric" style={{ flex: 1 }} />
        <Field label={f.title} value={x.their_score} onChangeText={set('their_score')} keyboardType="numeric" style={{ flex: 1 }} />
      </View>}
      <Field label={f.kind === 'match' ? 'Note (optional)' : 'Outcome'} value={x.outcome} onChangeText={set('outcome')} placeholder={f.kind === 'match' ? 'e.g. After penalties' : 'e.g. 2nd in the county'} />
      <Field label="Report (optional)" value={x.report} onChangeText={set('report')} multiline placeholder="Scorers, best player …" />
      <Toggle label="Tell the whole school (otherwise only the players)" value={x.tell_school} onChange={set('tell_school')} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

// ── Family ──────────────────────────────────────────────────────────────────────────────
export function ParentClubs() {
  const c = useColors();
  const kids = useLoad(() => rpc('my_children').catch(() => null), []);
  const list = Array.isArray(kids.data) ? kids.data : kids.data?.children || [];
  const [adm, setAdm] = useState(null);
  const r = useLoad(() => rpc('my_clubs', { p_adm: adm }), [adm]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { setErr(''); }, [adm]);
  const d = r.data || {};
  const act = async (id, fn) => { setBusy(id); setErr(''); try { await rpc(fn, { p_club: id, p_adm: d.adm_no }); await r.reload(); } catch (e) { setErr(e.message); } setBusy(''); };
  const inClubs = (d.clubs || []).filter((k) => ['member', 'pending'].includes(k.status));
  const open = (d.clubs || []).filter((k) => !['member', 'pending'].includes(k.status));
  const next = upcoming(d.fixtures);
  const done = results(d.fixtures);
  const card = (k) => (
    <Card key={k.id} style={{ marginTop: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name={k.kind === 'sport' ? 'soccer' : 'puzzle-outline'} size={24} color={c.primary} />
        <View style={{ flex: 1 }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>{k.name}</Text>
          <Muted style={{ fontSize: 12 }}>{[k.meets, k.venue, k.patron && `with ${k.patron}`].filter(Boolean).join(' · ')}</Muted>
          {!!k.about && <Muted>{k.about}</Muted>}
          {!!k.teams && <Muted>Team: {k.teams}</Muted>}
        </View>
        {k.status === 'member' && <Badge tone="success" label={k.post || 'Member'} />}
        {k.status === 'pending' && <Badge tone="warning" label="Waiting" />}
        {['member', 'pending'].includes(k.status)
          ? <Button small tone="ghost" label={k.status === 'pending' ? 'Cancel' : 'Leave'} loading={busy === k.id} onPress={async () => { if (k.status === 'pending' || await confirmAsync(`Leave ${k.name}?`, 'You can ask to join again later.', 'Leave', true)) act(k.id, 'club_leave'); }} />
          : k.full ? <Badge label="Full" /> : k.sign_up ? <Button small icon="plus" label="Join" loading={busy === k.id} onPress={() => act(k.id, 'club_join')} /> : <Badge label="By invitation" />}
      </View>
    </Card>
  );
  return (
    <FinPage title="Clubs & sports" subtitle={d.name ? `For ${d.name}` : ''} loading={r.loading} error={r.error} refreshing={r.refreshing} onRefresh={r.refresh}>
      {list.length > 1 && <LabeledChips label="Child" options={list.map((k) => ({ value: k.adm_no, label: k.name }))} value={adm || d.adm_no} onChange={setAdm} />}
      <ErrorBanner message={err} />
      {inClubs.length > 0 && <SectionTitle>In these clubs</SectionTitle>}
      {inClubs.map(card)}
      <SectionTitle>Coming up</SectionTitle>
      {next.length ? next.map((f) => <FixtureCard key={f.id} f={f} mine={f.mine} />) : <Muted>No fixtures coming up.</Muted>}
      {open.length > 0 && <SectionTitle>Clubs to join</SectionTitle>}
      {open.map(card)}
      {done.length > 0 && <SectionTitle>Results</SectionTitle>}
      {done.map((f) => <FixtureCard key={f.id} f={f} mine={f.mine} />)}
      {r.data && !(d.clubs || []).length && <InfoBanner message="The school has not added clubs yet." style={{ marginTop: space.md }} />}
    </FinPage>
  );
}
