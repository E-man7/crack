// Admin: connect the school's own M-PESA (Daraja) app so parents can pay from
// the app and paybill payments are recorded automatically.
//
// Keys go to Supabase Vault through save_mpesa_settings(); they are never read
// back. Leaving a key field blank keeps the saved one.
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import supabase from '../../app/supabase';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Button, Card, Chips, ErrorBanner, Field, InfoBanner, Muted } from '../ui/kit';

async function fnError(error) {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return body.error;
  } catch { /* not JSON */ }
  return error?.message || 'Request failed';
}

export default function MpesaSettings() {
  const c = useColors();
  const [status, setStatus] = useState(undefined); // undefined = loading, null = no access
  const [form, setForm] = useState({ environment: 'production', transaction_type: 'paybill' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('mpesa_settings_status');
    if (err) {
      // Migration not run yet: hide the section rather than show an error.
      setStatus(err.code === 'PGRST202' || err.code === '42883' ? null : undefined);
      if (!(err.code === 'PGRST202' || err.code === '42883')) setError(err.message);
      return;
    }
    setStatus(data);
    if (data?.configured) {
      setForm((f) => ({
        ...f, environment: data.environment, transaction_type: data.transaction_type,
        shortcode: data.shortcode || '', till_number: data.till_number || '',
      }));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (status === null) return null; // not a fee manager, or not migrated
  if (status === undefined && !error) return null; // still loading
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const configured = !!status?.configured;
  // Only the School Director may change keys, the shortcode or switch payments on/off.
  const canEdit = !!status?.can_edit;
  const showForm = canEdit && (editing || !configured);

  const save = async () => {
    setError(''); setNotice(null); setBusy('save');
    const { data, error: err } = await supabase.rpc('save_mpesa_settings', {
      p_environment: form.environment,
      p_transaction_type: form.transaction_type,
      p_shortcode: form.shortcode || '',
      p_till_number: form.transaction_type === 'till' ? form.till_number || '' : null,
      p_consumer_key: form.consumer_key || null,
      p_consumer_secret: form.consumer_secret || null,
      p_passkey: form.passkey || null,
      p_enabled: true,
    });
    setBusy('');
    if (err) { setError(err.message); return; }
    setForm((f) => ({ ...f, consumer_key: '', consumer_secret: '', passkey: '' }));
    setStatus(data);
    setEditing(false);
    if (data?.enabled) await test();
    else setNotice({ tone: 'warning', message: 'Saved. Add all three keys to turn on payments in the app.' });
  };

  const call = async (action) => {
    setError(''); setNotice(null); setBusy(action);
    const { data, error: err } = await supabase.functions.invoke('pay-admin', { body: { action } });
    setBusy('');
    if (err) { setError(await fnError(err)); return null; }
    await load();
    return data;
  };

  const test = async () => {
    const data = await call('test');
    if (data) setNotice({ tone: data.ok ? 'success' : 'danger', message: data.message });
  };

  const register = async () => {
    const data = await call('register_c2b');
    if (data) setNotice({ tone: 'success', message: data.message });
  };

  const toggle = async () => {
    setBusy('toggle');
    const { data, error: err } = await supabase.rpc('save_mpesa_settings', {
      p_environment: status.environment, p_transaction_type: status.transaction_type,
      p_shortcode: status.shortcode, p_till_number: status.till_number, p_enabled: !status.enabled,
    });
    setBusy('');
    if (err) setError(err.message); else setStatus(data);
  };

  return (
    <Card style={{ marginTop: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
        <Text style={[type.bodyStrong, { color: c.text, flex: 1, marginRight: 8 }]}>M-PESA payments in the app</Text>
        {configured && (
          <Badge label={status.enabled ? 'On' : 'Off'} tone={status.enabled ? 'success' : 'neutral'} />
        )}
      </View>
      <Muted style={{ marginTop: 4 }}>
        Parents tap "Pay with M-PESA", enter their PIN, and the payment is recorded with a receipt. Paybill
        payments made with the admission number as the account are recorded automatically too. Uses your
        school's own Daraja app from developer.safaricom.co.ke (Go Live), so money goes straight to your paybill or till.
      </Muted>

      {!configured && !canEdit && (
        <InfoBanner icon="shield-lock-outline" style={{ marginTop: space.md }}
          message="Not connected yet. Only the School Director can connect the school's M-PESA." />
      )}

      {configured && !showForm && (
        <View style={{ marginTop: space.md }}>
          <Text style={[type.body, { color: c.text }]}>
            {status.transaction_type === 'till' ? `Till ${status.till_number} (store ${status.shortcode})` : `Paybill ${status.shortcode}`}
            {` · ${status.environment === 'sandbox' ? 'Sandbox (testing)' : 'Live'}`}
          </Text>
          <Muted>
            {status.last_test_at
              ? `${status.last_test_ok ? 'Connected' : 'Connection failed'}: ${status.last_test_message || ''}`
              : 'Not tested yet'}
          </Muted>
          <Muted>
            {status.c2b_registered_at
              ? `Paybill confirmations on since ${new Date(status.c2b_registered_at).toLocaleDateString()}`
              : 'Paybill confirmations not registered: payments made outside the app must be entered by hand.'}
          </Muted>
          {status.unmatched > 0 && (
            <InfoBanner tone="warning" icon="alert-outline" style={{ marginTop: space.sm }}
              message={`${status.unmatched} M-PESA payment(s) need assigning on the Fees tab.`} />
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: space.md, gap: 8 }}>
            <Button label="Test connection" icon="lan-connect" small tone="secondary" onPress={test} loading={busy === 'test'} />
            {canEdit && (
              <>
                <Button label={status.c2b_registered_at ? 'Re-register paybill' : 'Record paybill payments'} icon="link-variant"
                  small tone="secondary" onPress={register} loading={busy === 'register_c2b'} disabled={!status.enabled} />
                <Button label="Change keys" icon="key-outline" small tone="secondary" onPress={() => setEditing(true)} />
                <Button label={status.enabled ? 'Turn off' : 'Turn on'} icon="power" small tone="secondary" onPress={toggle} loading={busy === 'toggle'} />
              </>
            )}
          </View>
        </View>
      )}

      {showForm && (
        <View style={{ marginTop: space.md }}>
          <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Parents pay to</Text>
          <Chips value={form.transaction_type} onChange={set('transaction_type')} style={{ marginBottom: space.md }}
            options={[{ value: 'paybill', label: 'Paybill' }, { value: 'till', label: 'Till (Buy Goods)' }]} />
          <Field label={form.transaction_type === 'till' ? 'Store number (head office)' : 'Paybill number'}
            value={form.shortcode || ''} onChangeText={set('shortcode')} keyboardType="number-pad" />
          {form.transaction_type === 'till' && (
            <Field label="Till number" value={form.till_number || ''} onChangeText={set('till_number')} keyboardType="number-pad" />
          )}
          <Field label="Consumer key" value={form.consumer_key || ''} onChangeText={set('consumer_key')}
            autoCapitalize="none" autoCorrect={false} secureTextEntry
            placeholder={status?.has_consumer_key ? 'Saved (leave blank to keep)' : ''} />
          <Field label="Consumer secret" value={form.consumer_secret || ''} onChangeText={set('consumer_secret')}
            autoCapitalize="none" autoCorrect={false} secureTextEntry
            placeholder={status?.has_consumer_secret ? 'Saved (leave blank to keep)' : ''} />
          <Field label="Passkey (Lipa na M-PESA Online)" value={form.passkey || ''} onChangeText={set('passkey')}
            autoCapitalize="none" autoCorrect={false} secureTextEntry
            placeholder={status?.has_passkey ? 'Saved (leave blank to keep)' : ''} />
          <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>Environment</Text>
          <Chips value={form.environment} onChange={set('environment')} style={{ marginBottom: space.md }}
            options={[{ value: 'production', label: 'Live' }, { value: 'sandbox', label: 'Sandbox (testing)' }]} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {configured && <Button label="Cancel" tone="secondary" onPress={() => setEditing(false)} />}
            <Button label="Save and test" icon="content-save-outline" onPress={save} loading={busy === 'save' || busy === 'test'} />
          </View>
        </View>
      )}

      <ErrorBanner message={error} style={{ marginTop: space.md }} />
      {notice && <InfoBanner tone={notice.tone} message={notice.message} style={{ marginTop: space.md }} />}
    </Card>
  );
}
