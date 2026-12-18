// Fee items, fee structure per class and term, billing a term, and
// per-student options (day / boarder, optional items like transport, lunch).
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, Chips, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet, StudentField } from './ui';
import { addDays, classesOf, formatKes, loadRoster, loadTerms, num, rpc, todayISO, useFinancePerms, useLoad } from './lib';

const keyOf = (t) => `${t.academic_year}|${t.term_name}`;

export function TermPicker({ value, onChange, terms }) {
  const [manual, setManual] = useState(!terms?.length);
  const opts = (terms || []).map((t) => ({ value: keyOf(t), label: `${t.term_name} ${t.academic_year}` }));
  return (
    <View style={{ marginBottom: space.md }}>
      {!manual && opts.length > 0 ? (
        <>
          <Chips value={value.year && value.term ? `${value.year}|${value.term}` : null}
            onChange={(k) => { const [year, term] = k.split('|'); onChange({ year, term }); }} options={opts} />
          <Pressable onPress={() => setManual(true)}><Muted style={{ marginTop: 6 }}>Type a different term</Muted></Pressable>
        </>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Year" value={value.year || ''} onChangeText={(year) => onChange({ ...value, year })} placeholder="2026" style={{ flex: 1 }} />
          <Field label="Term" value={value.term || ''} onChangeText={(term) => onChange({ ...value, term })} placeholder="Term 1" style={{ flex: 1 }} />
        </View>
      )}
    </View>
  );
}

function FeeItems({ items, reload, schoolId }) {
  const c = useColors();
  const [form, setForm] = useState({ name: '', priority: '100', optional: false });
  const [err, setErr] = useState('');
  const add = async () => {
    setErr('');
    if (!form.name.trim()) { setErr('Name the fee item.'); return; }
    const { error } = await supabase.from('fee_items').insert({ school_id: schoolId, name: form.name.trim(), priority: num(form.priority) || 100, is_optional: form.optional, gl_code: form.gl || null });
    if (error) { setErr(error.message.includes('duplicate') ? 'That item already exists.' : error.message); return; }
    setForm({ name: '', priority: '100', optional: false }); reload();
  };
  const update = async (id, patch) => {
    const { error } = await supabase.from('fee_items').update(patch).eq('id', id);
    if (error) setErr(error.message); else reload();
  };
  const presets = ['Tuition', 'Boarding', 'Lunch', 'Transport', 'Activity', 'Exams', 'Development', 'Medical', 'Uniform', 'Caution money']
    .filter((p) => !items.some((i) => i.name.toLowerCase() === p.toLowerCase()));
  return (
    <>
      <Muted>Fee items are the parts of the bill. Priority decides which gets paid first when a parent pays part (lower number first). Optional items are only billed to students who take them.</Muted>
      <Card style={{ marginTop: space.md }}>
        <Field label="Item name" value={form.name} onChangeText={(name) => setForm((f) => ({ ...f, name }))} placeholder="e.g. Tuition" />
        {presets.length > 0 && <Chips value={null} onChange={(name) => setForm((f) => ({ ...f, name }))} options={presets} style={{ marginBottom: space.md }} />}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Field label="Priority" value={form.priority} onChangeText={(priority) => setForm((f) => ({ ...f, priority }))} keyboardType="number-pad" style={{ flex: 1 }} />
          <Field label="Ledger code (optional)" value={form.gl || ''} onChangeText={(gl) => setForm((f) => ({ ...f, gl }))} style={{ flex: 1 }} />
        </View>
        <LabeledChips label="Billed to" value={form.optional ? 'opt' : 'all'} onChange={(v) => setForm((f) => ({ ...f, optional: v === 'opt' }))}
          options={[{ value: 'all', label: 'Everyone in the class' }, { value: 'opt', label: 'Only students who opt in' }]} />
        <ErrorBanner message={err} />
        <Button label="Add item" icon="plus" onPress={add} style={{ alignSelf: 'flex-start' }} />
      </Card>
      <DataTable rows={items} empty={{ title: 'No fee items yet', message: 'Add Tuition, Boarding, Lunch… above.' }}
        columns={[
          { key: 'name', label: 'Item', flex: 1.5 },
          { key: 'priority', label: 'Priority', render: (r) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Pressable onPress={() => update(r.id, { priority: Math.max(1, r.priority - 10) })} hitSlop={8}><Icon name="arrow-up" size={18} color={c.primary} /></Pressable>
              <Text style={[type.body, { color: c.text }]}>{r.priority}</Text>
              <Pressable onPress={() => update(r.id, { priority: r.priority + 10 })} hitSlop={8}><Icon name="arrow-down" size={18} color={c.primary} /></Pressable>
            </View>) },
          { key: 'is_optional', label: 'Billed to', render: (r) => (r.is_optional ? 'Opt-in only' : 'Everyone') },
          { key: 'active', label: 'Status', render: (r) => (
            <Button small tone="secondary" label={r.active ? 'Active' : 'Hidden'} icon={r.active ? 'eye' : 'eye-off'} onPress={() => update(r.id, { active: !r.active })} />) },
        ]} />
    </>
  );
}

function Structure({ items, terms, schoolId, roster }) {
  const c = useColors();
  const classes = useMemo(() => ['*', ...classesOf(roster)], [roster]);
  const [term, setTerm] = useState({});
  const [cls, setCls] = useState('*');
  const [amounts, setAmounts] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copy, setCopy] = useState(false);

  useEffect(() => { if (!term.year && terms[0]) setTerm({ year: terms[0].academic_year, term: terms[0].term_name }); }, [terms]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: rows, reload } = useLoad(async () => {
    if (!term.year || !term.term) return [];
    const { data, error } = await supabase.from('fee_structure').select('*').eq('school_id', schoolId)
      .eq('academic_year', term.year).eq('term', term.term);
    if (error) throw error;
    return data || [];
  }, [term.year, term.term, schoolId]);
  const { data: summary, reload: reloadSummary } = useLoad(
    () => (term.year && term.term ? rpc('fee_structure_summary', { p_year: term.year, p_term: term.term }) : []), [term.year, term.term]);

  useEffect(() => {
    const m = {};
    (rows || []).filter((r) => r.class === cls).forEach((r) => { m[`${r.fee_item_id}|${r.applies_to}`] = String(r.amount); });
    setAmounts(m);
  }, [rows, cls]);

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const upserts = []; const deletes = [];
      Object.entries(amounts).forEach(([k, v]) => {
        const [fee_item_id, applies_to] = k.split('|');
        const n = num(v);
        if (v === '' || n === 0) deletes.push({ fee_item_id, applies_to });
        else if (Number.isFinite(n) && n > 0) upserts.push({ school_id: schoolId, academic_year: term.year, term: term.term, class: cls, fee_item_id, applies_to, amount: n });
      });
      if (upserts.length) {
        const { error } = await supabase.from('fee_structure').upsert(upserts, { onConflict: 'school_id,academic_year,term,class,fee_item_id,applies_to' });
        if (error) throw error;
      }
      for (const d of deletes) {
        await supabase.from('fee_structure').delete().eq('school_id', schoolId).eq('academic_year', term.year).eq('term', term.term)
          .eq('class', cls).eq('fee_item_id', d.fee_item_id).eq('applies_to', d.applies_to);
      }
      setMsg({ tone: 'success', text: `Saved ${cls === '*' ? 'all classes' : cls} for ${term.term} ${term.year}.` });
      reload(); reloadSummary();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy(false);
  };
  const setAmt = (k) => (v) => setAmounts((a) => ({ ...a, [k]: v }));
  const total = (which) => items.filter((i) => !i.is_optional && i.active).reduce((s, i) => s + (num(amounts[`${i.id}|all`]) || 0) + (num(amounts[`${i.id}|${which}`]) || 0), 0);

  return (
    <>
      <Muted>Set amounts per class. "All classes" amounts apply unless a class has its own amount for the same item. Leave Boarder/Day blank when an item costs the same for everyone.</Muted>
      <SectionTitle>Term</SectionTitle>
      <TermPicker value={term} onChange={setTerm} terms={terms} />
      <SectionTitle>Class</SectionTitle>
      <Chips value={cls} onChange={setCls} options={classes.map((k) => ({ value: k, label: k === '*' ? 'All classes' : k }))} />
      {!items.filter((i) => i.active).length && <InfoBanner tone="warning" message="Add fee items first (Fee items tab)." style={{ marginTop: space.md }} />}
      <Card style={{ marginTop: space.md }}>
        <View style={{ flexDirection: 'row', paddingBottom: 6 }}>
          <Text style={[type.label, { color: c.muted, flex: 1.4 }]}>Item</Text>
          <Text style={[type.label, { color: c.muted, flex: 1 }]}>Everyone</Text>
          <Text style={[type.label, { color: c.muted, flex: 1 }]}>Day only</Text>
          <Text style={[type.label, { color: c.muted, flex: 1 }]}>Boarders only</Text>
        </View>
        {items.filter((i) => i.active).map((i) => (
          <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ flex: 1.4 }}>
              <Text style={[type.body, { color: c.text }]}>{i.name}</Text>
              {i.is_optional && <Muted>opt-in</Muted>}
            </View>
            {['all', 'day', 'boarder'].map((a) => (
              <Field key={a} value={amounts[`${i.id}|${a}`] || ''} onChangeText={setAmt(`${i.id}|${a}`)} keyboardType="numeric" placeholder="—" style={{ flex: 1, marginBottom: 6 }} />
            ))}
          </View>
        ))}
        <Muted>Compulsory total: day scholar {formatKes(total('day'))} · boarder {formatKes(total('boarder'))}</Muted>
        {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.sm }} />}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md, flexWrap: 'wrap' }}>
          <Button label="Save amounts" icon="content-save-outline" onPress={save} loading={busy} disabled={!term.year || !term.term} />
          <Button label="Copy from another term" icon="content-copy" tone="secondary" onPress={() => setCopy(true)} />
        </View>
      </Card>

      {(summary || []).length > 0 && (
        <>
          <SectionTitle>What each class will be billed</SectionTitle>
          <DataTable keyField="class" rows={summary} columns={[
            { key: 'class', label: 'Class' },
            { key: 'students', label: 'Students', align: 'right' },
            { key: 'boarders', label: 'Boarders', align: 'right' },
            { key: 'day_total', label: 'Day scholar', money: true, align: 'right' },
            { key: 'boarder_total', label: 'Boarder', money: true, align: 'right' },
            { key: 'invoiced', label: 'Invoiced', align: 'right', render: (r) => `${r.invoiced}/${r.students}` },
          ]} />
        </>
      )}
      <CopySheet visible={copy} onClose={() => setCopy(false)} terms={terms} target={term} onDone={() => { setCopy(false); reload(); reloadSummary(); }} />
    </>
  );
}

function CopySheet({ visible, onClose, terms, target, onDone }) {
  const [from, setFrom] = useState({});
  const [pct, setPct] = useState('0');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const n = await rpc('copy_fee_structure', { p_from_year: from.year, p_from_term: from.term, p_to_year: target.year, p_to_term: target.term, p_increase_percent: num(pct) || 0 });
      if (!n) throw new Error('Nothing to copy from that term.');
      onDone();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title={`Copy into ${target.term || ''} ${target.year || ''}`} onClose={onClose}
      footer={<Button label="Copy" icon="content-copy" onPress={go} loading={busy} disabled={!from.year || !target.year} />}>
      <Muted style={{ marginBottom: space.md }}>Copies every class's amounts. Amounts already set for the target term are replaced.</Muted>
      <TermPicker value={from} onChange={setFrom} terms={terms} />
      <Field label="Increase by (%)" value={pct} onChangeText={setPct} keyboardType="numeric" hint="0 to copy as is; e.g. 5 for a 5% increase (rounded)." />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function BillTerm({ terms, roster, navigation }) {
  const c = useColors();
  const classes = useMemo(() => classesOf(roster), [roster]);
  const [term, setTerm] = useState({});
  const [picked, setPicked] = useState({});
  const [due, setDue] = useState(addDays(todayISO(), 14));
  const [rebill, setRebill] = useState(false);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!term.year && terms[0]) setTerm({ year: terms[0].academic_year, term: terms[0].term_name }); }, [terms]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = classes.filter((k) => picked[k]);
  const go = async () => {
    setBusy(true); setErr(''); setRes(null);
    try {
      setRes(await rpc('bill_term', { p_year: term.year, p_term: term.term, p_classes: chosen.length ? chosen : null, p_due_date: due || null, p_rebill: rebill }));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <>
      <Muted>Creates an invoice for every student from the fee structure, applies approved discounts, and updates balances. Students already billed are skipped unless you choose to re-bill.</Muted>
      <SectionTitle>Term</SectionTitle>
      <TermPicker value={term} onChange={setTerm} terms={terms} />
      <SectionTitle>Classes</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {classes.map((k) => (
          <Pressable key={k} onPress={() => setPicked((p) => ({ ...p, [k]: !p[k] }))} accessibilityRole="checkbox" accessibilityState={{ checked: !!picked[k] }}
            style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: picked[k] ? c.primary : c.border, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Icon name={picked[k] ? 'checkbox-marked' : 'checkbox-blank-outline'} size={18} color={picked[k] ? c.primary : c.muted} />
            <Text style={[type.label, { color: c.text, marginLeft: 6 }]}>{k}</Text>
          </Pressable>
        ))}
      </View>
      <Muted style={{ marginTop: 6 }}>{chosen.length ? `${chosen.length} class(es) chosen.` : 'None chosen = the whole school.'}</Muted>
      <Field label="Due date" value={due} onChangeText={setDue} placeholder="YYYY-MM-DD" style={{ marginTop: space.md }} />
      <LabeledChips label="Students already billed for this term" value={rebill ? 'rebill' : 'skip'} onChange={(v) => setRebill(v === 'rebill')}
        options={[{ value: 'skip', label: 'Skip them' }, { value: 'rebill', label: 'Re-bill with the current structure' }]} />
      {rebill && <InfoBanner tone="warning" message="Re-billing replaces the charges and discounts on existing invoices (credit and debit notes stay). Imported fee rows are replaced by the structure." style={{ marginBottom: space.md }} />}
      <ErrorBanner message={err} />
      <Button label={`Bill ${term.term || ''} ${term.year || ''}`} icon="file-send-outline" onPress={go} loading={busy} disabled={!term.year || !term.term} style={{ alignSelf: 'flex-start' }} />
      {res && (
        <Card style={{ marginTop: space.md }}>
          <Text style={[type.heading, { color: c.text }]}>Done</Text>
          {[['billed', 'New invoices'], ['rebilled', 'Re-billed'], ['skipped_existing', 'Already billed (skipped)'], ['skipped_imported', 'Have imported fees (skipped)'], ['no_charges', 'Nothing to bill (no amounts for their class)']]
            .filter(([k]) => res[k]).map(([k, l]) => <Text key={k} style={[type.body, { color: c.text }]}>{l}: <Text style={type.bodyStrong}>{res[k]}</Text></Text>)}
          <Text style={[type.bodyStrong, { color: c.text, marginTop: 6 }]}>Term total invoiced: {formatKes(res.term_total)}</Text>
          {navigation && <Button label="Print or send invoices" icon="send" small style={{ marginTop: space.md, alignSelf: 'flex-start' }}
            onPress={() => navigation.navigate('FinInvoices', { year: term.year, term: term.term })} />}
        </Card>
      )}
    </>
  );
}

function StudentOptions({ items, schoolId, roster }) {
  const c = useColors();
  const [student, setStudent] = useState(null);
  const [boarding, setBoarding] = useState('day');
  const [opts, setOpts] = useState({});
  const [msg, setMsg] = useState(null);
  const [bulkClass, setBulkClass] = useState(null);
  const optional = items.filter((i) => i.is_optional && i.active);
  useEffect(() => {
    if (!student) return;
    (async () => {
      const [{ data: sf }, { data: so }] = await Promise.all([
        supabase.from('student_finance').select('boarding').eq('adm_no', student.adm_no).maybeSingle(),
        supabase.from('student_fee_items').select('fee_item_id').eq('adm_no', student.adm_no),
      ]);
      setBoarding(sf?.boarding || 'day');
      setOpts(Object.fromEntries((so || []).map((r) => [r.fee_item_id, true])));
    })();
  }, [student]);
  const save = async () => {
    setMsg(null);
    try {
      const { error } = await supabase.from('student_finance').upsert({ adm_no: student.adm_no, school_id: schoolId, boarding, updated_at: new Date().toISOString() });
      if (error) throw error;
      await supabase.from('student_fee_items').delete().eq('adm_no', student.adm_no);
      const ins = Object.keys(opts).filter((k) => opts[k]).map((fee_item_id) => ({ school_id: schoolId, adm_no: student.adm_no, fee_item_id }));
      if (ins.length) { const { error: e2 } = await supabase.from('student_fee_items').insert(ins); if (e2) throw e2; }
      setMsg({ tone: 'success', text: 'Saved. Re-bill the term for the change to show on the invoice.' });
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
  };
  const bulk = async (value) => {
    setMsg(null);
    const rows = roster.filter((s) => s.class === bulkClass).map((s) => ({ adm_no: s.adm_no, school_id: schoolId, boarding: value, updated_at: new Date().toISOString() }));
    const { error } = await supabase.from('student_finance').upsert(rows);
    setMsg(error ? { tone: 'danger', text: error.message } : { tone: 'success', text: `${rows.length} student(s) in ${bulkClass} set to ${value}.` });
  };
  return (
    <>
      <Muted>Day scholar or boarder decides which structure amounts apply. Optional items (transport, lunch…) are billed only when ticked.</Muted>
      <Card style={{ marginTop: space.md }}>
        <StudentField value={student} onChange={setStudent} />
        {student && (
          <>
            <LabeledChips label="Boarding" value={boarding} onChange={setBoarding} options={[{ value: 'day', label: 'Day scholar' }, { value: 'boarder', label: 'Boarder' }]} />
            {optional.length > 0 && <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Optional items</Text>}
            {optional.map((i) => (
              <Pressable key={i.id} onPress={() => setOpts((o) => ({ ...o, [i.id]: !o[i.id] }))} accessibilityRole="checkbox" accessibilityState={{ checked: !!opts[i.id] }}
                style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 6 }}>
                <Icon name={opts[i.id] ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={opts[i.id] ? c.primary : c.muted} />
                <Text style={[type.body, { color: c.text, marginLeft: 8 }]}>{i.name}</Text>
              </Pressable>
            ))}
            <Button label="Save" icon="content-save-outline" onPress={save} style={{ alignSelf: 'flex-start', marginTop: space.sm }} />
          </>
        )}
      </Card>
      <SectionTitle>Whole class</SectionTitle>
      <Card>
        <Chips value={bulkClass} onChange={setBulkClass} options={classesOf(roster)} />
        {bulkClass && (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
            <Button label={`All ${bulkClass} day scholars`} small tone="secondary" onPress={() => bulk('day')} />
            <Button label={`All ${bulkClass} boarders`} small tone="secondary" onPress={() => bulk('boarder')} />
          </View>
        )}
      </Card>
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.md }} />}
    </>
  );
}

export default function Billing({ navigation }) {
  const perms = useFinancePerms() || {};
  // Principals set fee items and amounts; billing and per-student options stay with finance staff.
  const canBill = !!perms.can_manage;
  const [tab, setTab] = useState('structure');
  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    const { schoolId, terms } = await loadTerms();
    const [{ data: items, error: e }, roster] = await Promise.all([
      supabase.from('fee_items').select('*').eq('school_id', schoolId).order('priority').order('name'),
      loadRoster(),
    ]);
    if (e) throw e;
    return { schoolId, terms, items: items || [], roster };
  });
  return (
    <FinPage title="Fee structure & billing" subtitle="Set what each class pays, then bill the whole term in one step." refreshing={refreshing}
      onRefresh={refresh} error={error} loading={loading}>
      <Chips value={tab} onChange={setTab} style={{ marginTop: space.md, marginBottom: space.md }} options={[
        { value: 'items', label: 'Fee items', icon: 'format-list-bulleted' },
        { value: 'structure', label: 'Fee structure', icon: 'table' },
        ...(canBill ? [
          { value: 'bill', label: 'Bill a term', icon: 'file-send-outline' },
          { value: 'students', label: 'Student options', icon: 'account-cog-outline' },
        ] : []),
      ]} />
      {!canBill && perms.can_setup_fees && <Muted style={{ marginBottom: space.sm }}>You can add fee items (Tuition, Bus, Uniform …) and set what each class pays. The Bursar bills the term.</Muted>}
      {data && tab === 'items' && <FeeItems items={data.items} reload={reload} schoolId={data.schoolId} />}
      {data && tab === 'structure' && <Structure items={data.items} terms={data.terms} schoolId={data.schoolId} roster={data.roster} />}
      {data && canBill && tab === 'bill' && <BillTerm terms={data.terms} roster={data.roster} navigation={navigation} />}
      {data && canBill && tab === 'students' && <StudentOptions items={data.items} schoolId={data.schoolId} roster={data.roster} />}
      {data && !data.items.length && tab !== 'items' && <Badge label="Start with Fee items" tone="warning" style={{ marginTop: space.md, alignSelf: 'flex-start' }} />}
    </FinPage>
  );
}
