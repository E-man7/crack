// Check a receipt, invoice or certificate is genuine: type the code printed
// under the QR, or open the QR link (school360://verify/CODE). Works signed
// out (gate guards, other schools, parents).
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, ErrorBanner, Field, Muted } from '../ui/kit';
import { FinPage, KV } from './ui';
import { fmtDate, formatKes, rpc } from './lib';

export default function VerifyDocument({ route, code: initial }) {
  const c = useColors();
  const [code, setCode] = useState(String(initial || route?.params?.code || ''));
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const check = async (v = code) => {
    setErr(''); setRes(null);
    const clean = String(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 8) { setErr('Enter the full code printed under the QR code.'); return; }
    setBusy(true);
    try {
      let r = await rpc('verify_document', { p_code: clean });
      // Not a finance document: maybe a boarding exeat / gate pass.
      if (!r?.found) { try { const p = await rpc('verify_pass', { p_code: clean }); if (p?.found) r = p; } catch { /* boarding not installed */ } }
      // … or a leaving certificate / transcript.
      if (!r?.found) { try { const p = await rpc('verify_certificate', { p_code: clean }); if (p?.found) r = p; } catch { /* not installed */ } }
      setRes(r);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  useEffect(() => { if (initial || route?.params?.code) check(initial || route.params.code); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const unsure = res?.found && res.status === 'valid' && res.school_confirmed === false;
  const good = res?.found && res.status === 'valid' && !unsure;
  const tone = !res ? null : good ? c.success : res.found ? c.warning : c.danger;
  return (
    <FinPage title="Check a document" subtitle="Receipts, invoices, clearance and leaving certificates, transcripts and exeat gate passes carry a code and QR. Enter the code to confirm it is genuine." maxWidth={620}>
      <Field label="Verification code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} placeholder="e.g. 7F3A9C21BE"
        style={{ marginTop: space.md }} onSubmitEditing={() => check()} />
      <Button label="Check" icon="shield-check-outline" onPress={() => check()} loading={busy} />
      <ErrorBanner message={err} />
      {res && (
        <Card style={{ marginTop: space.md, borderColor: tone, borderWidth: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space.sm }}>
            <Icon name={good ? 'check-decagram' : res.found ? 'alert-decagram' : 'close-octagon'} size={36} color={tone} />
            <Text style={[type.heading, { color: tone, flex: 1 }]}>
              {!res.found ? 'Not found — this document may be fake' : good ? 'Genuine' : unsure ? 'On record, but the school is not confirmed' : res.status === 'void' ? 'Cancelled (void)' : res.status === 'expired' ? 'Genuine but expired' : `Status: ${res.status}`}
            </Text>
          </View>
          {res.found && (
            <>
              {unsure && <Text style={[type.body, { color: c.text, marginBottom: space.sm }]}>School360 has not confirmed that this school is real. Call the school on a number you find yourself before you accept this document.</Text>}
              <KV label="Document" value={`${res.type} ${res.number}`} strong />
              <KV label="School" value={res.school} />
              {res.student && <KV label="Student / payer" value={res.student} />}
              {res.adm_no && <KV label="Admission no." value={res.adm_no} />}
              {res.class && <KV label="Class" value={res.class} />}
              {res.amount != null && <KV label="Amount" value={formatKes(res.amount)} strong />}
              {res.method && <KV label="Paid by" value={res.method} />}
              {res.term && <KV label="Term" value={res.term} />}
              {res.kind && <KV label="Leave type" value={String(res.kind).replace('_', ' ')} />}
              {res.picked_by && <KV label="Picked up by" value={res.picked_by} />}
              {res.leave_at && <KV label="Leaves" value={new Date(res.leave_at).toLocaleString()} />}
              {res.due_back && <KV label="Due back" value={new Date(res.due_back).toLocaleString()} strong />}
              {res.percent_paid != null && <KV label="Fees paid" value={`${res.percent_paid}%`} />}
              <KV label="Date" value={fmtDate(res.date)} />
              {(res.lines || []).map(([k, v]) => <KV key={k} label={k} value={v} />)}
              {res.valid_until && <KV label="Valid until" value={fmtDate(res.valid_until)} />}
              <Muted style={{ marginTop: 6 }}>Compare these details with the paper. If anything differs, contact the school.</Muted>
            </>
          )}
        </Card>
      )}
    </FinPage>
  );
}
