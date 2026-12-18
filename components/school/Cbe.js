// CBE (competency-based education): rate learners strand by strand, core competencies and values,
// the curriculum (strands per grade and learning area), report cards, and KEMIS learner details / export.
import React, { useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { base64ToArrayBuffer } from '../../app/profileUpload';
import { useColors, radius, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, Chips, EmptyState, ErrorBanner, Field, InfoBanner, Muted, SectionTitle } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet } from '../finance/ui';
import { exportTable, fmtDate, useLoad } from '../finance/lib';
import { cbeReportCardsHtml, printHtml } from '../finance/docs';
import { rpc } from './lib';

export const LEVELS4 = [
  { value: 4, code: 'EE', name: 'Exceeding expectations', tone: '#15803d' },
  { value: 3, code: 'ME', name: 'Meeting expectations', tone: '#0369a1' },
  { value: 2, code: 'AE', name: 'Approaching expectations', tone: '#b45309' },
  { value: 1, code: 'BE', name: 'Below expectations', tone: '#b91c1c' },
];
export const LEVELS8 = [
  { value: 8, code: 'EE1', tone: '#15803d' }, { value: 7, code: 'EE2', tone: '#16a34a' },
  { value: 6, code: 'ME1', tone: '#0369a1' }, { value: 5, code: 'ME2', tone: '#0284c7' },
  { value: 4, code: 'AE1', tone: '#b45309' }, { value: 3, code: 'AE2', tone: '#d97706' },
  { value: 2, code: 'BE1', tone: '#b91c1c' }, { value: 1, code: 'BE2', tone: '#dc2626' },
];
export const COMPETENCIES = [
  ['communication', 'Communication & collaboration'], ['critical_thinking', 'Critical thinking & problem solving'],
  ['creativity', 'Creativity & imagination'], ['citizenship', 'Citizenship'], ['digital_literacy', 'Digital literacy'],
  ['learning_to_learn', 'Learning to learn'], ['self_efficacy', 'Self-efficacy'],
];
export const VALUES = [
  ['love', 'Love'], ['responsibility', 'Responsibility'], ['respect', 'Respect'], ['unity', 'Unity'],
  ['peace', 'Peace'], ['patriotism', 'Patriotism'], ['social_justice', 'Social justice'], ['integrity', 'Integrity'],
];
const TERMS = ['Term 1', 'Term 2', 'Term 3'];
const levelsFor = (scale) => (scale === 8 ? LEVELS8 : LEVELS4);

function LevelButtons({ scale, value, onChange, small }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
      {levelsFor(scale).map((l) => {
        const on = value === l.value;
        return (
          <Pressable key={l.value} onPress={() => onChange(on ? null : l.value)} accessibilityRole="radio" accessibilityState={{ selected: on }}
            accessibilityLabel={l.name || l.code}
            style={{ minWidth: small ? 36 : 44, paddingVertical: 6, paddingHorizontal: 6, borderRadius: radius.md, alignItems: 'center',
              borderWidth: 1, borderColor: on ? l.tone : c.border, backgroundColor: on ? l.tone : c.card }}>
            <Text style={[type.label, { color: on ? '#fff' : c.text }]}>{l.code}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const TABS = [
  { value: 'assess', label: 'Assess', icon: 'clipboard-check-outline' },
  { value: 'competencies', label: 'Competencies & values', icon: 'star-outline' },
  { value: 'reports', label: 'Report cards', icon: 'file-document-outline' },
  { value: 'learners', label: 'Learners (KEMIS)', icon: 'card-account-details-outline' },
  { value: 'curriculum', label: 'Curriculum', icon: 'book-open-page-variant-outline' },
];

export default function CbeHome({ navigation, tab: initialTab }) {
  const o = useLoad(() => rpc('cbe_overview'), []);
  const x = o.data || {};
  const [tab, setTab] = useState(initialTab || 'assess');
  const [year, setYear] = useState('');
  const [term, setTerm] = useState('');
  const [cls, setCls] = useState('');
  useEffect(() => {
    if (!x.academic_year) return;
    setYear((v) => v || x.academic_year); setTerm((v) => v || x.term);
    setCls((v) => v || x.my_class || x.grades?.[0]?.classes?.[0] || '');
  }, [x.academic_year]); // eslint-disable-line react-hooks/exhaustive-deps
  const classes = useMemo(() => (x.grades || []).flatMap((g) => g.classes || []).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })), [x.grades]);
  const grade = (x.grades || []).find((g) => (g.classes || []).includes(cls));
  const tabs = TABS.filter((t) => (t.value === 'curriculum' ? x.can_manage : t.value === 'learners' ? (x.can_edit_learners || !!x.my_class) : true));
  const ctx = { x, year, term, cls, grade, reload: o.reload };
  const termPicker = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, marginTop: space.sm }}>
      <Chips options={TERMS} value={term} onChange={setTerm} />
      <Field label="Year" value={year} onChangeText={(v) => setYear(v.replace(/\D/g, '').slice(0, 4))} keyboardType="numeric" style={{ width: 90, marginBottom: 0 }} />
    </View>
  );
  return (
    <FinPage title="CBE assessment" subtitle="Rate learners strand by strand, competencies and values; report cards and KEMIS."
      loading={o.data === undefined} error={o.error} refreshing={o.refreshing} onRefresh={o.refresh}>
      <Chips options={tabs} value={tabs.some((t) => t.value === tab) ? tab : 'assess'} onChange={setTab} style={{ marginTop: space.sm }} />
      {tab !== 'curriculum' && (
        <>
          {termPicker}
          <LabeledChips label="Class" options={classes} value={cls} onChange={setCls} />
        </>
      )}
      {!classes.length && o.data && <EmptyState icon="account-group-outline" title="No classes yet" message="Add learners with their classes first." />}
      {tab === 'assess' && cls && <Assess ctx={ctx} />}
      {tab === 'competencies' && cls && <Competencies ctx={ctx} />}
      {tab === 'reports' && cls && <Reports ctx={ctx} />}
      {tab === 'learners' && <Learners ctx={ctx} />}
      {tab === 'curriculum' && <Curriculum ctx={ctx} />}
    </FinPage>
  );
}

// ── Assess: one strand at a time, every learner in the class ───────────────────────────────────
async function uploadEvidence(schoolPath, source) {
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : { granted: true };
  if (!perm.granted) throw new Error('Allow the camera to take a photo of the work.');
  const picked = source === 'camera'
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (picked.canceled) return null;
  const asset = picked.assets?.[0];
  if (!asset?.uri) return null;
  const small = await manipulateAsync(asset.uri, (asset.width || 0) > 1400 ? [{ resize: { width: 1400 } }] : [], { compress: 0.6, format: SaveFormat.JPEG, base64: true });
  const path = `${schoolPath}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  const { error } = await supabase.storage.from('cbe-evidence').upload(path, base64ToArrayBuffer(small.base64), { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

function Assess({ ctx }) {
  const c = useColors();
  const { x, year, term, cls, grade } = ctx;
  const areas = grade?.areas || [];
  const [area, setArea] = useState('');
  useEffect(() => { setArea((a) => (areas.includes(a) ? a : areas[0] || '')); }, [cls, areas.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const sheet = useLoad(() => (area && year && term ? rpc('cbe_sheet', { p_class: cls, p_area: area, p_year: year, p_term: term }) : Promise.resolve(null)), [cls, area, year, term]);
  const d = sheet.data;
  const [strand, setStrand] = useState('');
  const [edits, setEdits] = useState({});     // `${adm}|${strand}` -> {level, comment}
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [note, setNote] = useState(null);
  useEffect(() => { setEdits({}); setStrand((s) => (d?.strands || []).some((x2) => x2.id === s) ? s : d?.strands?.[0]?.id || ''); }, [d]);
  const saved = useMemo(() => {
    const m = {};
    (d?.ratings || []).forEach((r) => { m[`${r.adm_no}|${r.strand_id}`] = r; });
    return m;
  }, [d]);
  const val = (adm) => { const k = `${adm}|${strand}`; return k in edits ? edits[k] : saved[k] || {}; };
  const set = (adm, patch) => setEdits((e) => ({ ...e, [`${adm}|${strand}`]: { ...val(adm), ...patch } }));
  const dirty = Object.keys(edits).length;
  const doneCount = (d?.students || []).filter((s) => (val(s.adm_no).level ?? null) != null).length;

  const save = async () => {
    setBusy('save'); setErr(''); setMsg('');
    try {
      const rows = Object.entries(edits).map(([k, v]) => { const [adm_no, strand_id] = k.split('|'); return { adm_no, strand_id, level: v.level ?? null, comment: v.comment ?? null }; });
      const r = await rpc('cbe_save', { p_class: cls, p_year: year, p_term: term, p_rows: rows });
      setMsg(`Saved ${r.saved} rating${r.saved === 1 ? '' : 's'}.`);
      await sheet.reload();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const addPhoto = async (adm, source) => {
    setBusy(`ph${adm}`); setErr('');
    try {
      if (edits[`${adm}|${strand}`]) throw new Error('Save the ratings first, then add the photo.');
      const sid = await rpc('current_school_id');
      const path = await uploadEvidence(`${sid}/${adm}`, source);
      if (path) { await rpc('cbe_add_evidence', { p_adm: adm, p_strand: strand, p_year: year, p_term: term, p_path: path }); setMsg('Photo added to the learner’s portfolio.'); await sheet.reload(); }
    } catch (e) { setErr(e.message); }
    setBusy('');
  };

  if (!areas.length) {
    return <InfoBanner tone="warning" style={{ marginTop: space.md }} message={x.can_manage
      ? `No strands for ${grade?.grade || cls} yet. Add them under Curriculum (paste from the KICD curriculum design).`
      : `The academic office has not set up the strands for ${grade?.grade || cls} yet.`} />;
  }
  const cur = (d?.strands || []).find((s) => s.id === strand);
  return (
    <View>
      <LabeledChips label="Learning area" options={areas} value={area} onChange={setArea} />
      <ErrorBanner message={err || sheet.error} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      {d?.released && <InfoBanner tone="info" message="Report cards for this class are published. Changes show on them straight away." />}
      {(d?.strands || []).length > 0 && (
        <LabeledChips label="Strand / sub-strand" value={strand} onChange={(v) => { if (dirty) { setErr('Save first, then change strand.'); return; } setStrand(v); }}
          options={d.strands.map((s) => ({ value: s.id, label: s.sub_strand ? `${s.strand} › ${s.sub_strand}` : s.strand }))} />
      )}
      {cur && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{cur.sub_strand ? `${cur.strand} › ${cur.sub_strand}` : cur.strand}</Text>
            <Badge label={`${doneCount}/${d.students.length} rated`} tone={doneCount === d.students.length ? 'success' : 'neutral'} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
            <Muted>Everyone not yet rated:</Muted>
            <LevelButtons small scale={d.scale} value={null} onChange={(lv) => lv && setEdits((e) => {
              const n = { ...e };
              d.students.forEach((s) => { const k = `${s.adm_no}|${strand}`; if ((k in n ? n[k] : saved[k] || {}).level == null) n[k] = { ...(saved[k] || {}), level: lv }; });
              return n;
            })} />
          </View>
          {d.students.map((s) => {
            const v = val(s.adm_no);
            const sv = saved[`${s.adm_no}|${strand}`];
            return (
              <View key={s.adm_no} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: c.border, marginTop: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[type.body, { color: c.text, flex: 1 }]} numberOfLines={1}>{s.name} <Text style={{ color: c.muted, fontSize: 12 }}>{s.adm_no}</Text></Text>
                  {!!sv?.evidence && <Badge label={`${sv.evidence} photo${sv.evidence === 1 ? '' : 's'}`} tone="info" icon="image-outline" />}
                  <Pressable onPress={() => setNote({ adm: s.adm_no, name: s.name, comment: v.comment || '' })} hitSlop={8} accessibilityLabel="Comment">
                    <Icon name={v.comment ? 'comment-text' : 'comment-outline'} size={20} color={v.comment ? c.primary : c.muted} />
                  </Pressable>
                  {Platform.OS !== 'web' && (
                    <Pressable onPress={() => addPhoto(s.adm_no, 'camera')} hitSlop={8} accessibilityLabel="Photo of work" disabled={busy === `ph${s.adm_no}`}>
                      <Icon name="camera-plus-outline" size={20} color={sv ? c.primary : c.muted} />
                    </Pressable>
                  )}
                  <Pressable onPress={() => addPhoto(s.adm_no, 'gallery')} hitSlop={8} accessibilityLabel="Attach a picture" disabled={busy === `ph${s.adm_no}`}>
                    <Icon name="image-plus" size={20} color={sv ? c.primary : c.muted} />
                  </Pressable>
                </View>
                <View style={{ marginTop: 6 }}><LevelButtons scale={d.scale} value={v.level ?? null} onChange={(lv) => set(s.adm_no, { level: lv })} /></View>
              </View>
            );
          })}
        </Card>
      )}
      <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
        <Button icon="content-save" label={dirty ? `Save ${dirty} change${dirty === 1 ? '' : 's'}` : 'Saved'} disabled={!dirty} loading={busy === 'save'} onPress={save} />
        {dirty > 0 && <Button tone="ghost" label="Undo" onPress={() => setEdits({})} />}
      </View>
      <Muted style={{ marginTop: space.sm }}>{d?.scale === 8 ? 'Junior school 8-level scale: EE1 (highest) … BE2.' : 'EE exceeding · ME meeting · AE approaching · BE below expectations.'} Photos go to the learner’s portfolio and show on the parent’s report.</Muted>
      <Sheet visible={!!note} title={note ? `Comment · ${note.name}` : ''} onClose={() => setNote(null)}
        footer={<Button label="Done" icon="check" onPress={() => { set(note.adm, { comment: note.comment }); setNote(null); }} />}>
        {note && <Field label="What the learner can do / next step" value={note.comment} onChangeText={(v) => setNote({ ...note, comment: v })} multiline autoFocus
          placeholder="e.g. Reads 3-letter words fluently; practise blending longer words." />}
      </Sheet>
    </View>
  );
}

// ── Competencies & values ──────────────────────────────────────────────────────────────────────
function Competencies({ ctx }) {
  const c = useColors();
  const { year, term, cls } = ctx;
  const s = useLoad(() => (year && term ? rpc('cbe_competency_sheet', { p_class: cls, p_year: year, p_term: term }) : Promise.resolve(null)), [cls, year, term]);
  const d = s.data;
  const items = [...COMPETENCIES.map(([k, l]) => ({ value: `c:${k}`, label: l })), ...VALUES.map(([k, l]) => ({ value: `v:${k}`, label: l })),
    ...(d?.can_comment ? [{ value: 'comments', label: 'Comments' }] : [])];
  const [item, setItem] = useState('c:communication');
  const [rows, setRows] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => { const m = {}; (d?.rows || []).forEach((r) => { m[r.adm_no] = { ...r, ratings: { ...r.ratings }, values: { ...r.values } }; }); setRows(m); }, [d]);
  const [kind, key] = item.split(':');
  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    try {
      await rpc('cbe_save_competencies', { p_class: cls, p_year: year, p_term: term,
        p_rows: Object.values(rows).map((r) => ({ adm_no: r.adm_no, ratings: r.ratings, values: r.values, teacher_comment: r.teacher_comment,
          ...(d?.can_head_comment ? { head_comment: r.head_comment } : {}) })) });
      setMsg('Saved.'); s.reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (d && !d.can_comment) return <InfoBanner style={{ marginTop: space.md }} message={`Competencies, values and comments for ${cls} are done by its class teacher or the academic office.`} />;
  return (
    <View>
      <ErrorBanner message={err || s.error} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <LabeledChips label="Rate" options={items} value={item} onChange={setItem} />
      <Card>
        {Object.values(rows).map((r) => (
          <View key={r.adm_no} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: c.border }}>
            <Text style={[type.body, { color: c.text }]}>{r.name}</Text>
            {item === 'comments' ? (<>
              <Field label="Class teacher" value={r.teacher_comment || ''} multiline onChangeText={(v) => setRows((m) => ({ ...m, [r.adm_no]: { ...r, teacher_comment: v } }))} />
              {d?.can_head_comment && <Field label="Head teacher" value={r.head_comment || ''} multiline onChangeText={(v) => setRows((m) => ({ ...m, [r.adm_no]: { ...r, head_comment: v } }))} />}
            </>) : (
              <View style={{ marginTop: 6 }}>
                <LevelButtons scale={4} value={(kind === 'c' ? r.ratings : r.values)[key] ?? null}
                  onChange={(lv) => setRows((m) => {
                    const cur = { ...m[r.adm_no] };
                    const bag = { ...(kind === 'c' ? cur.ratings : cur.values) };
                    if (lv == null) delete bag[key]; else bag[key] = lv;
                    if (kind === 'c') cur.ratings = bag; else cur.values = bag;
                    return { ...m, [r.adm_no]: cur };
                  })} />
              </View>
            )}
          </View>
        ))}
      </Card>
      <Button icon="content-save" label="Save" loading={busy} onPress={save} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
    </View>
  );
}

// ── Report cards: print, publish to parents, class analysis ────────────────────────────────────
function Reports({ ctx }) {
  const c = useColors();
  const { x, year, term, cls, grade } = ctx;
  const an = useLoad(() => (year && term ? rpc('cbe_analysis', { p_class: cls, p_year: year, p_term: term }) : Promise.resolve(null)), [cls, year, term]);
  const released = (grade?.released || []).includes(cls) && year === x.academic_year && term === x.term;
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [pub, setPub] = useState(null);
  const print = async () => {
    setBusy('print'); setErr('');
    try {
      const reports = await rpc('cbe_class_reports', { p_class: cls, p_year: year, p_term: term });
      if (!reports?.length) throw new Error('No learners in this class.');
      await printHtml(cbeReportCardsHtml(reports), `cbe-reports-${cls}-${term}-${year}`.replace(/\s+/g, '-'));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const release = async (publish) => {
    setBusy('pub'); setErr(''); setMsg('');
    try {
      await rpc('cbe_release', { p_class: cls, p_year: year, p_term: term, p_publish: publish, p_closing: pub?.closing || null, p_next: pub?.next || null });
      setMsg(publish ? `Published. Families of ${cls} have been told the report card is in the app.` : 'Withdrawn. Families can no longer see it.');
      setPub(null); ctx.reload();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const levels = levelsFor(an.data?.scale);
  return (
    <View>
      <ErrorBanner message={err} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
        <Button icon="printer" label="Print / PDF all report cards" loading={busy === 'print'} onPress={print} />
        {x.can_manage && (released
          ? <Button tone="secondary" icon="eye-off-outline" label="Withdraw from parents" loading={busy === 'pub'} onPress={() => release(false)} />
          : <Button tone="success" icon="send" label="Publish to parents" onPress={() => setPub({ closing: '', next: '' })} />)}
      </View>
      {released && <Muted style={{ marginTop: 6 }}>Published: families see it under menu → Report cards.</Muted>}
      <SectionTitle>{cls} · {term} {year}: learners at each level</SectionTitle>
      <ErrorBanner message={an.error} />
      <DataTable rows={(an.data?.areas || []).map((a) => ({ ...a, id: a.learning_area }))} empty="No ratings yet"
        columns={[
          { key: 'learning_area', label: 'Learning area', flex: 2 },
          { key: 'mean', label: 'Mean', render: (a) => `${a.mean ?? '—'} ${a.label?.code ? `(${a.label.code})` : ''}` },
          ...levels.map((l) => ({ key: l.code, label: l.code, render: (a) => String(a.levels?.[l.code] || 0) })),
          { key: 'learners', label: 'Learners' },
        ]} />
      <Sheet visible={!!pub} title={`Publish ${cls} report cards`} subtitle={`${term} ${year}`} onClose={() => setPub(null)}
        footer={<Button label="Publish" icon="send" loading={busy === 'pub'} onPress={() => release(true)} />}>
        {pub && (<>
          <Field label="School closed on (optional)" value={pub.closing} onChangeText={(v) => setPub({ ...pub, closing: v })} placeholder="YYYY-MM-DD" />
          <Field label="Next term opens (optional)" value={pub.next} onChangeText={(v) => setPub({ ...pub, next: v })} placeholder="YYYY-MM-DD" />
          <Muted style={{ color: c.muted }}>Families get an app notice. They see strands, levels, comments, competencies, values, attendance and the work photos.</Muted>
        </>)}
      </Sheet>
    </View>
  );
}

// ── Learners: KEMIS details and export ─────────────────────────────────────────────────────────
function Learners({ ctx }) {
  const c = useColors();
  const { x, year, term, cls } = ctx;
  const list = useLoad(() => rpc('kemis_learners', { p_class: cls || null }), [cls]);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => setEdits({}), [list.data]);
  const rows = list.data || [];
  const v = (r, k) => (edits[r.adm_no] && k in edits[r.adm_no] ? edits[r.adm_no][k] : r[k] ?? '');
  const set = (r, k, val) => setEdits((e) => ({ ...e, [r.adm_no]: { ...(e[r.adm_no] || {}), [k]: val } }));
  const missing = rows.filter((r) => (r.missing || []).length).length;
  const save = async () => {
    setBusy('save'); setErr(''); setMsg('');
    try {
      const res = await rpc('kemis_save_learners', { p_rows: Object.entries(edits).map(([adm_no, e]) => ({ adm_no, ...e })) });
      setMsg(`Saved ${res.saved}.`);
      if (res.problems?.length) setErr(res.problems.map((p) => `${p.adm_no}: ${p.error}`).join('\n'));
      list.reload();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const exportKemis = async () => {
    setBusy('exp'); setErr('');
    try {
      const d = await rpc('kemis_export', { p_class: cls || null, p_year: year, p_term: term });
      if (!d.rows?.length) throw new Error('No ratings for this term yet.');
      await exportTable(`kemis-${cls || 'all'}-${d.term}-${d.academic_year}`.replace(/\s+/g, '-'),
        ['UPI', 'Assessment no.', 'Adm no.', 'Name', 'Gender', 'Date of birth', 'Birth cert no.', 'Grade', 'Class', 'Learning area', 'Level', 'Code', 'Average'],
        d.rows.map((r) => [r.upi, r.assessment_no, r.adm_no, r.name, r.gender, r.date_of_birth, r.birth_cert_no, r.grade, r.class, r.learning_area, r.level, r.code, r.average]));
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const dirty = Object.keys(edits).length;
  return (
    <View>
      <ErrorBanner message={err || list.error} />
      {!!msg && <InfoBanner tone="success" message={msg} />}
      {missing > 0 && <InfoBanner tone="warning" message={`${missing} learner${missing === 1 ? '' : 's'} missing details KEMIS needs (gender, date of birth, UPI, birth certificate).`} />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: space.sm }}>
        <Button icon="content-save" label={dirty ? `Save ${dirty}` : 'Saved'} disabled={!dirty} loading={busy === 'save'} onPress={save} />
        <Button tone="secondary" icon="microsoft-excel" label="Export KEMIS sheet" loading={busy === 'exp'} onPress={exportKemis} />
        <Button tone="secondary" icon="table-arrow-down" label="Learner list"
          onPress={() => exportTable(`learners-${cls || 'all'}`, ['Adm no.', 'Name', 'Class', 'Gender', 'Date of birth', 'UPI', 'Birth cert no.', 'Assessment no.'],
            rows.map((r) => [r.adm_no, r.name, r.class, r.gender, r.date_of_birth, r.upi, r.birth_cert_no, r.assessment_no])).catch((e) => setErr(e.message))} />
      </View>
      {rows.map((r) => (
        <Card key={r.adm_no} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{r.name} <Text style={{ color: c.muted, fontSize: 12 }}>{r.adm_no} · {r.class}</Text></Text>
            {(r.missing || []).length > 0 && !edits[r.adm_no] && <Badge label={`missing ${r.missing.length}`} tone="warning" />}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6, alignItems: 'flex-end' }}>
            <Chips options={[{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }]} value={v(r, 'gender')} onChange={(g) => set(r, 'gender', g)} />
            <Field label="Date of birth" value={String(v(r, 'date_of_birth') || '')} onChangeText={(t) => set(r, 'date_of_birth', t)} placeholder="YYYY-MM-DD" style={{ width: 130, marginBottom: 0 }} />
            <Field label="UPI" value={v(r, 'upi')} onChangeText={(t) => set(r, 'upi', t.toUpperCase())} autoCapitalize="characters" style={{ width: 130, marginBottom: 0 }} />
            <Field label="Birth cert. no." value={v(r, 'birth_cert_no')} onChangeText={(t) => set(r, 'birth_cert_no', t)} style={{ width: 140, marginBottom: 0 }} />
            <Field label="Assessment no." value={v(r, 'assessment_no')} onChangeText={(t) => set(r, 'assessment_no', t.toUpperCase())} autoCapitalize="characters" style={{ width: 140, marginBottom: 0 }} />
          </View>
        </Card>
      ))}
      <Muted style={{ marginTop: space.md }}>The export lists each learner’s level per learning area for {term} {year}, with UPI and assessment number, ready to copy into the KEMIS / KNEC template.</Muted>
    </View>
  );
}

// ── Curriculum: strands per grade and learning area ─────────────────────────────────────────────
function Curriculum({ ctx }) {
  const c = useColors();
  const { x } = ctx;
  const grades = (x.grades || []).map((g) => g.grade);
  const [grade, setGrade] = useState(grades[0] || '');
  const cur = useLoad(() => (grade ? rpc('cbe_curriculum', { p_grade: grade }) : Promise.resolve([])), [grade]);
  const [add, setAdd] = useState(null);
  const [copy, setCopy] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const run = async (key, fn) => { setBusy(key); setErr(''); try { await fn(); } catch (e) { setErr(e.message); } setBusy(''); };
  const subjects = x.subjects || [];
  return (
    <View>
      <LabeledChips label="Grade" options={grades} value={grade} onChange={setGrade} />
      <ErrorBanner message={err || cur.error} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button small icon="plus" label="Add strands" onPress={() => setAdd({ area: '', lines: '' })} disabled={!grade} />
        <Button small tone="secondary" icon="content-copy" label="Copy from another grade" onPress={() => setCopy({ from: grades.find((g) => g !== grade) || '' })} disabled={grades.length < 2} />
      </View>
      {(cur.data || []).map((a) => (
        <Card key={a.learning_area} style={{ marginTop: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{a.learning_area}</Text>
            <Button small tone="ghost" icon="plus" label="Add" onPress={() => setAdd({ area: a.learning_area, lines: '' })} />
          </View>
          {a.strands.map((s) => (
            <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4, borderTopWidth: 1, borderTopColor: c.border }}>
              <Text style={[type.body, { color: c.text, flex: 1 }]}>{s.strand}{s.sub_strand ? <Text style={{ color: c.muted }}> › {s.sub_strand}</Text> : null}</Text>
              {s.rated > 0 && <Muted style={{ fontSize: 11, marginRight: 6 }}>{s.rated} rated</Muted>}
              <Pressable hitSlop={8} accessibilityLabel="Delete" onPress={() => run(`del${s.id}`, async () => {
                cur.setData(await rpc('cbe_edit_strand', { p_id: s.id, p: { delete: true, force: s.rated > 0 } }));
              })}><Icon name="delete-outline" size={20} color={c.danger} /></Pressable>
            </View>
          ))}
        </Card>
      ))}
      {grade && !cur.loading && !(cur.data || []).length && <EmptyState icon="book-open-variant" title={`No strands for ${grade}`} message="Add each learning area’s strands and sub-strands from the KICD curriculum design. Teachers then rate learners against them." />}

      <Sheet visible={!!add} title={`Add strands · ${grade}`} onClose={() => setAdd(null)}
        footer={<Button label="Add" icon="check" loading={busy === 'add'} disabled={!add?.area.trim() || !add?.lines.trim()}
          onPress={() => run('add', async () => { const r = await rpc('cbe_add_strands', { p_grade: grade, p_area: add.area, p_lines: add.lines }); cur.setData(r.curriculum); setAdd(null); ctx.reload(); })} />}>
        {add && (<>
          <Field label="Learning area" value={add.area} onChangeText={(v) => setAdd({ ...add, area: v })} placeholder="e.g. Mathematics" />
          {subjects.length > 0 && <Chips options={subjects.slice(0, 24)} value={add.area} onChange={(v) => setAdd({ ...add, area: v })} style={{ marginBottom: space.sm }} />}
          <Field label="Strands (one per line)" value={add.lines} onChangeText={(v) => setAdd({ ...add, lines: v })} multiline
            placeholder={'Numbers > Whole numbers\nNumbers > Fractions\nMeasurement\n- Length\n- Mass'} style={{ minHeight: 140 }} />
          <Muted>Write “Strand &gt; Sub-strand”, or a strand then its sub-strands on lines starting with “-”. Numbering like “1.2” is removed.</Muted>
        </>)}
      </Sheet>
      <Sheet visible={!!copy} title={`Copy strands into ${grade}`} onClose={() => setCopy(null)}
        footer={<Button label="Copy" icon="content-copy" loading={busy === 'copy'} disabled={!copy?.from}
          onPress={() => run('copy', async () => { const r = await rpc('cbe_copy_grade', { p_from: copy.from, p_to: grade }); cur.setData(r.curriculum); setCopy(null); ctx.reload(); })} />}>
        {copy && <LabeledChips label="From grade" options={grades.filter((g) => g !== grade)} value={copy.from} onChange={(v) => setCopy({ from: v })} />}
        <Muted>Useful for streams that share strands. Existing strands are kept.</Muted>
      </Sheet>
    </View>
  );
}

// ── Family: published report cards ──────────────────────────────────────────────────────────────
export function ParentReportCards() {
  const c = useColors();
  const list = useLoad(() => rpc('my_cbe_reports'), []);
  const [open, setOpen] = useState(null);
  const rep = useLoad(async () => {
    if (!open) return null;
    const adm = (await supabase.auth.getSession()).data.session?.user?.user_metadata?.adm_no;   // the active child
    return rpc('cbe_report', { p_adm: adm, p_year: open.academic_year, p_term: open.term });
  }, [open?.term, open?.academic_year]);
  const [photos, setPhotos] = useState([]);
  const [err, setErr] = useState('');
  const r = rep.data;
  useEffect(() => {
    let on = true;
    setPhotos([]);
    if (!r?.student) return undefined;
    rpc('cbe_evidence', { p_adm: r.student.adm_no, p_year: r.academic_year, p_term: r.term }).then(async (list2) => {
      const out = [];
      for (const e of (list2 || []).slice(0, 30)) {
        const { data } = await supabase.storage.from('cbe-evidence').createSignedUrl(e.path, 3600);
        if (data?.signedUrl) out.push({ ...e, url: data.signedUrl });
      }
      if (on) setPhotos(out);
    }).catch(() => {});
    return () => { on = false; };
  }, [r?.student?.adm_no, r?.term, r?.academic_year]);
  return (
    <FinPage title="Report cards" subtitle="Competency-based report cards from the school." loading={list.data === undefined} error={list.error} refreshing={list.refreshing} onRefresh={list.refresh}>
      {!list.loading && !(list.data || []).length && <EmptyState icon="file-document-outline" title="No report card yet" message="It appears here when the school publishes it." />}
      <Chips options={(list.data || []).map((x2) => ({ value: `${x2.term}|${x2.academic_year}`, label: `${x2.term} ${x2.academic_year}` }))}
        value={open ? `${open.term}|${open.academic_year}` : ''} onChange={(v) => { const [term, academic_year] = v.split('|'); setOpen({ term, academic_year }); }} style={{ marginTop: space.sm }} />
      <ErrorBanner message={err || rep.error} />
      {r && (
        <>
          <Button icon="file-pdf-box" label="Download / print" tone="secondary" style={{ alignSelf: 'flex-start', marginTop: space.sm }}
            onPress={() => printHtml(cbeReportCardsHtml([r]), `report-${r.student.adm_no}-${r.term}`.replace(/\s+/g, '-')).catch((e) => setErr(e.message))} />
          {(r.areas || []).map((a) => (
            <Card key={a.learning_area} style={{ marginTop: space.sm }}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{a.learning_area}</Text>
                {a.label && <Badge label={`${a.label.code} · ${a.label.name}`} tone={a.average >= (r.scale === 8 ? 5 : 3) ? 'success' : 'warning'} />}
              </View>
              {a.strands.map((s, i) => (
                <View key={i} style={{ paddingVertical: 4, borderTopWidth: 1, borderTopColor: c.border, marginTop: 4 }}>
                  <View style={{ flexDirection: 'row' }}>
                    <Text style={[type.body, { color: c.text, flex: 1 }]}>{s.sub_strand || s.strand}</Text>
                    <Text style={[type.label, { color: c.text }]}>{s.label?.code}</Text>
                  </View>
                  {!!s.comment && <Muted style={{ fontSize: 12 }}>{s.comment}</Muted>}
                </View>
              ))}
            </Card>
          ))}
          {r.competencies && (
            <Card style={{ marginTop: space.sm }}>
              <Text style={[type.bodyStrong, { color: c.text }]}>Core competencies and values</Text>
              {[...COMPETENCIES.map(([k, l]) => [l, r.competencies.ratings?.[k]]), ...VALUES.map(([k, l]) => [l, r.competencies.values?.[k]])]
                .filter(([, lv]) => lv).map(([l, lv]) => (
                  <View key={l} style={{ flexDirection: 'row', paddingVertical: 2 }}><Text style={[type.body, { color: c.text, flex: 1 }]}>{l}</Text>
                    <Text style={[type.label, { color: c.text }]}>{LEVELS4.find((x2) => x2.value === lv)?.code}</Text></View>
                ))}
              {!!r.competencies.teacher_comment && <Muted style={{ marginTop: 6 }}>Class teacher: {r.competencies.teacher_comment}</Muted>}
              {!!r.competencies.head_comment && <Muted>Head teacher: {r.competencies.head_comment}</Muted>}
            </Card>
          )}
          {r.attendance?.days > 0 && <Muted style={{ marginTop: space.sm }}>Attendance: present {r.attendance.present} of {r.attendance.days} days.</Muted>}
          {photos.length > 0 && (
            <>
              <SectionTitle>Work samples</SectionTitle>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {photos.map((p) => (
                  <View key={p.path} style={{ width: 150 }}>
                    <Image source={{ uri: p.url }} style={{ width: 150, height: 150, borderRadius: 8, backgroundColor: c.border }} resizeMode="cover" />
                    <Muted style={{ fontSize: 11 }} numberOfLines={2}>{p.learning_area} · {p.sub_strand || p.strand}</Muted>
                  </View>
                ))}
              </View>
            </>
          )}
          {r.next_opening && <Muted style={{ marginTop: space.sm }}>Next term opens {fmtDate(r.next_opening)}.</Muted>}
        </>
      )}
    </FinPage>
  );
}

