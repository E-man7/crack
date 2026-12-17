// Library: issue / return desk (type or scan the accession number), catalogue with copies and printable
// QR labels, class textbook sets, borrower lookup, overdue books, fines, settings. Plus the parent's view.
import React, { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, StatTile } from '../ui/kit';
import { DataTable, FinPage, LabeledChips, Sheet } from '../finance/ui';
import { classesOf, formatKes, loadRoster, loadSchoolDoc, useLoad } from '../finance/lib';
import { libraryLabelsHtml, printHtml, reportHtml } from '../finance/docs';
import { HubTile, Segments } from './ui';
import { rpc } from './lib';

export const BOOK_CATEGORIES = [
  { value: 'textbook', label: 'Textbook' }, { value: 'revision', label: 'Revision' }, { value: 'reader', label: 'Class reader' },
  { value: 'fiction', label: 'Fiction' }, { value: 'reference', label: 'Reference' }, { value: 'teacher_guide', label: 'Teacher’s guide' },
  { value: 'magazine', label: 'Magazine' }, { value: 'other', label: 'Other' },
];
const CAT_LABEL = Object.fromEntries(BOOK_CATEGORIES.map((x) => [x.value, x.label]));
const COPY_TONE = { available: 'success', on_loan: 'info', lost: 'danger', damaged: 'warning', withdrawn: 'neutral' };
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const clean = (v) => String(v || '').trim().replace(/^adm:/i, '');

export default function LibraryHome({ navigation }) {
  const c = useColors();
  const d = useLoad(() => rpc('library_dashboard'), []);
  const [mode, setMode] = useState('issue');
  const [acc, setAcc] = useState('');
  const [who, setWho] = useState('');
  const [cond, setCond] = useState('good');
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [settings, setSettings] = useState(false);
  const x = d.data || {};
  const can = !!x.can_manage;

  const run = async (key, fn) => {
    setBusy(key); setErr(''); setMsg('');
    try { setMsg(await fn()); d.refresh(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const issue = () => run('desk', async () => {
    const r = await rpc('issue_book', { p_accession: clean(acc), p_borrower: clean(who) });
    setAcc('');
    return `Issued “${r.title}” (${r.accession_no}) to ${r.borrower}${r.class ? `, ${r.class}` : ''}. Due ${fmtDay(r.due_on)}.`;
  });
  const ret = () => run('desk', async () => {
    const r = await rpc('return_book', { p_accession: clean(acc), p_condition: cond, p_lost: lost });
    setAcc(''); setLost(false); setCond('good');
    const owed = Number(r.fine) + Number(r.charge);
    return `Returned “${r.title}” from ${r.borrower}.${r.days_late ? ` ${r.days_late} days late.` : ''}${owed ? ` Owes ${formatKes(owed)}${r.fine_status === 'charged' ? ' (added to the fee account)' : ''}.` : ''}${r.charge_error ? ` Fee account not updated: ${r.charge_error}` : ''}`;
  });

  return (
    <FinPage title="Library" subtitle="Issue and return books, class textbook sets, overdue books and fines."
      refreshing={d.refreshing} onRefresh={d.refresh} error={d.error} loading={d.data === undefined}
      actions={can ? <Button small tone="secondary" icon="cog-outline" label="Settings" onPress={() => setSettings(true)} /> : null}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginTop: space.sm }}>
        <StatTile label={`Titles (${x.copies || 0} copies)`} value={String(x.titles || 0)} icon="bookshelf" tone="primary" />
        <StatTile label="Out on loan" value={String(x.on_loan || 0)} icon="book-arrow-right-outline" tone="info" />
        <StatTile label="Overdue" value={String(x.overdue_count || 0)} icon="book-clock-outline" tone={x.overdue_count ? 'danger' : 'success'} />
        <StatTile label="Lost / damaged" value={String(x.lost || 0)} icon="book-remove-outline" tone="warning" />
        <StatTile label="Fines unpaid" value={formatKes(x.fines_pending)} icon="cash-clock" tone="warning" />
      </View>

      {can ? (
        <Card style={{ marginTop: space.md }}>
          <Segments value={mode} onChange={(v) => { setMode(v); setMsg(''); setErr(''); }} options={[{ value: 'issue', label: 'Issue', icon: 'book-arrow-right-outline' }, { value: 'return', label: 'Return', icon: 'book-arrow-left-outline' }]} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: space.md }}>
            <Field label="Accession no. (type or scan label)" value={acc} onChangeText={setAcc} autoCapitalize="characters" style={{ flex: 1 }}
              onSubmitEditing={mode === 'return' ? ret : undefined} returnKeyType={mode === 'return' ? 'go' : 'next'} placeholder="LB000123" />
            {mode === 'issue' && (
              <Field label="Borrower: admission or TSC no." value={who} onChangeText={setWho} autoCapitalize="characters" style={{ flex: 1 }}
                onSubmitEditing={issue} returnKeyType="go" placeholder="HC0012" />
            )}
          </View>
          {mode === 'return' && (
            <>
              <LabeledChips label="Condition" value={cond} onChange={setCond}
                options={[{ value: 'good', label: 'Good' }, { value: 'fair', label: 'Fair' }, { value: 'poor', label: 'Poor' }, { value: 'damaged', label: 'Damaged (charge)' }]} />
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
                <Switch value={lost} onValueChange={setLost} />
                <Text style={[type.body, { color: c.text, marginLeft: 8 }]}>Book is lost (borrower is charged its price)</Text>
              </View>
            </>
          )}
          <ErrorBanner message={err} />
          {!!msg && <InfoBanner tone="success" message={msg} />}
          <Button label={mode === 'issue' ? 'Issue book' : lost ? 'Record as lost' : 'Return book'} icon="check" loading={busy === 'desk'}
            disabled={!acc.trim() || (mode === 'issue' && !who.trim())} onPress={mode === 'issue' ? issue : ret} style={{ marginTop: space.sm }} />
        </Card>
      ) : <InfoBanner message="Only the Librarian or school leaders can issue and return books. You can search the catalogue." style={{ marginTop: space.md }} />}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
        <HubTile icon="bookshelf" label="Catalogue" hint="Search, add books and copies, print QR labels" onPress={() => navigation.navigate('SchLibCatalogue')} />
        {can && <HubTile icon="google-classroom" label="Class textbook sets" hint="Give one copy to every student in a class in one go" onPress={() => navigation.navigate('SchLibClassSet')} />}
        <HubTile icon="account-search-outline" label="Borrower" hint="What a student or teacher has out, and their history" onPress={() => navigation.navigate('SchLibBorrower')} />
      </View>

      {(x.overdue || []).length > 0 && (
        <>
          <SectionTitle right={<Button small tone="ghost" icon="printer" label="Print" onPress={async () => printHtml(reportHtml({ title: 'Overdue library books', school: await loadSchoolDoc(),
            columns: ['Borrower', 'Class', 'Book', 'Accession', 'Due', 'Days late'], rows: x.overdue.map((o) => [o.borrower_name, o.class || 'Staff', o.title, o.accession_no, fmtDay(o.due_on), String(o.days)]) }), 'overdue-books')} />}>
            Overdue
          </SectionTitle>
          <DataTable rows={x.overdue} keyField="id" columns={[
            { key: 'borrower_name', label: 'Borrower', flex: 2, render: (o) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{o.borrower_name}</Text><Muted style={{ fontSize: 12 }}>{o.class || 'Staff'} · {o.adm_no || o.tsc_number}</Muted></View>) },
            { key: 'title', label: 'Book', flex: 2, render: (o) => `${o.title} (${o.accession_no})` },
            { key: 'days', label: 'Late', render: (o) => <Badge label={`${o.days} days`} tone={o.days > 14 ? 'danger' : 'warning'} /> },
            ...(can ? [{ key: 'renew', label: '', render: (o) => <Button small tone="ghost" label="Renew" loading={busy === o.id}
              onPress={() => run(o.id, async () => `Renewed to ${fmtDay(await rpc('renew_loan', { p_loan: o.id }))}.`)} /> }] : []),
          ]} />
        </>
      )}
      {(x.fines || []).length > 0 && (
        <>
          <SectionTitle>Unpaid fines and charges</SectionTitle>
          <DataTable rows={x.fines} keyField="id" columns={[
            { key: 'borrower_name', label: 'Borrower', flex: 2, render: (f) => `${f.borrower_name}${f.class ? ` (${f.class})` : ''}` },
            { key: 'title', label: 'Book', flex: 2, render: (f) => `${f.title}${f.lost ? ' · lost' : ''}` },
            { key: 'fine', label: 'Amount', render: (f) => formatKes(f.fine) },
            ...(can ? [{ key: 'act', label: '', render: (f) => (<View style={{ flexDirection: 'row' }}>
              <Button small tone="ghost" label="Paid" onPress={() => run(f.id, async () => { await rpc('settle_fine', { p_loan: f.id, p_action: 'paid' }); return 'Marked paid.'; })} />
              <Button small tone="ghost" label="Waive" onPress={() => run(f.id, async () => { await rpc('settle_fine', { p_loan: f.id, p_action: 'waived' }); return 'Waived.'; })} /></View>) }] : []),
          ]} />
        </>
      )}
      {(x.textbooks || []).length > 0 && (
        <>
          <SectionTitle>Textbooks per student, by class</SectionTitle>
          <DataTable rows={x.textbooks} keyField="class" columns={[
            { key: 'class', label: 'Class' }, { key: 'students', label: 'Students' }, { key: 'books_out', label: 'Textbooks out' },
            { key: 'per_student', label: 'Per student', render: (t) => (t.per_student == null ? '—' : String(t.per_student)) },
          ]} />
        </>
      )}
      {(x.popular || []).length > 0 && (
        <>
          <SectionTitle>Most borrowed (90 days)</SectionTitle>
          {x.popular.map((p) => <Muted key={p.title}>{p.loans} × {p.title}</Muted>)}
        </>
      )}
      <SettingsSheet visible={settings} value={x.settings} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); d.refresh(); }} />
    </FinPage>
  );
}

function SettingsSheet({ visible, value, onClose, onSaved }) {
  const c = useColors();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  React.useEffect(() => { if (visible && value) setS({ ...value }); }, [visible, value]);
  if (!visible || !s) return null;
  const num = (k) => ({ value: String(s[k] ?? ''), onChangeText: (v) => setS({ ...s, [k]: v.replace(/[^\d.]/g, '') }), keyboardType: 'decimal-pad' });
  const sw = (k, label) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
      <Switch value={!!s[k]} onValueChange={(v) => setS({ ...s, [k]: v })} />
      <Text style={[type.body, { color: c.text, marginLeft: 8, flex: 1 }]}>{label}</Text>
    </View>
  );
  const save = async () => {
    setBusy(true); setErr('');
    try { await rpc('save_library_settings', { p: s }); onSaved(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title="Library settings" onClose={onClose} footer={<Button label="Save" onPress={save} loading={busy} />}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Loan days (books)" {...num('loan_days')} style={{ flex: 1 }} />
        <Field label="Loan days (textbooks)" {...num('textbook_days')} style={{ flex: 1 }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Max books per student" {...num('max_student_loans')} style={{ flex: 1 }} />
        <Field label="Max books per teacher" {...num('max_staff_loans')} style={{ flex: 1 }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Fine per late day (KES, 0 = none)" {...num('fine_per_day')} style={{ flex: 1 }} />
        <Field label="Fine limit per book (KES)" {...num('fine_cap')} style={{ flex: 1 }} />
      </View>
      {sw('charge_to_fees', 'Put fines and lost / damaged books on the fee account')}
      {sw('block_if_overdue', 'Don’t issue to anyone with an overdue book')}
      {sw('overdue_reminders', 'Remind families about overdue books (every 3 days)')}
      <Field label="Label prefix" value={s.label_prefix} onChangeText={(v) => setS({ ...s, label_prefix: v.toUpperCase() })} maxLength={4} />
      <ErrorBanner message={err} />
    </Sheet>
  );
}

export function LibCatalogue() {
  const c = useColors();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState({ q: '', cat: '' });
  const list = useLoad(() => rpc('library_catalogue', { p_q: search.q || null, p_category: search.cat || null }), [search.q, search.cat]);
  const dash = useLoad(() => rpc('library_dashboard').catch(() => ({})), []);
  const [edit, setEdit] = useState(null);
  const [book, setBook] = useState(null);
  const can = !!dash.data?.can_manage;
  return (
    <FinPage title="Catalogue" subtitle="Every title, its copies and where they are." refreshing={list.refreshing} onRefresh={list.refresh} error={list.error}
      actions={can ? <Button icon="plus" label="Add book" onPress={() => setEdit({ category: 'textbook', copies: '1' })} /> : null}>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.md }}>
        <Field label="Search title, author, subject, ISBN or accession no." value={q} onChangeText={setQ} style={{ flex: 1 }}
          onSubmitEditing={() => setSearch({ q, cat })} returnKeyType="search" />
        <Button icon="magnify" label="Search" onPress={() => setSearch({ q, cat })} style={{ marginBottom: space.md }} />
      </View>
      <LabeledChips label="Type" value={cat} onChange={(v) => { setCat(v); setSearch({ q, cat: v }); }} options={[{ value: '', label: 'All' }, ...BOOK_CATEGORIES]} />
      <DataTable rows={list.data || []} keyField="id" onRowPress={setBook}
        empty={{ title: 'No books yet', message: can ? 'Tap “Add book” to start the catalogue.' : 'The library has not added books yet.' }} columns={[
          { key: 'title', label: 'Title', flex: 3, render: (b) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{b.title}</Text>
            <Muted style={{ fontSize: 12 }}>{[b.author, b.subject, b.level, b.publisher].filter(Boolean).join(' · ')}</Muted></View>) },
          { key: 'category', label: 'Type', render: (b) => CAT_LABEL[b.category] },
          { key: 'available', label: 'In', render: (b) => <Badge label={`${b.available}/${b.copies}`} tone={b.available ? 'success' : 'warning'} /> },
          { key: 'shelf', label: 'Shelf', render: (b) => b.shelf || '—' },
        ]} />
      <BookEditor value={edit} onClose={() => setEdit(null)} onSaved={(r) => { setEdit(null); list.refresh(); if (r?.accessions?.length) setBook({ ...r.book, _new: r.accessions }); }} />
      <BookSheet book={book} can={can} onClose={() => setBook(null)} onEdit={(b) => { setBook(null); setEdit(b); }} onChanged={list.refresh} />
    </FinPage>
  );
}

function BookEditor({ value, onClose, onSaved }) {
  const [b, setB] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  React.useEffect(() => { setB(value ? { ...value, price: value.price ? String(value.price) : '' } : null); setErr(''); }, [value]);
  if (!b) return null;
  const set = (k) => (v) => setB({ ...b, [k]: v });
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const own = (b.own_labels || '').split(/[\s,]+/).filter(Boolean);
      const r = await rpc('save_book', { p: b, p_copies: own.length ? 0 : Number(b.copies) || 0, p_accessions: own.length ? own : null });
      onSaved({ ...r, book: { ...b, id: r.id, price: Number(b.price) || 0 } });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Sheet visible title={b.id ? 'Edit book' : 'Add book'} onClose={onClose} footer={<Button label="Save" icon="check" onPress={save} loading={busy} disabled={!String(b.title || '').trim()} />}>
      <Field label="Title" value={b.title || ''} onChangeText={set('title')} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Author" value={b.author || ''} onChangeText={set('author')} style={{ flex: 1 }} />
        <Field label="Publisher" value={b.publisher || ''} onChangeText={set('publisher')} style={{ flex: 1 }} />
      </View>
      <LabeledChips label="Type" value={b.category} onChange={set('category')} options={BOOK_CATEGORIES} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="Subject" value={b.subject || ''} onChangeText={set('subject')} style={{ flex: 1 }} />
        <Field label="Grade / form" value={b.level || ''} onChangeText={set('level')} style={{ flex: 1 }} placeholder="Grade 7" />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field label="ISBN" value={b.isbn || ''} onChangeText={set('isbn')} style={{ flex: 1 }} />
        <Field label="Shelf" value={b.shelf || ''} onChangeText={set('shelf')} style={{ flex: 1 }} />
        <Field label="Price (KES)" value={b.price} onChangeText={(v) => set('price')(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" style={{ flex: 1 }} />
      </View>
      <Muted style={{ marginBottom: space.sm }}>The price is what a student is charged for a lost or damaged copy.</Muted>
      {!b.id && (
        <>
          <Field label="How many copies? (labels are numbered for you)" value={String(b.copies || '')} onChangeText={(v) => set('copies')(v.replace(/\D/g, ''))} keyboardType="number-pad" />
          <Field label="…or the accession numbers already on the books" value={b.own_labels || ''} onChangeText={set('own_labels')} multiline placeholder="e.g. 1021, 1022, 1023" />
          <Field label="Source (optional)" value={b.source || ''} onChangeText={set('source')} placeholder="Purchased, donated, government supply" />
        </>
      )}
      <ErrorBanner message={err} />
    </Sheet>
  );
}

function BookSheet({ book, can, onClose, onEdit, onChanged }) {
  const c = useColors();
  const copies = useLoad(() => (book ? rpc('book_copies', { p_book: book.id }) : Promise.resolve([])), [book?.id]);
  const [n, setN] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (!book) return null;
  const list = copies.data || [];
  const title = book.title || 'Book';
  const act = async (key, fn) => { setBusy(key); setErr(''); try { await fn(); await copies.refresh(); onChanged(); } catch (e) { setErr(e.message); } setBusy(''); };
  const labels = async (only) => printHtml(libraryLabelsHtml((only ? list.filter((x) => only.includes(x.accession_no)) : list).map((x) => ({ ...x, title })), await loadSchoolDoc()), 'library-labels');
  return (
    <Sheet visible title={title} subtitle={[book.author, CAT_LABEL[book.category], book.level].filter(Boolean).join(' · ')} onClose={onClose} maxWidth={720}
      footer={<View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button small tone="secondary" icon="printer" label={book._new ? `Print ${book._new.length} new labels` : 'Print labels'} onPress={() => labels(book._new)} disabled={!list.length} />
        {can && book.title && <Button small tone="secondary" icon="pencil-outline" label="Edit" onPress={() => onEdit(book)} />}
      </View>}>
      {can && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
          <Field label="Add copies" value={n} onChangeText={(v) => setN(v.replace(/\D/g, ''))} keyboardType="number-pad" style={{ width: 120 }} />
          <Button label="Add" icon="plus" loading={busy === 'add'} disabled={!Number(n)} style={{ marginBottom: space.md }}
            onPress={() => act('add', async () => { await rpc('save_book', { p: { ...book, title }, p_copies: Number(n) }); setN(''); })} />
        </View>
      )}
      <ErrorBanner message={err} />
      {list.map((x) => (
        <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.border }}>
          <Text style={[type.bodyStrong, { color: c.text, width: 90 }]}>{x.accession_no}</Text>
          <Badge label={x.status.replace('_', ' ')} tone={COPY_TONE[x.status]} />
          <Muted style={{ flex: 1, fontSize: 12 }}>{x.loan ? `${x.loan.borrower_name}${x.loan.class ? ` (${x.loan.class})` : ''} · due ${fmtDay(x.loan.due_on)}` : x.condition}</Muted>
          {can && !x.loan && x.status === 'available' && <Button small tone="ghost" label="Withdraw" loading={busy === x.id} onPress={() => act(x.id, () => rpc('set_copy_status', { p_copy: x.id, p_status: 'withdrawn' }))} />}
          {can && !x.loan && x.status !== 'available' && <Button small tone="ghost" label="Back in use" loading={busy === x.id} onPress={() => act(x.id, () => rpc('set_copy_status', { p_copy: x.id, p_status: 'available' }))} />}
        </View>
      ))}
      {!list.length && <Muted>{copies.data === undefined ? 'Loading…' : 'No copies yet.'}</Muted>}
    </Sheet>
  );
}

export function LibClassSet() {
  const [roster, setRoster] = useState([]);
  React.useEffect(() => { loadRoster().then(setRoster).catch(() => {}); }, []);
  const books = useLoad(() => rpc('library_catalogue', { p_q: null, p_category: 'textbook' }), []);
  const [bookId, setBookId] = useState('');
  const [cls, setCls] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const classes = classesOf(roster);
  const b = (books.data || []).find((x) => x.id === bookId);
  const size = roster.filter((s) => s.class === cls).length;
  const go = async () => {
    setBusy(true); setErr(''); setRes(null);
    try { setRes(await rpc('issue_class_set', { p_book: bookId, p_class: cls })); books.refresh(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const print = async () => printHtml(reportHtml({ title: `${b?.title} · ${cls}`, subtitle: `Textbook issue list · return by ${fmtDay(res.due_on)}`, school: await loadSchoolDoc(),
    columns: ['#', 'Student', 'Adm', 'Accession no.', 'Signature'], rows: res.list.map((r, i) => [String(i + 1), r.name, r.adm_no, r.accession_no, '']) }), 'class-set');
  return (
    <FinPage title="Class textbook sets" subtitle="One copy to every student in the class who doesn’t already have this title. Copies are taken in accession order."
      error={books.error} loading={books.data === undefined}>
      <LabeledChips label="Textbook" value={bookId} onChange={setBookId}
        options={(books.data || []).map((x) => ({ value: x.id, label: `${x.title}${x.level ? ` (${x.level})` : ''} · ${x.available} in` }))} />
      {!(books.data || []).length && <InfoBanner message="Add textbooks (type “Textbook”) in the catalogue first." />}
      <LabeledChips label="Class" value={cls} onChange={setCls} options={classes.map((k) => ({ value: k, label: k }))} />
      {b && cls && <Muted>{size} students in {cls} · {b.available} copies available{b.available < size ? ` · ${size - b.available} short` : ''}</Muted>}
      <ErrorBanner message={err} />
      <Button label="Issue to the class" icon="google-classroom" onPress={go} loading={busy} disabled={!bookId || !cls} style={{ marginTop: space.md }} />
      {res && (
        <Card style={{ marginTop: space.md }}>
          <InfoBanner tone={res.short ? 'warning' : 'success'} message={`Issued ${res.issued} copies. Due back ${fmtDay(res.due_on)}.${res.short ? ` ${res.short} students got none: not enough copies.` : ''}`} />
          <Button small tone="secondary" icon="printer" label="Print class list to sign" onPress={print} style={{ marginTop: space.sm, alignSelf: 'flex-start' }} />
        </Card>
      )}
    </FinPage>
  );
}

export function LibBorrower() {
  const c = useColors();
  const [who, setWho] = useState('');
  const [q, setQ] = useState('');
  const loans = useLoad(() => (q ? rpc('borrower_loans', { p_who: q }) : Promise.resolve(null)), [q]);
  return (
    <FinPage title="Borrower" subtitle="What a student or teacher has out, and what they borrowed this year.">
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.md }}>
        <Field label="Admission or TSC number" value={who} onChangeText={setWho} autoCapitalize="characters" style={{ flex: 1 }} onSubmitEditing={() => setQ(clean(who))} />
        <Button icon="magnify" label="Look up" onPress={() => setQ(clean(who))} style={{ marginBottom: space.md }} />
      </View>
      <ErrorBanner message={loans.error} />
      {loans.data && <LoanList rows={loans.data} c={c} />}
    </FinPage>
  );
}

function LoanList({ rows, c }) {
  if (!rows.length) return <Muted>No books borrowed.</Muted>;
  return (
    <>
      {rows[0]?.borrower_name && <SectionTitle>{rows[0].borrower_name}{rows[0].class ? ` · ${rows[0].class}` : ''}</SectionTitle>}
      <DataTable rows={rows} keyField="id" columns={[
        { key: 'title', label: 'Book', flex: 3, render: (l) => (<View><Text style={[type.bodyStrong, { color: c.text }]}>{l.title}</Text><Muted style={{ fontSize: 12 }}>{l.accession_no}{l.author ? ` · ${l.author}` : ''}</Muted></View>) },
        { key: 'issued_at', label: 'Borrowed', render: (l) => fmtDay(l.issued_at) },
        { key: 'due_on', label: 'Status', render: (l) => (l.returned_at ? <Badge label={l.lost ? 'Lost' : `Returned ${fmtDay(l.returned_at)}`} tone={l.lost ? 'danger' : 'neutral'} />
          : <Badge label={`${l.overdue ? 'Overdue' : 'Due'} ${fmtDay(l.due_on)}`} tone={l.overdue ? 'danger' : 'info'} />) },
        { key: 'fine', label: 'Owed', render: (l) => (Number(l.fine) > 0 ? `${formatKes(l.fine)} (${l.fine_status})` : '—') },
      ]} />
    </>
  );
}

/** Parent / student: their library books. */
export function ParentLibrary() {
  const c = useColors();
  const loans = useLoad(() => rpc('borrower_loans', {}), []);
  const rows = loans.data || [];
  const out = rows.filter((l) => !l.returned_at);
  return (
    <FinPage title="Library books" subtitle={out.length ? `${out.length} book${out.length === 1 ? '' : 's'} borrowed now${out.some((l) => l.overdue) ? ' · some are overdue' : ''}` : 'Books borrowed from the school library.'}
      refreshing={loans.refreshing} onRefresh={loans.refresh} error={loans.error} loading={loans.data === undefined} maxWidth={760}>
      {out.some((l) => l.overdue) && <InfoBanner tone="warning" message="Please return overdue books to the library. Lost books are charged at their price." style={{ marginTop: space.md }} />}
      <View style={{ marginTop: space.md }}><LoanList rows={rows} c={c} /></View>
    </FinPage>
  );
}
