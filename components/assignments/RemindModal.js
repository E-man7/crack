// Send a reminder about an assignment to its class.
// Students see it in their Notifications tab (notifications table, recipient = class).
// Optionally also schedule a local reminder on this phone for the teacher.
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ActivityIndicator, Platform, StyleSheet, Switch, ScrollView,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Notifications from 'expo-notifications';
import supabase from '../../app/supabase';
import { notify, palette, classLabel } from '../../utils/classroom';
import { formatDeadline } from '../../utils/assignments';
import ModalScreen from '../layout/ModalScreen';

const pad2 = (n) => String(n).padStart(2, '0');

export default function RemindModal({ assignment, tscNumber, schoolId, isDarkMode, onClose }) {
  const c = palette(isDarkMode);
  const s = useMemo(() => makeStyles(c), [isDarkMode]);
  const visible = !!assignment;

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [remindMe, setRemindMe] = useState(false);
  const [remindAt, setRemindAt] = useState(new Date());
  const [picker, setPicker] = useState(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!assignment) return;
    setTitle(`Reminder: ${assignment.name}`);
    setMessage(`Don't forget "${assignment.name}" is due ${formatDeadline(assignment.deadline)}.`);
    setRemindMe(false);
    // Default local reminder: the evening before the deadline (or in an hour).
    const before = assignment.deadline ? new Date(assignment.deadline.getTime() - 24 * 3600 * 1000) : null;
    setRemindAt(before && before > new Date() ? before : new Date(Date.now() + 3600 * 1000));
  }, [assignment]);

  const onPick = (event, value) => {
    const mode = picker;
    setPicker(null);
    if (event?.type === 'dismissed' || !value) return;
    const next = new Date(remindAt);
    if (mode === 'date') next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate());
    else next.setHours(value.getHours(), value.getMinutes(), 0, 0);
    setRemindAt(next);
  };

  const send = async () => {
    if (!title.trim() || !message.trim()) return notify('Missing message', 'Write a title and message.');
    if (remindMe && remindAt <= new Date()) return notify('Invalid time', 'Choose a time in the future for your own reminder.');
    setSending(true);
    try {
      const { error } = await supabase.from('notifications').insert([{
        title: title.trim(),
        content: message.trim(),
        recipient_type: 'class',
        recipient_id: assignment.class,
        created_by: tscNumber,
        school_id: schoolId,
        created_at: new Date().toISOString(),
      }]);
      if (error) throw error;

      if (remindMe && Platform.OS !== 'web') {
        const perm = await Notifications.requestPermissionsAsync();
        if (perm.granted) {
          await Notifications.scheduleNotificationAsync({
            content: { title: `Follow up: ${assignment.name}`, body: `Due ${formatDeadline(assignment.deadline)} · ${classLabel(assignment.class)}` },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: remindAt },
          });
        }
      }
      notify('Reminder sent', `Students in ${classLabel(assignment.class)} will see it in Notifications.`);
      onClose();
    } catch (error) {
      console.error('Error sending reminder:', error);
      notify('Could not send', error.message || 'Please try again.');
    } finally {
      setSending(false);
    }
  };

  if (!assignment) return null;
  return (
    <ModalScreen visible={visible} animationType="slide" onRequestClose={onClose} background={c.card}>
      <View style={s.container}>
        <View style={s.header}>
          <TouchableOpacity onPress={onClose} style={s.iconButton} accessibilityLabel="Close">
            <MaterialIcons name="close" size={24} color={c.text} />
          </TouchableOpacity>
          <Text style={s.title}>Remind class</Text>
        </View>
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          <View style={s.toRow}>
            <MaterialIcons name="groups" size={20} color={c.primary} />
            <Text style={s.toText}>To: all students in {classLabel(assignment.class)}</Text>
          </View>
          <Text style={s.label}>Title</Text>
          <TextInput style={s.input} value={title} onChangeText={setTitle} placeholderTextColor={c.muted} />
          <Text style={s.label}>Message</Text>
          <TextInput
            style={[s.input, { minHeight: 110, textAlignVertical: 'top' }]}
            value={message}
            onChangeText={setMessage}
            multiline
            placeholderTextColor={c.muted}
          />

          {Platform.OS !== 'web' && (
            <View style={s.card}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={s.cardTitle}>Also remind me</Text>
                  <Text style={s.muted}>A notification on this phone to follow up.</Text>
                </View>
                <Switch value={remindMe} onValueChange={setRemindMe} />
              </View>
              {remindMe && (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <TouchableOpacity style={[s.input, s.pickerButton, { flex: 3 }]} onPress={() => setPicker('date')}>
                    <MaterialIcons name="event" size={18} color={c.primary} />
                    <Text style={s.inputText}>{remindAt.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.input, s.pickerButton, { flex: 2 }]} onPress={() => setPicker('time')}>
                    <MaterialIcons name="schedule" size={18} color={c.primary} />
                    <Text style={s.inputText}>{`${pad2(remindAt.getHours())}:${pad2(remindAt.getMinutes())}`}</Text>
                  </TouchableOpacity>
                </View>
              )}
              {picker && <DateTimePicker value={remindAt} mode={picker} display="default" onChange={onPick} minimumDate={new Date()} />}
            </View>
          )}
        </ScrollView>
        <View style={s.footer}>
          <TouchableOpacity style={[s.primary, sending && { opacity: 0.5 }]} onPress={send} disabled={sending}>
            {sending ? <ActivityIndicator color="#fff" /> : (
              <>
                <MaterialIcons name="send" size={18} color="#fff" />
                <Text style={s.primaryText}>Send to class now</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </ModalScreen>
  );
}

const makeStyles = (c) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.card },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 56, borderBottomWidth: 1, borderBottomColor: c.border },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 18, fontWeight: '700', color: c.text },
  body: { padding: 16, gap: 6, maxWidth: 640, width: '100%', alignSelf: 'center' },
  toRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, backgroundColor: c.primarySoft },
  toText: { color: c.text, fontWeight: '600' },
  label: { color: c.text, fontWeight: '700', marginTop: 12, marginBottom: 4 },
  input: { minHeight: 48, borderRadius: 10, borderWidth: 1, borderColor: c.border, backgroundColor: c.cardAlt, paddingHorizontal: 12, paddingVertical: 10, color: c.text, fontSize: 15 },
  inputText: { color: c.text, fontSize: 15 },
  pickerButton: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { marginTop: 16, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: c.border },
  cardTitle: { color: c.text, fontWeight: '700' },
  muted: { color: c.muted, fontSize: 12 },
  footer: { padding: 12, borderTopWidth: 1, borderTopColor: c.border },
  primary: { flexDirection: 'row', gap: 8, minHeight: 50, borderRadius: 10, backgroundColor: c.primary, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
