// "Pay with M-PESA" for parents and students: sends the PIN prompt to a phone
// (pay-stk edge function), waits for the result and shows the school receipt.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import supabase from '../../app/supabase';
import { t, useT } from '../../utils/i18n';
import { useColors, space, radius } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Button, Card, ErrorBanner, Field, InfoBanner, Muted } from '../ui/kit';

const PHONE_KEY = 'pay.lastPhone';
const POLL_MS = 4000;

const formatKsh = (n) => `KES ${Math.round(Number(n) || 0).toLocaleString()}`;
const validPhone = (v) => /^(?:254|0)?[17]\d{8}$/.test(String(v).replace(/[\s+\-]/g, ''));

// Supabase functions.invoke puts the JSON error body on error.context.
async function invokeError(error) {
  try {
    const body = await error?.context?.json?.();
    if (body?.error) return body.error;
  } catch { /* not JSON */ }
  return error?.message || t('pay.failed');
}

export default function MpesaPayModal({ visible, admNo, suggestedAmount, onClose, onPaid }) {
  useT();
  const c = useColors();
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState('form'); // form | waiting | success | failed
  const [requestId, setRequestId] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const timer = useRef(null);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  useEffect(() => {
    if (!visible) return;
    setStage('form'); setRequestId(null); setResult(null); setError(''); setConfirming(false);
    setAmount(suggestedAmount > 0 ? String(Math.ceil(suggestedAmount)) : '');
    AsyncStorage.getItem(PHONE_KEY).then((p) => { if (p) setPhone(p); }).catch(() => {});
  }, [visible, suggestedAmount]);

  // Poll the request until it settles.
  useEffect(() => {
    if (stage !== 'waiting' || !requestId) return undefined;
    let cancelled = false;
    const tick = async () => {
      const { data, error: err } = await supabase.functions.invoke('pay-stk', { body: { action: 'check', id: requestId } });
      if (cancelled) return;
      if (!err && data) {
        if (data.status === 'success') {
          setResult(data); setStage('success'); onPaidRef.current?.(data); return;
        }
        if (['failed', 'cancelled', 'timeout'].includes(data.status)) {
          setResult(data); setStage('failed'); return;
        }
        setConfirming(!!data.confirming);
      }
      timer.current = setTimeout(tick, POLL_MS);
    };
    timer.current = setTimeout(tick, POLL_MS);
    return () => { cancelled = true; clearTimeout(timer.current); };
  }, [stage, requestId]);

  const send = async () => {
    const cleanPhone = phone.replace(/[\s+\-]/g, '');
    const value = Number(String(amount).replace(/[,\s]/g, ''));
    if (!validPhone(cleanPhone)) { setError(t('pay.badPhone')); return; }
    if (!Number.isInteger(value) || value < 1) { setError(t('pay.badAmount')); return; }
    setError(''); setSending(true);
    const { data, error: err } = await supabase.functions.invoke('pay-stk', {
      body: { adm_no: admNo, phone: cleanPhone, amount: value },
    });
    setSending(false);
    if (err || !data?.id) { setError(err ? await invokeError(err) : t('pay.failed')); return; }
    AsyncStorage.setItem(PHONE_KEY, cleanPhone).catch(() => {});
    setRequestId(data.id);
    setStage('waiting');
  };

  const failMessage = result?.status === 'cancelled' ? t('pay.cancelled')
    : result?.status === 'timeout' ? t('pay.timeout')
      : result?.result_desc || t('pay.failed');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Card style={styles.sheet}>
          <View style={styles.headerRow}>
            <View style={[styles.logo, { backgroundColor: '#E8F5E9' }]}>
              <Icon name="cellphone-message" size={22} color="#2E7D32" />
            </View>
            <Text style={[type.title, { color: c.text, flex: 1 }]}>{t('pay.title')}</Text>
          </View>

          {stage === 'form' && (
            <>
              <Muted style={{ marginTop: space.sm }}>{t('pay.hint')}</Muted>
              <View style={{ marginTop: space.md }}>
                <Field label={t('pay.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad"
                  placeholder="0712 345 678" autoComplete="tel" textContentType="telephoneNumber" />
                <Field label={t('pay.amount')} value={amount} onChangeText={setAmount} keyboardType="number-pad" />
              </View>
              <ErrorBanner message={error} />
              <View style={styles.actions}>
                <Button label={t('pay.close')} tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
                <Button label={t('pay.send')} icon="send" onPress={send} loading={sending} />
              </View>
            </>
          )}

          {stage === 'waiting' && (
            <View style={styles.center} accessibilityLiveRegion="polite">
              <ActivityIndicator size="large" color="#2E7D32" />
              <Text style={[type.bodyStrong, { color: c.text, marginTop: space.md }]}>
                {confirming ? t('pay.confirming') : t('pay.waiting')}
              </Text>
              <Muted style={{ textAlign: 'center', marginTop: 6 }}>
                {t('pay.waitingBody', { phone, amount: formatKsh(amount) })}
              </Muted>
              <Button label={t('pay.close')} tone="secondary" onPress={onClose} style={{ marginTop: space.lg }} />
            </View>
          )}

          {stage === 'success' && (
            <View style={styles.center} accessibilityLiveRegion="polite">
              <Icon name="check-circle" size={56} color={c.success} />
              <Text style={[type.title, { color: c.text, marginTop: space.sm }]}>{t('pay.success')}</Text>
              <InfoBanner tone="success" icon="receipt" style={{ marginTop: space.md, alignSelf: 'stretch' }}
                message={t('pay.successBody', { receipt: result?.receipt_no || '—', code: result?.mpesa_receipt || '—' })} />
              <Button label={t('pay.done')} onPress={onClose} style={{ marginTop: space.lg }} />
            </View>
          )}

          {stage === 'failed' && (
            <View style={styles.center} accessibilityLiveRegion="polite">
              <Icon name="close-circle" size={56} color={c.danger} />
              <Text style={[type.bodyStrong, { color: c.text, marginTop: space.sm, textAlign: 'center' }]}>{failMessage}</Text>
              <View style={styles.actions}>
                <Button label={t('pay.close')} tone="secondary" onPress={onClose} style={{ marginRight: 8 }} />
                <Button label={t('pay.tryAgain')} icon="refresh" onPress={() => { setStage('form'); setError(''); }} />
              </View>
            </View>
          )}
        </Card>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: space.lg },
  sheet: { width: '100%', maxWidth: 440, borderRadius: radius.lg },
  headerRow: { flexDirection: 'row', alignItems: 'center' },
  logo: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', marginRight: space.sm },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: space.md, flexWrap: 'wrap' },
  center: { alignItems: 'center', paddingVertical: space.lg },
});
