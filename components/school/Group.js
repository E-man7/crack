// School group: several branches run from a head office.
// Tabs: Overview (report + export), Approvals, Branches (codes, copy setup), Staff (group roles and shared staff),
// Setup (who decides fees, grading, calendar …; approval limits), Transfers, Settings (name, paybill, admissions).
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, KV, LabeledChips, RangePicker, ReasonPrompt, Sheet, initialRange, validRange } from '../finance/ui';
import { clearSchoolDocCache, exportTable, fmtDate, fmtDateTime, formatKes, num, useLoad } from '../finance/lib';
import { switchCampus } from './Campuses';
import { linkBase } from './Forms';
import { clearStaffToolsCache, rpc } from './lib';
import { MultiChips } from './ui';

const TABS = [
  { value: 'overview', label: 'Overview', icon: 'chart-box-outline' },
  { value: 'approvals', label: 'Approvals', icon: 'check-decagram-outline' },
  { value: 'branches', label: 'Branches', icon: 'domain' },
  { value: 'staff', label: 'Head office & staff', icon: 'account-tie-outline' },
  { value: 'setup', label: 'Group setup', icon: 'tune-variant' },
  { value: 'transfers', label: 'Transfers', icon: 'swap-horizontal' },
  { value: 'settings', label: 'Settings', icon: 'cog-outline' },
];

export const AREAS = [
  { key: 'fees', label: 'Fee items & fee structure', hint: 'Tuition, bus, uniform … and what each class pays' },
  { key: 'grading', label: 'Grading scales', hint: 'Grades, points and remarks for exams' },
  { key: 'calendar', label: 'Term calendar', hint: 'Term names, opening and closing dates' },
  { key: 'messages', label: 'Message templates & alerts', hint: 'Templates, absence alerts, results by SMS' },
  { key: 'finance', label: 'Expense categories & receipts', hint: 'Expense categories, receipt footer, invoice due days' },
  { key: 'library', label: 'Library rules', hint: 'Loan days, fines, limits' },
  { key: 'payroll', label: 'Payroll rates', hint: 'PAYE, NSSF, SHIF, housing levy rates and pay day' },
];
const MODES = [
  { value: 'branch', label: 'Each branch' },
  { value: 'default', label: 'Group default' },
  { value: 'group', label: 'Head office only' },
];
const MODE_HELP = {
  branch: 'Each branch sets its own.',
  default: 'New and existing branches get head office’s setup where they have nothing; a branch can then change it.',
  group: 'Every branch uses head office’s setup and cannot change it. Change it at head office, then “Send to branches”.',
};
const GROUP_ROLES = ['Group Director', 'Group Bursar', 'Group Academic', 'Group Auditor'];
const BRANCH_ROLES = ['School Director', 'School Admin', 'Principal', 'Deputy Principal', 'Bursar', 'Accounts Clerk', 'Academic Dean', 'Secretary'];
const ROLE_HELP = {
  'Group Director': 'Director at every branch: approvals, reports, settings, transfers.',
  'Group Bursar': 'Bursar at every branch; approves big expenses; sees group reports.',
  'Group Academic': 'Academic Dean at every branch (exams, results); sees group reports.',
  'Group Auditor': 'Can open every branch and the group reports, but change nothing.',
};

export default function Group({ navigation, tab: initialTab }) {
  const g = useLoad(() => rpc('my_group'), []);
  const [tab, setTab] = useState(initialTab || 'overview');
  const [err, setErr] = useState('');
  const d = g.data || {};
  const grp = d.group;

  if (g.data && !grp) return <StartGroup navigation={navigation} info={d} onDone={() => { clearStaffToolsCache(); g.reload(); }} />;
  const tabs = TABS.filter((t) => {
    if (t.value === 'approvals') return d.can_approve || (d.my_roles || []).includes('Group Auditor');
    if (['branches', 'setup', 'settings'].includes(t.value)) return d.can_manage || (t.value === 'branches' && d.can_report);
    if (t.value === 'staff') return d.can_manage || (d.my_roles || []).includes('Group Auditor');
    return d.can_report;
  });
  const shown = tabs.some((t) => t.value === tab) ? tab : tabs[0]?.value;
  const reload = () => { g.reload(); clearStaffToolsCache(); };
  return (
    <FinPage title={grp?.name || 'School group'} subtitle={grp ? `${(d.branches || []).length} branches · head office: ${(d.branches || []).find((b) => b.head)?.name || '—'}` : ''}
      loading={g.data === undefined} error={g.error} refreshing={g.refreshing} onRefresh={g.refresh}>
      <Chips options={tabs} value={shown} onChange={setTab} style={{ marginTop: space.sm }} />
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {grp && shown === 'overview' && <Overview g={d} navigation={navigation} setErr={setErr} />}
      {grp && shown === 'approvals' && <Approvals />}
      {grp && shown === 'branches' && <Branches g={d} navigation={navigation} onChanged={reload} />}
      {grp && shown === 'staff' && <Staff g={d} />}
      {grp && shown === 'setup' && <Setup g={d} onChanged={reload} />}
      {grp && shown === 'transfers' && <Transfers g={d} />}
      {grp && shown === 'settings' && <Settings g={d} onChanged={reload} />}
    </FinPage>
  );
}

// ── No group yet ──────────────────────────────────────────────────────────────────────────────
function StartGroup({ navigation, info, onDone }) {
  const c = useColors();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <FinPage title="School group" subtitle="Run several branches from one head office.">
      {!info.can_create ? (
        <InfoBanner style={{ marginTop: space.md }} message="You are not part of a school group. A School Director starts one here; group roles are then given to head-office staff." />
      ) : (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.heading, { color: c.text }]}>Start a group</Text>
          <Muted>Your school becomes head office{info.campuses > 0 ? ` and your ${info.campuses} other campus${info.campuses === 1 ? '' : 'es'} become branches` : ''}. New campuses you add join automatically.</Muted>
          <View style={{ marginTop: space.sm }}>
            {['One report for all branches, exported to Excel', 'Head office approves big expenses and payroll', 'Group roles: Group Director, Bursar, Academic, Auditor; staff shared across branches',
              'Fees, grading and calendar set once for every branch (or as defaults)', 'Move students between branches with their fee balance',
              'One paybill for the group, or each branch its own', 'Admission numbers per branch or one group series; one application link'].map((t) => (
              <View key={t} style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}><Icon name="check" size={16} color={c.success || c.primary} /><Text style={[type.body, { color: c.text, flex: 1 }]}>{t}</Text></View>
            ))}
          </View>
          <Field label="Group name" value={name} onChangeText={setName} placeholder="e.g. Hillcrest Schools Group" style={{ marginTop: space.md }} />
          <ErrorBanner message={err} />
          <Button label="Start the group" icon="domain-plus" loading={busy} disabled={name.trim().length < 3} style={{ alignSelf: 'flex-start' }}
            onPress={async () => { setBusy(true); setErr(''); try { await rpc('create_group', { p_name: name }); onDone(); } catch (e) { setErr(e.message); } setBusy(false); }} />
        </Card>
      )}
      <Button tone="ghost" icon="domain" label="Campuses" style={{ marginTop: space.md, alignSelf: 'flex-start' }} onPress={() => navigation.navigate('SchCampuses')} />
    </FinPage>
  );
}

// ── Overview: one report for all branches ─────────────────────────────────────────────────────
const REPORT_COLS = [
  ['name', 'Branch'], ['students', 'Students'], ['staff', 'Staff'], ['attendance_rate', 'Attendance %'], ['collected', 'Fees collected'],
  ['receipts', 'Receipts'], ['outstanding', 'Outstanding'], ['owing_students', 'Students owing'], ['expenses', 'Expenses'], ['payroll', 'Payroll (net)'],
  ['applications', 'Applications'], ['admitted', 'Admitted'], ['transfers_in', 'Transfers in'], ['transfers_out', 'Transfers out'],
];
function Overview({ g, navigation, setErr }) {
  const c = useColors();
  const [range, setRange] = useState(initialRange('month'));
  const ok = validRange(range);
  const r = useLoad(() => (ok ? rpc('group_report', { p_from: range.from, p_to: range.to }) : Promise.resolve(null)), [range.from, range.to, ok]);
  const rows = r.data?.branches || [];
  const sum = (k) => rows.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const money = new Set(['collected', 'outstanding', 'expenses', 'payroll']);
  const open = async (b) => {
    if (!b.can_open && !(g.branches || []).find((x) => x.school_id === b.school_id)?.can_open) return;
    try { await switchCampus(navigation, b.school_id); } catch (e) { setErr(e.message); }
  };
  const waiting = sum('waiting_approval');
  return (
    <View>
      <RangePicker value={range} onChange={setRange} style={{ marginTop: space.md }} />
      <ErrorBanner message={r.error} />
      {waiting > 0 && <InfoBanner tone="warning" style={{ marginTop: space.sm }} message={`${waiting} expense${waiting === 1 ? '' : 's'} / payroll${waiting === 1 ? '' : 's'} waiting for head office. See Approvals.`} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label="Students" value={String(sum('students'))} icon="account-school-outline" />
        <StatTile label="Fees collected" value={formatKes(sum('collected'))} icon="cash-multiple" tone="success" />
        <StatTile label="Outstanding" value={formatKes(sum('outstanding'))} icon="cash-clock" tone="warning" />
        <StatTile label="Expenses" value={formatKes(sum('expenses'))} icon="cash-minus" tone="danger" />
        <StatTile label="Payroll (net)" value={formatKes(sum('payroll'))} icon="account-cash-outline" tone="info" />
        <StatTile label="New admissions" value={String(sum('admitted'))} icon="account-plus-outline" tone="primary" />
      </View>
      <SectionTitle right={<Button small tone="secondary" icon="microsoft-excel" label="Export" disabled={!rows.length}
        onPress={() => exportTable(`group-report-${range.from}-${range.to}`, REPORT_COLS.map(([, l]) => l),
          [...rows.map((x) => REPORT_COLS.map(([k]) => x[k])), REPORT_COLS.map(([k], i) => (i === 0 ? 'TOTAL' : k === 'attendance_rate' ? '' : sum(k)))]).catch((e) => setErr(e.message))} />}>
        By branch, {fmtDate(range.from)} – {fmtDate(range.to)}
      </SectionTitle>
      {r.loading ? <Muted>Loading…</Muted> : (
        <DataTable rows={rows} keyField="school_id" onRowPress={open} empty="No branches"
          columns={REPORT_COLS.slice(0, 11).map(([k, l]) => ({
            key: k, label: l, flex: k === 'name' ? 2 : 1,
            render: k === 'name' ? (x) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{x.name}</Text>
                {!!x.code && <Badge label={x.code} tone="neutral" />}{x.head && <Badge label="head office" tone="info" />}
                {x.school_id === g.open_school && <Badge label="open" tone="success" />}
              </View>)
              : money.has(k) ? (x) => formatKes(x[k]) : k === 'attendance_rate' ? (x) => (x[k] == null ? '—' : `${x[k]}%`) : undefined,
          }))} />
      )}
      <Muted style={{ marginTop: space.sm }}>Tap a branch to open it. The export has every column, with totals.</Muted>
    </View>
  );
}

// ── Approvals ─────────────────────────────────────────────────────────────────────────────────
function Approvals() {
  const c = useColors();
  const box = useLoad(() => rpc('group_inbox'), []);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [back, setBack] = useState(null);
  const x = box.data || {};
  const items = [...(x.payrolls || []), ...(x.expenses || [])];
  const can = (it) => (it.kind === 'payroll' ? x.can_payroll : x.can_expense);
  const decide = async (it, approve, note) => {
    setBusy(it.id); setErr('');
    try { box.setData(await rpc('group_decide', { p_kind: it.kind, p_id: it.id, p_approve: approve, p_note: note || null })); clearStaffToolsCache(); } catch (e) { setErr(e.message); if (!approve) throw e; }
    setBusy('');
  };
  return (
    <View>
      <ErrorBanner message={err || box.error} style={{ marginTop: space.sm }} />
      <SectionTitle>Waiting for head office</SectionTitle>
      {!box.loading && !items.length && <EmptyState icon="check-all" title="Nothing waiting" message="Branch expenses above the group limit, and payrolls (if switched on in Group setup), come here after the branch approves them." />}
      {items.map((it) => (
        <Card key={it.id} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name={it.kind === 'payroll' ? 'account-cash-outline' : 'cash-minus'} size={22} color={c.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>{it.description}</Text>
              <Muted style={{ fontSize: 12 }}>{it.branch} · {it.ref}{it.category ? ` · ${it.category}` : ''}{it.supplier ? ` · ${it.supplier}` : ''}{it.staff ? ` · ${it.staff} staff` : ''}</Muted>
              <Muted style={{ fontSize: 12 }}>Raised by {it.requested_by || '—'} · approved at the branch by {it.branch_approved_by || '—'}</Muted>
            </View>
            <Text style={[type.heading, { color: c.text }]}>{formatKes(it.amount)}</Text>
          </View>
          {can(it) ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: space.sm }}>
              <Button small icon="check" label="Approve" loading={busy === it.id} onPress={() => decide(it, true)} />
              <Button small tone="secondary" icon="undo" label="Send back" onPress={() => setBack(it)} />
            </View>
          ) : <Muted style={{ marginTop: 6 }}>{it.kind === 'payroll' ? 'Only the Group Director approves payroll.' : 'The Group Director or Group Bursar approves this.'}</Muted>}
        </Card>
      ))}
      {(x.recent || []).length > 0 && (
        <>
          <SectionTitle>Decided in the last 30 days</SectionTitle>
          <DataTable rows={x.recent.map((r, i) => ({ ...r, id: `${r.ref}-${i}` }))} columns={[
            { key: 'branch', label: 'Branch', flex: 2 }, { key: 'description', label: 'What', flex: 2 },
            { key: 'amount', label: 'Amount', render: (r) => formatKes(r.amount) },
            { key: 'result', label: 'Result', render: (r) => <Badge label={r.result === 'approved' ? 'Approved' : 'Sent back'} tone={r.result === 'approved' ? 'success' : 'danger'} /> },
            { key: 'by', label: 'By' }, { key: 'at', label: 'When', render: (r) => fmtDateTime(r.at) },
          ]} />
        </>
      )}
      <ReasonPrompt visible={!!back} title="Send back to the branch" message={back ? `${back.description} (${back.branch}) will be ${back.kind === 'payroll' ? 'returned to draft' : 'rejected'}.` : ''}
        confirmLabel="Send back" danger onClose={() => setBack(null)} onSubmit={(note) => decide(back, false, note)} />
    </View>
  );
}

// ── Branches ──────────────────────────────────────────────────────────────────────────────────
function Branches({ g, navigation, onChanged }) {
  const c = useColors();
  const [edit, setEdit] = useState(null);
  const [copy, setCopy] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const branches = g.branches || [];
  const head = branches.find((b) => b.head);
  const run = async (key, fn) => { setBusy(key); setErr(''); setMsg(''); try { await fn(); onChanged(); } catch (e) { setErr(e.message); } setBusy(''); };
  return (
    <View>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      {g.can_manage && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.md }}>
          <Button small icon="plus" label="New branch / link a school" onPress={() => navigation.navigate('SchCampuses')} />
          <Button small tone="secondary" icon="content-copy" label="Copy setup between branches"
            onPress={() => setCopy({ from: head?.school_id, to: branches.find((b) => !b.head)?.school_id, areas: ['fees', 'grading', 'calendar'], over: false })} />
        </View>
      )}
      <SectionTitle>Branches</SectionTitle>
      {branches.map((b) => (
        <Card key={b.school_id} style={{ marginBottom: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name={b.head ? 'office-building-marker-outline' : 'domain'} size={24} color={b.school_id === g.open_school ? c.primary : c.muted} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{b.name}</Text>
                {!!b.code && <Badge label={b.code} tone="neutral" />}
                {b.head && <Badge label="head office" tone="info" />}
                {b.collects && g.group.fee_collection === 'group' && <Badge label="group paybill" tone="success" />}
              </View>
              <Muted style={{ fontSize: 12 }}>
                {[b.town, `${b.students} students`, b.adm_prefix ? `adm. no. ${b.adm_prefix}…` : null, b.admissions_open ? 'admissions open' : null,
                  g.group.fee_collection === 'group' ? null : b.own_mpesa ? 'own M-PESA' : 'no M-PESA yet'].filter(Boolean).join(' · ')}
              </Muted>
            </View>
            {b.school_id === g.open_school ? <Badge label="Open now" tone="success" />
              : b.can_open && <Button small label="Open" icon="login" loading={busy === b.school_id}
                  onPress={() => run(b.school_id, () => switchCampus(navigation, b.school_id))} />}
            {g.can_manage && <Button small tone="ghost" icon="pencil" label="Edit" onPress={() => setEdit({ ...b, code: b.code || '', short_name: b.short_name || '', town: b.town || '', adm_prefix: b.adm_prefix || '' })} />}
          </View>
        </Card>
      ))}
      <InfoBanner style={{ marginTop: space.sm }} message="Give each branch a short code (e.g. NRB, KSM) and its own admission prefix (e.g. NRB/0001, KSM/0001) so admission numbers never clash, or switch to one group series in Settings." />

      <Sheet visible={!!edit} title={edit?.name || ''} onClose={() => setEdit(null)}
        footer={<>
          {!edit?.head && <Button tone="ghost" icon="link-variant-off" label="Remove from group" loading={busy === 'rm'} style={{ marginRight: 'auto' }}
            onPress={() => run('rm', async () => { await rpc('group_remove_branch', { p_school: edit.school_id }); setEdit(null); setMsg(`${edit.name} left the group. It keeps all its data.`); })} />}
          <Button label="Save" icon="check" loading={busy === 'save'}
            onPress={() => run('save', async () => { await rpc('group_set_branch', { p_school: edit.school_id, p: { code: edit.code, short_name: edit.short_name, town: edit.town, adm_prefix: edit.adm_prefix } }); setEdit(null); })} />
        </>}>
        {edit && (<>
          <Field label="Branch code" value={edit.code} onChangeText={(v) => setEdit({ ...edit, code: v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) })} placeholder="e.g. KSM" autoCapitalize="characters" />
          <Field label="Short name" value={edit.short_name} onChangeText={(v) => setEdit({ ...edit, short_name: v })} placeholder="e.g. Kisumu campus" />
          <Field label="Town" value={edit.town} onChangeText={(v) => setEdit({ ...edit, town: v })} placeholder="e.g. Kisumu" />
          <Field label="Admission number prefix" value={edit.adm_prefix} onChangeText={(v) => setEdit({ ...edit, adm_prefix: v.toUpperCase().replace(/[^A-Z/-]/g, '').slice(0, 10) })}
            hint={g.group.adm_numbering === 'group' ? 'Not used now: the group gives one series to every branch (Settings).' : 'New students get the next number after this prefix, e.g. KSM/0042.'} autoCapitalize="characters" />
        </>)}
      </Sheet>

      <Sheet visible={!!copy} title="Copy setup" subtitle="Adds what the other branch does not have yet. Nothing is deleted." onClose={() => setCopy(null)}
        footer={<Button label="Copy" icon="content-copy" loading={busy === 'copy'} disabled={!copy?.from || !copy?.to || copy?.from === copy?.to || !copy?.areas.length}
          onPress={() => run('copy', async () => {
            const res = await rpc('copy_setup', { p_from: copy.from, p_to: copy.to, p_areas: copy.areas, p_overwrite: copy.over });
            const bad = Object.entries(res || {}).filter(([, v]) => v.error).map(([k, v]) => `${AREAS.find((a) => a.key === k)?.label}: ${v.error}`);
            const n = Object.values(res || {}).reduce((a, v) => a + (Number(v.changed) || 0), 0);
            setCopy(null);
            if (bad.length) setErr(bad.join('\n'));
            setMsg(`Copied: ${n} item${n === 1 ? '' : 's'} added or updated.`);
          })} />}>
        {copy && (<>
          <LabeledChips label="From" options={branches.map((b) => ({ value: b.school_id, label: b.code || b.short_name || b.name }))} value={copy.from} onChange={(v) => setCopy({ ...copy, from: v })} />
          <LabeledChips label="To" options={branches.map((b) => ({ value: b.school_id, label: b.code || b.short_name || b.name }))} value={copy.to} onChange={(v) => setCopy({ ...copy, to: v })} />
          <MultiChips label="What to copy" options={AREAS.map((a) => ({ value: a.key, label: a.label }))} value={copy.areas} onChange={(areas) => setCopy({ ...copy, areas })} />
          <LabeledChips label="If the branch already has it" options={[{ value: false, label: 'Keep the branch’s' }, { value: true, label: 'Replace with the copy' }]}
            value={copy.over} onChange={(over) => setCopy({ ...copy, over })} />
          <Muted>Payment details (paybill, bank accounts, M-PESA keys) are never copied.</Muted>
        </>)}
      </Sheet>
    </View>
  );
}

// ── Head office & shared staff ────────────────────────────────────────────────────────────────
function Staff({ g }) {
  const c = useColors();
  const list = useLoad(() => rpc('group_staff_list'), []);
  const [add, setAdd] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const branches = g.branches || [];
  const isGroupRole = (r) => GROUP_ROLES.includes(r);
  const save = async () => {
    setBusy('add'); setErr('');
    try {
      list.setData(await rpc('group_add_staff', { p_email: add.email.trim(), p_role: add.role, p_branches: isGroupRole(add.role) ? null : add.branches }));
      setAdd(null);
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const remove = async (r) => {
    setBusy(r.id); setErr('');
    try { list.setData(await rpc('group_remove_staff', { p_id: r.id })); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  return (
    <View>
      <ErrorBanner message={err || list.error} style={{ marginTop: space.sm }} />
      {g.can_manage && <Button small icon="account-plus-outline" label="Add a person" style={{ marginTop: space.md, alignSelf: 'flex-start' }}
        onPress={() => setAdd({ email: '', role: 'Group Bursar', branches: [] })} />}
      <SectionTitle>Group roles and staff shared across branches</SectionTitle>
      <DataTable rows={list.data || []} empty="No one yet" columns={[
        { key: 'name', label: 'Name', flex: 2, render: (r) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{r.name}</Text><Muted style={{ fontSize: 12 }}>{r.email}{r.home ? ` · ${r.home}` : ''}</Muted></View>) },
        { key: 'role', label: 'Role', render: (r) => <Badge label={r.role} tone={isGroupRole(r.role) ? 'info' : 'neutral'} /> },
        { key: 'branches', label: 'Where', flex: 2, render: (r) => (r.branches ? r.branches.join(', ') : 'Every branch') },
        { key: 'x', label: '', render: (r) => (g.can_manage && !(r.is_owner && r.role === 'Group Director')
          ? <Button small tone="ghost" icon="close" label="Remove" loading={busy === r.id} onPress={() => remove(r)} /> : null) },
      ]} />
      <InfoBanner style={{ marginTop: space.md }} message="A person needs a staff login first (create it under Admin → Staff at their own branch). After you add them here they can switch into the branches you chose, with that role, from the campus bar." />

      <Sheet visible={!!add} title="Add a person" onClose={() => setAdd(null)}
        footer={<Button label="Add" icon="check" loading={busy === 'add'} disabled={!add?.email.includes('@') || (!isGroupRole(add?.role) && !add?.branches.length)} onPress={save} />}>
        {add && (<>
          <Field label="Their login email" value={add.email} onChangeText={(email) => setAdd({ ...add, email })} keyboardType="email-address" autoCapitalize="none" placeholder="name@school.ac.ke" autoFocus />
          <LabeledChips label="Group role (every branch)" options={GROUP_ROLES.filter((r) => r !== 'Group Director' || g.is_owner)} value={add.role} onChange={(role) => setAdd({ ...add, role })} />
          <LabeledChips label="…or a role at chosen branches" options={BRANCH_ROLES} value={add.role} onChange={(role) => setAdd({ ...add, role })} />
          {!!ROLE_HELP[add.role] && <Muted style={{ marginBottom: space.sm }}>{ROLE_HELP[add.role]}</Muted>}
          {!isGroupRole(add.role) && (<>
            <MultiChips label="Branches" options={branches.map((b) => ({ value: b.school_id, label: b.code || b.short_name || b.name }))} value={add.branches} onChange={(v) => setAdd({ ...add, branches: v })} />
            <Muted>For example a Bursar who covers two branches, or a Principal of two small campuses.</Muted>
          </>)}
        </>)}
      </Sheet>
    </View>
  );
}

// ── Group setup: who decides each area; head-office approvals ─────────────────────────────────
function Setup({ g, onChanged }) {
  const c = useColors();
  const grp = g.group;
  const [pol, setPol] = useState(grp.policies || {});
  const [over, setOver] = useState(grp.approvals?.expense_over == null ? '' : String(grp.approvals.expense_over));
  const [payroll, setPayroll] = useState(!!grp.approvals?.payroll);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { setPol(grp.policies || {}); }, [grp.policies]);
  const report = (pushed) => {
    const parts = Object.entries(pushed || {}).map(([k, v]) => {
      const label = AREAS.find((a) => a.key === k)?.label || k;
      const errs = (v.errors || []).map((e) => `${e.branch}: ${e.error}`);
      return `${label}: ${v.changed || 0} change${v.changed === 1 ? '' : 's'}${errs.length ? ` (problems — ${errs.join('; ')})` : ''}`;
    });
    return parts.join('\n');
  };
  const save = async () => {
    const amt = over.trim() === '' ? null : num(over);
    if (amt != null && !(amt >= 0)) { setErr('Enter the expense limit as a number, or leave it empty'); return; }
    setBusy('save'); setErr(''); setMsg('');
    try {
      const res = await rpc('update_group', { p: { policies: pol, approvals: { expense_over: amt, payroll } } });
      const r = report(res?.pushed);
      setMsg(`Saved.${r ? `\nSent head office's setup to the branches:\n${r}` : ''}`);
      onChanged();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const push = async () => {
    setBusy('push'); setErr(''); setMsg('');
    try { const res = await rpc('group_push', {}); setMsg(report(res) || 'Nothing to send: every area is set by each branch.'); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const headName = (g.branches || []).find((b) => b.head)?.name || 'head office';
  return (
    <View>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <SectionTitle>Who decides</SectionTitle>
      <Muted>Head office’s setup ({headName}) is the template. Set it up there as usual.</Muted>
      {AREAS.map((a) => {
        const v = pol[a.key] || 'branch';
        return (
          <Card key={a.key} style={{ marginTop: space.sm }}>
            <Text style={[type.bodyStrong, { color: c.text }]}>{a.label}</Text>
            <Muted style={{ fontSize: 12 }}>{a.hint}</Muted>
            <Chips options={MODES} value={v} onChange={(m) => setPol({ ...pol, [a.key]: m })} style={{ marginTop: 6 }} />
            <Muted style={{ fontSize: 12, marginTop: 4 }}>{MODE_HELP[v]}</Muted>
          </Card>
        );
      })}

      <SectionTitle>Head-office approval</SectionTitle>
      <Card>
        <Field label="Expenses from (KES) need head office" value={over} onChangeText={setOver} keyboardType="numeric" placeholder="e.g. 50000 — empty = never"
          hint="After the branch approves, an expense of this amount or more waits for the Group Director or Group Bursar before it can be paid." />
        <LabeledChips label="Payroll needs head office" options={[{ value: false, label: 'No' }, { value: true, label: 'Yes' }]} value={payroll} onChange={setPayroll} />
        <Muted style={{ fontSize: 12 }}>When on, a payroll the branch approves waits for the Group Director before it can be marked paid.</Muted>
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.md }}>
        <Button icon="check" label="Save" loading={busy === 'save'} onPress={save} />
        <Button tone="secondary" icon="send" label="Send head office setup to branches" loading={busy === 'push'} onPress={push} />
      </View>
      <Muted style={{ marginTop: space.sm }}>After you change fees, grading or the calendar at head office, tap “Send …” so branches get the change. Students are billed by each branch as usual. Payment details are never copied.</Muted>
    </View>
  );
}

// ── Transfers ─────────────────────────────────────────────────────────────────────────────────
function Transfers({ g }) {
  const c = useColors();
  const list = useLoad(() => rpc('group_transfers_list'), []);
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [pick, setPick] = useState(null);
  const [to, setTo] = useState('');
  const [classes, setClasses] = useState([]);
  const [cls, setCls] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const canMove = g.can_manage;
  useEffect(() => {
    let on = true;
    if (q.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => rpc('group_find_student', { p_q: q.trim() }).then((r) => on && setFound(r || [])).catch(() => {}), 300);
    return () => { on = false; clearTimeout(t); };
  }, [q]);
  useEffect(() => {
    let on = true;
    setCls(''); setClasses([]);
    if (to) rpc('group_branch_classes', { p_school: to }).then((r) => on && setClasses(r || [])).catch(() => {});
    return () => { on = false; };
  }, [to]);
  const move = async () => {
    setBusy('move'); setErr('');
    try {
      const r = await rpc('transfer_student', { p_adm: pick.adm_no, p_to: to, p_class: cls, p_reason: reason || null });
      setMsg(`${pick.name} moved to ${r.to} (${r.class}). Fee balance ${formatKes(r.balance)}${Number(r.money_moved) > 0 ? `; ${formatKes(r.money_moved)} already paid moved with them` : ''}.`);
      setPick(null); setQ(''); setFound([]); list.reload(); clearSchoolDocCache();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const targets = (g.branches || []).filter((b) => b.school_id !== pick?.school_id);
  return (
    <View>
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <ErrorBanner message={list.error} style={{ marginTop: space.sm }} />
      {canMove && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>Move a student to another branch</Text>
          <Muted>They keep their admission number, records and parent login. Their fee balance moves with them.</Muted>
          <Field label="Find the student" value={q} onChangeText={setQ} placeholder="Name or admission number" style={{ marginTop: space.sm }} />
          {found.map((s) => (
            <Pressable key={s.adm_no} onPress={() => { setPick(s); setTo(''); setReason(''); setErr(''); }}
              style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="account-school-outline" size={20} color={c.muted} />
              <View style={{ flex: 1 }}>
                <Text style={[type.bodyStrong, { color: c.text }]}>{s.name}</Text>
                <Muted style={{ fontSize: 12 }}>{s.adm_no} · {s.class || '—'} · {s.branch}</Muted>
              </View>
              <Text style={[type.label, { color: Number(s.balance) > 0 ? c.danger : c.muted }]}>{formatKes(s.balance)}</Text>
            </Pressable>
          ))}
        </Card>
      )}
      <SectionTitle>Recent transfers</SectionTitle>
      <DataTable rows={list.data || []} empty="No transfers yet" columns={[
        { key: 'name', label: 'Student', flex: 2, render: (r) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{r.name || r.adm_no}</Text><Muted style={{ fontSize: 12 }}>{r.adm_no}</Muted></View>) },
        { key: 'from', label: 'From', flex: 2, render: (r) => `${r.from || '—'} (${r.from_class || '—'})` },
        { key: 'to', label: 'To', flex: 2, render: (r) => `${r.to || '—'} (${r.to_class || '—'})` },
        { key: 'balance', label: 'Balance', render: (r) => formatKes(r.balance) },
        { key: 'by', label: 'By' }, { key: 'at', label: 'When', render: (r) => fmtDate(r.at) },
      ]} />

      <Sheet visible={!!pick} title={pick ? `Move ${pick.name}` : ''} subtitle={pick ? `${pick.adm_no} · now at ${pick.branch} (${pick.class || '—'})` : ''} onClose={() => setPick(null)}
        footer={<Button label="Move student" icon="swap-horizontal" loading={busy === 'move'} disabled={!to || !cls.trim()} onPress={move} />}>
        {pick && (<>
          <KV label="Fee balance (moves with them)" value={formatKes(pick.balance)} strong />
          <LabeledChips label="To branch" options={targets.map((b) => ({ value: b.school_id, label: b.code || b.short_name || b.name }))} value={to} onChange={setTo} />
          {to && (classes.length
            ? <LabeledChips label="Class at the new branch" options={classes} value={cls} onChange={setCls} />
            : <Field label="Class at the new branch" value={cls} onChangeText={setCls} placeholder="e.g. Grade 5 East" />)}
          <Field label="Reason (optional)" value={reason} onChangeText={setReason} placeholder="e.g. family moved to Kisumu" />
          <ErrorBanner message={err} />
          <Muted>The bus route and dormitory bed are cleared: the new branch assigns them. Optional fee items are dropped; the new branch adds its own.</Muted>
        </>)}
      </Sheet>
    </View>
  );
}

// ── Settings: name and branding, paybill, admission numbers, group application link ───────────
function Settings({ g, onChanged }) {
  const c = useColors();
  const grp = g.group;
  const [f, setF] = useState(() => ({
    name: grp.name || '', short_code: grp.short_code || '', motto: grp.motto || '', logo_url: grp.logo_url || '', show_on_docs: grp.show_on_docs,
    fee_collection: grp.fee_collection, collect_school: grp.collect_school || g.branches?.find((b) => b.head)?.school_id || '',
    adm_numbering: grp.adm_numbering, adm_prefix: grp.adm_prefix || '', adm_digits: String(grp.adm_digits || 4), group_admissions: !!grp.admission_code,
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const link = useMemo(() => {
    const base = linkBase();
    return grp.admission_code && base ? `${base.replace(/\/$/, '')}/apply/${grp.admission_code}` : null;
  }, [grp.admission_code]);
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      await rpc('update_group', { p: { ...f, adm_digits: Number(f.adm_digits) || 4, collect_school: f.collect_school || null } });
      clearSchoolDocCache(); setMsg('Saved.'); onChanged();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const payer = (g.branches || []).find((b) => b.school_id === f.collect_school);
  return (
    <View>
      <ErrorBanner message={err} style={{ marginTop: space.sm }} />
      {!!msg && <InfoBanner tone="success" message={msg} style={{ marginTop: space.sm }} />}
      <SectionTitle>Name and documents</SectionTitle>
      <Card>
        <Field label="Group name" value={f.name} onChangeText={set('name')} />
        <Field label="Short code" value={f.short_code} onChangeText={(v) => set('short_code')(v.toUpperCase().slice(0, 8))} placeholder="e.g. HSG" autoCapitalize="characters" />
        <Field label="Motto" value={f.motto} onChangeText={set('motto')} placeholder="optional" />
        <Field label="Group logo (image link)" value={f.logo_url} onChangeText={set('logo_url')} placeholder="https://…" autoCapitalize="none"
          hint="Used on documents of branches that have no logo of their own." />
        <LabeledChips label="Show the group on receipts, invoices and statements" options={[{ value: true, label: 'Yes' }, { value: false, label: 'No' }]} value={f.show_on_docs} onChange={set('show_on_docs')} />
      </Card>

      <SectionTitle>Where families pay fees</SectionTitle>
      <Card>
        <Chips options={[{ value: 'branch', label: 'Each branch its own paybill / bank' }, { value: 'group', label: 'One paybill for the group' }]}
          value={f.fee_collection} onChange={set('fee_collection')} />
        {f.fee_collection === 'group' && (<>
          <LabeledChips label="Use the paybill and bank accounts of" options={(g.branches || []).map((b) => ({ value: b.school_id, label: b.code || b.short_name || b.name }))}
            value={f.collect_school} onChange={set('collect_school')} style={{ marginTop: space.md }} />
          {payer && !payer.own_mpesa && <InfoBanner tone="warning" message={`${payer.name} has no M-PESA set up yet. Its Director sets it up in Fees & finance → Settings.`} />}
          <Muted style={{ marginTop: 6 }}>Parents of every branch see this paybill, with their child’s admission number as the account number. Each payment is receipted by the child’s own branch, and in-app M-PESA payments go to that branch’s books.</Muted>
        </>)}
        <Muted style={{ marginTop: 6, fontSize: 12 }}>Paybill numbers, bank accounts and M-PESA keys themselves can only be changed by a School Director.</Muted>
      </Card>

      <SectionTitle>Admission numbers</SectionTitle>
      <Card>
        <Chips options={[{ value: 'branch', label: 'Each branch its own series' }, { value: 'group', label: 'One series for the group' }]} value={f.adm_numbering} onChange={set('adm_numbering')} />
        {f.adm_numbering === 'group' ? (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
            <Field label="Prefix" value={f.adm_prefix} onChangeText={(v) => set('adm_prefix')(v.toUpperCase().replace(/[^A-Z/-]/g, '').slice(0, 10))} placeholder="e.g. HSG" style={{ flex: 1 }} autoCapitalize="characters" />
            <Field label="Digits" value={f.adm_digits} onChangeText={(v) => set('adm_digits')(v.replace(/\D/g, '').slice(0, 1))} keyboardType="numeric" style={{ width: 90 }} />
          </View>
        ) : <Muted style={{ marginTop: 6 }}>Set each branch’s prefix under Branches → Edit.</Muted>}
        {f.adm_numbering === 'group' && <Muted>Next numbers look like {f.adm_prefix}{'1'.padStart(Number(f.adm_digits) || 4, '0')}. Existing numbers do not change.</Muted>}
      </Card>

      <SectionTitle>One application link for the group</SectionTitle>
      <Card>
        <LabeledChips label="Families pick the branch on one link" options={[{ value: false, label: 'Off' }, { value: true, label: 'On' }]} value={f.group_admissions} onChange={set('group_admissions')} />
        {grp.admission_code && (link
          ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text selectable style={[type.bodyStrong, { color: c.primary, flex: 1 }]}>{link}</Text>
              <Button small tone="secondary" icon="content-copy" label="Copy" onPress={() => Clipboard.setStringAsync(link)} />
            </View>
          : <Muted>Group code: {grp.admission_code}. Open the web app once to get the full link.</Muted>)}
        <Muted style={{ marginTop: 6, fontSize: 12 }}>Each branch still opens or closes its own admissions and sets its classes (Admissions → Settings). Only branches that have set up admissions are listed.</Muted>
      </Card>

      <Button icon="check" label="Save settings" loading={busy} onPress={save} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
    </View>
  );
}
