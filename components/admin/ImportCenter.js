// Bulk import of students, teachers and term fees from a CSV file.
//
// 1. Pick what to import and download the template (or use your own sheet:
//    headers are matched loosely).
// 2. Pick the file → preview + problems found before anything is sent.
// 3. Import → rows are sent in batches to import_students / import_teachers /
//    import_fees, which add new rows and update existing ones. The result
//    lists any rows the database refused, and can be downloaded.
import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import supabase from '../../app/supabase';
import Screen from '../layout/Screen';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { exportCsv } from '../../utils/director';
import {
  Badge, Button, Card, Chips, ErrorBanner, Field, InfoBanner, Muted, SectionTitle, Title,
} from '../ui/kit';
import { IMPORT_TYPES, buildRows, parseCsvRows, pickCsvFile } from './importSpecs';

const BATCH = 500;
const TERMS = ['Term 1', 'Term 2', 'Term 3'];

export default function ImportCenter({ initialType = 'students' }) {
  const c = useColors();
  const [kind, setKind] = useState(initialType);
  const [file, setFile] = useState(null); // { name, parsed }
  const [error, setError] = useState('');
  const [term, setTerm] = useState('Term 1');
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);

  const spec = IMPORT_TYPES[kind];

  useEffect(() => { setFile(null); setResult(null); setError(''); }, [kind]);

  // Default the fee term to the one running today.
  useEffect(() => {
    (async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { data } = await supabase
        .from('school_calendar')
        .select('term_name, academic_year')
        .lte('opening_date', today)
        .gte('closing_date', today)
        .limit(1);
      if (data?.[0]) {
        if (TERMS.includes(data[0].term_name)) setTerm(data[0].term_name);
        if (data[0].academic_year) setYear(String(data[0].academic_year));
      }
    })().catch(() => {});
  }, []);

  const parsed = useMemo(() => (file ? buildRows(spec, file.rows) : null), [file, spec]);

  const downloadTemplate = async () => {
    try {
      await exportCsv(`${kind}-template`, spec.columns.map((col) => col.key), spec.sample);
    } catch (err) {
      setError(err.message || 'Could not save the template.');
    }
  };

  const chooseFile = async () => {
    setError('');
    setResult(null);
    try {
      const picked = await pickCsvFile();
      if (!picked) return;
      const rows = parseCsvRows(picked.text);
      if (rows.length < 2) throw new Error('The file has no data rows under the header.');
      if (rows.length - 1 > spec.max) throw new Error(`At most ${spec.max} rows per file. Split the file and import each part.`);
      setFile({ name: picked.name, rows });
    } catch (err) {
      setFile(null);
      setError(err.message || 'Could not read that file.');
    }
  };

  const runImport = async () => {
    if (!parsed || parsed.missing.length) return;
    if (spec.needsTerm && !/^\d{4}(\/\d{4})?$/.test(year.trim())) {
      setError('Enter the year as 2026 (or 2025/2026).');
      return;
    }
    setImporting(true);
    setError('');
    setProgress(0);
    const total = { inserted: 0, updated: 0, errors: [] };
    let done = 0;
    try {
      for (let start = 0; start < parsed.objects.length; start += BATCH) {
        const chunk = parsed.objects.slice(start, start + BATCH);
        const args = spec.needsTerm
          ? { p_rows: chunk, p_term: term, p_academic_year: year.trim() }
          : { p_rows: chunk };
        const { data, error: rpcError } = await supabase.rpc(spec.rpc, args);
        if (rpcError) throw new Error(rpcError.message);
        total.inserted += data?.inserted || 0;
        total.updated += data?.updated || 0;
        (data?.errors || []).forEach((e) => total.errors.push({ row: e.row + start, message: e.message }));
        done = Math.min(parsed.objects.length, start + BATCH);
        setProgress(done);
      }
      setResult(total);
    } catch (err) {
      setError(`${err.message}${done ? ` (stopped after ${done} rows; rows before that were saved)` : ''}`);
      if (total.inserted || total.updated) setResult(total);
    } finally {
      setImporting(false);
    }
  };

  const downloadErrors = () => exportCsv(
    `${kind}-import-problems`,
    ['row', 'problem', ...spec.columns.map((col) => col.key)],
    result.errors.map((e) => [e.row, e.message, ...spec.columns.map((col) => parsed?.objects[e.row - 1]?.[col.key] ?? '')]),
  ).catch((err) => setError(err.message));

  const previewCols = spec.columns.filter((col) => parsed?.objects.some((o) => o[col.key]));

  return (
    <Screen bottom={false}>
      <ScrollView contentContainerStyle={styles.content}>
        <Title>Import</Title>
        <Muted style={{ marginTop: 4 }}>
          Add or update many records at once from Excel. Existing records (same admission or TSC number) are updated, new ones are added.
        </Muted>

        <SectionTitle>1. What are you importing?</SectionTitle>
        <Chips
          value={kind}
          onChange={setKind}
          options={Object.entries(IMPORT_TYPES).map(([value, s]) => ({ value, label: s.label, icon: s.icon }))}
        />

        <Card style={{ marginTop: space.md }}>
          <Text style={[type.bodyStrong, { color: c.text }]}>Columns</Text>
          <View style={styles.colList}>
            {spec.columns.map((col) => (
              <Badge key={col.key} label={`${col.label}${col.required ? ' *' : ''}`} tone={col.required ? 'primary' : 'neutral'} style={{ margin: 3 }} />
            ))}
          </View>
          <Muted style={{ marginTop: space.sm }}>
            * required. Save your sheet in Excel with File → Save As → "CSV (Comma delimited)".
            {kind === 'teachers' ? ' Separate several subjects with ";".' : ''}
          </Muted>
          <Button label="Download template" icon="download" tone="secondary" onPress={downloadTemplate} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
        </Card>

        {spec.needsTerm && (
          <>
            <SectionTitle>2. Which term are these fees for?</SectionTitle>
            <Chips value={term} onChange={setTerm} options={TERMS} />
            <Field label="Year" value={year} onChangeText={setYear} keyboardType="numbers-and-punctuation" style={{ marginTop: space.md, maxWidth: 220 }} />
          </>
        )}

        <SectionTitle>{spec.needsTerm ? '3' : '2'}. Choose the file</SectionTitle>
        <Button label={file ? 'Choose a different file' : 'Choose CSV file'} icon="file-upload-outline" onPress={chooseFile} disabled={importing} style={{ alignSelf: 'flex-start' }} />
        <ErrorBanner message={error} style={{ marginTop: space.md }} />

        {parsed && (
          <Card style={{ marginTop: space.md }}>
            <View style={styles.rowWrap}>
              <Text style={[type.bodyStrong, { color: c.text, marginRight: 8 }]}>{file.name}</Text>
              <Badge label={`${parsed.objects.length} rows`} tone="info" />
            </View>

            {parsed.missing.length > 0 && (
              <InfoBanner tone="danger" icon="table-alert" style={{ marginTop: space.md }}
                message={`Missing column${parsed.missing.length > 1 ? 's' : ''}: ${parsed.missing.join(', ')}. Rename the header in your sheet or use the template.`} />
            )}
            {parsed.unknown.length > 0 && (
              <Muted style={{ marginTop: space.sm }}>Ignored columns: {parsed.unknown.join(', ')}</Muted>
            )}
            {parsed.problems.length > 0 && (
              <InfoBanner tone="warning" icon="alert-outline" style={{ marginTop: space.md }}
                message={`${parsed.problems.length} row problem(s). Those rows will be refused; the rest will import.`}>
                {parsed.problems.slice(0, 5).map((p, i) => (
                  <Text key={i} style={[type.caption, { color: c.text }]}>Row {p.row}: {p.message}</Text>
                ))}
              </InfoBanner>
            )}

            {/* Preview: first rows as they will be imported */}
            <ScrollView horizontal style={{ marginTop: space.md }}>
              <View>
                <View style={[styles.tr, { borderColor: c.border, backgroundColor: c.cardAlt }]}>
                  {previewCols.map((col) => (
                    <Text key={col.key} style={[styles.td, type.label, { color: c.text }]}>{col.label}</Text>
                  ))}
                </View>
                {parsed.objects.slice(0, 8).map((o, i) => (
                  <View key={i} style={[styles.tr, { borderColor: c.border }]}>
                    {previewCols.map((col) => (
                      <Text key={col.key} style={[styles.td, type.body, { color: c.text }]} numberOfLines={1}>{o[col.key] || '—'}</Text>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
            {parsed.objects.length > 8 && <Muted style={{ marginTop: 6 }}>…and {parsed.objects.length - 8} more</Muted>}

            <Button
              label={importing ? `Importing ${progress}/${parsed.objects.length}…` : `Import ${parsed.objects.length} ${spec.label.toLowerCase()}`}
              icon="database-import"
              onPress={runImport}
              loading={importing}
              disabled={!!parsed.missing.length || !parsed.objects.length}
              style={{ marginTop: space.lg, alignSelf: 'flex-start' }}
            />
          </Card>
        )}

        {result && (
          <Card style={{ marginTop: space.md }}>
            <Text style={[type.heading, { color: c.text }]}>Import finished</Text>
            <View style={[styles.rowWrap, { marginTop: space.sm }]}>
              <Badge label={`${result.inserted} added`} tone="success" style={{ marginRight: 6 }} />
              <Badge label={`${result.updated} updated`} tone="info" style={{ marginRight: 6 }} />
              <Badge label={`${result.errors.length} refused`} tone={result.errors.length ? 'danger' : 'neutral'} />
            </View>
            {result.errors.slice(0, 10).map((e, i) => (
              <Text key={i} style={[type.caption, { color: c.text, marginTop: 4 }]}>Row {e.row}: {e.message}</Text>
            ))}
            {result.errors.length > 0 && (
              <Button label="Download refused rows" icon="download" tone="secondary" small onPress={downloadErrors} style={{ marginTop: space.md, alignSelf: 'flex-start' }} />
            )}
            {kind === 'students' && result.inserted > 0 && (
              <Muted style={{ marginTop: space.md }}>
                Next, open School → Accounts & invites to send parents a code. A parent without a code can still sign up, and waits for your approval.
              </Muted>
            )}
            {kind === 'teachers' && result.inserted > 0 && (
              <Muted style={{ marginTop: space.md }}>
                Next, open School → Accounts & invites to give teachers a code. Without one they wait for your approval.
              </Muted>
            )}
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingBottom: 48, width: '100%', maxWidth: 1000, alignSelf: 'center' },
  colList: { flexDirection: 'row', flexWrap: 'wrap', marginTop: space.sm, marginHorizontal: -3 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  tr: { flexDirection: 'row', borderBottomWidth: 1 },
  td: { width: 150, paddingVertical: 8, paddingHorizontal: 10 },
});
