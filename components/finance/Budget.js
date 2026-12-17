// Budget per expense category (per term or whole year) against what was spent
// and committed (approved / waiting vouchers).
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, Field, InfoBanner, Muted, StatTile } from '../ui/kit';
import { FinPage, LabeledChips, Toolbar } from './ui';
import { exportTable, formatKes, loadSchoolDoc, loadTerms, num, rpc, useFinancePerms, useLoad } from './lib';
import { printHtml, reportHtml } from './docs';

export default function Budget() {
  const c = useColors();
  const perms = useFinancePerms() || {};
  const [year, setYear] = useState('');
  const [term, setTerm] = useState('');
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const { data: termsData } = useLoad(loadTerms, []);
  const years = useMemo(() => [...new Set((termsData?.terms || []).map((t) => t.academic_year))], [termsData]);
  const termNames = useMemo(() => [...new Set((termsData?.terms || []).filter((t) => t.academic_year === year).map((t) => t.term_name))], [termsData, year]);
  useEffect(() => { if (!year && years.length) setYear(years[0]); }, [years, year]);

  const { data, error, loading, refreshing, refresh, reload } = useLoad(async () => {
    if (!year) return [];
    return rpc('budget_vs_actual', { p_year: year, p_term: term || null });
  }, [year, term]);
  useEffect(() => { setEdits({}); }, [data]);

  const rows = data || [];
  const totals = rows.reduce((a, r) => ({ budget: a.budget + Number(r.budget), spent: a.spent + Number(r.spent), committed: a.committed + Number(r.committed) }), { budget: 0, spent: 0, committed: 0 });

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const sid = termsData.schoolId;
      for (const [catId, v] of Object.entries(edits)) {
        const amount = num(v);
        const { data: existing } = await supabase.from('budgets').select('id').eq('school_id', sid).eq('academic_year', year).eq('term', term || '').eq('category_id', catId).maybeSingle();
        const { error: e } = existing
          ? await supabase.from('budgets').update({ amount }).eq('id', existing.id)
          : await supabase.from('budgets').insert({ school_id: sid, academic_year: year, term: term || '', category_id: catId, amount });
        if (e) throw e;
      }
      setMsg({ tone: 'success', text: 'Budget saved.' });
      reload();
    } catch (e) { setMsg({ tone: 'danger', text: e.message }); }
    setBusy(false);
  };
  const print = async () => {
    const school = await loadSchoolDoc();
    await printHtml(reportHtml({
      title: 'Budget vs actual', subtitle: `${term || 'Whole year'} ${year}`, school,
      kpis: [{ label: 'Budget', value: formatKes(totals.budget) }, { label: 'Spent', value: formatKes(totals.spent) }, { label: 'Committed', value: formatKes(totals.committed) }],
      columns: ['Category', 'Budget', 'Spent', 'Committed', 'Remaining', 'Used'],
      rows: rows.map((r) => [r.category, +r.budget, +r.spent, +r.committed, +r.remaining, r.percent == null ? '—' : `${r.percent}%`]),
      totals: ['Total', totals.budget, totals.spent, totals.committed, totals.budget - totals.spent - totals.committed, ''],
    }), `budget-${year}`);
  };

  return (
    <FinPage title="Budget" subtitle="Plan spending per category and watch it as vouchers come in." refreshing={refreshing} onRefresh={refresh} error={error} loading={loading && !!year}
      actions={<>
        <Button label="PDF" icon="file-pdf-box" small tone="secondary" onPress={print} disabled={!rows.length} />
        <Button label="CSV" icon="file-delimited-outline" small tone="secondary" disabled={!rows.length}
          onPress={() => exportTable(`budget-${year}`, ['Category', 'Budget', 'Spent', 'Committed', 'Remaining', 'Used %'], rows.map((r) => [r.category, r.budget, r.spent, r.committed, r.remaining, r.percent]))} />
      </>}>
      {years.length > 0
        ? <LabeledChips label="Year" value={year} onChange={(y) => { setYear(y); setTerm(''); }} options={years} />
        : <Field label="Year" value={year} onChangeText={setYear} placeholder="2026" style={{ marginTop: space.md }} />}
      <LabeledChips label="Period" value={term} onChange={setTerm} options={[{ value: '', label: 'Whole year' }, ...termNames.map((t) => ({ value: t, label: t }))]} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
        <StatTile label="Budget" value={formatKes(totals.budget)} icon="target" />
        <StatTile label="Spent" value={formatKes(totals.spent)} icon="cash-minus" tone="danger" />
        <StatTile label="Committed" value={formatKes(totals.committed)} icon="clock-outline" tone="warning" />
        <StatTile label="Left" value={formatKes(totals.budget - totals.spent - totals.committed)} icon="wallet-outline" tone="success" />
      </View>
      {msg && <InfoBanner tone={msg.tone} message={msg.text} style={{ marginTop: space.sm }} />}
      {!rows.length && year && !loading && <Muted style={{ marginTop: space.md }}>Add expense categories first (Expenses → Categories).</Muted>}
      {rows.map((r) => {
        const pct = Number(r.percent || 0);
        const color = pct > 100 ? c.danger : pct > 85 ? c.warning : c.success;
        return (
          <Card key={r.category_id} style={{ marginTop: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[type.bodyStrong, { color: c.text, flex: 1 }]}>{r.category}</Text>
              {perms.can_manage ? (
                <Field value={edits[r.category_id] ?? String(Number(r.budget) || '')} onChangeText={(v) => setEdits({ ...edits, [r.category_id]: v })}
                  keyboardType="numeric" placeholder="Budget" style={{ width: 140, marginBottom: 0 }} />
              ) : <Text style={[type.bodyStrong, { color: c.text }]}>{formatKes(r.budget)}</Text>}
            </View>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: c.cardAlt, marginTop: 8 }}>
              <View style={{ height: 8, borderRadius: 4, width: `${Math.min(pct, 100)}%`, backgroundColor: color }} />
            </View>
            <Muted style={{ marginTop: 4 }}>Spent {formatKes(r.spent)} · committed {formatKes(r.committed)} · left {formatKes(r.remaining)}{r.percent != null ? ` · ${r.percent}% used` : ''}</Muted>
            {pct > 100 && <Text style={[type.caption, { color: c.danger }]}>Over budget by {formatKes(-Number(r.remaining))}</Text>}
          </Card>
        );
      })}
      {perms.can_manage && Object.keys(edits).length > 0 && <Toolbar><Button label="Save budget" icon="content-save-outline" onPress={save} loading={busy} /></Toolbar>}
    </FinPage>
  );
}
