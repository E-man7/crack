// Web stand-in for @react-native-community/datetimepicker, which renders
// nothing in a browser. Same usage as the native picker on Android: render it
// when the user taps a date field, and it calls
//   onChange({ type: 'set' }, date)        when they confirm
//   onChange({ type: 'dismissed' })        when they cancel / press Esc
// so screens that show it conditionally work unchanged.
//
// Supported props: value, mode ('date' | 'time' | 'datetime'), onChange,
// minimumDate, maximumDate. Display / styling props for native are ignored.
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../../app/ThemeContext';

const pad = (n) => String(n).padStart(2, '0');
const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toTimeStr = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const INPUT_TYPE = { date: 'date', time: 'time', datetime: 'datetime-local' };

function format(d, mode) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  if (mode === 'time') return toTimeStr(d);
  if (mode === 'datetime') return `${toDateStr(d)}T${toTimeStr(d)}`;
  return toDateStr(d);
}

// Parse the input's value, keeping the parts of `base` the mode does not edit
// (the native date picker keeps the time of day, the time picker the date).
function parse(str, mode, base) {
  if (!str) return null;
  const out = new Date(base instanceof Date && !isNaN(base) ? base : new Date());
  if (mode === 'time') {
    const [h, m] = str.split(':').map(Number);
    out.setHours(h, m, 0, 0);
    return out;
  }
  const [datePart, timePart] = str.split('T');
  const [y, mo, d] = datePart.split('-').map(Number);
  out.setFullYear(y, mo - 1, d);
  if (timePart) {
    const [h, m] = timePart.split(':').map(Number);
    out.setHours(h, m, 0, 0);
  }
  return isNaN(out) ? null : out;
}

export default function DateTimePicker({ value, mode = 'date', onChange, minimumDate, maximumDate }) {
  const theme = useTheme();
  const dark = !!theme?.isDarkMode;
  const c = dark
    ? { card: '#23262F', text: '#F1F1F1', muted: '#9AA0A6', border: '#3A3F4B', primary: '#49AAAE' }
    : { card: '#FFFFFF', text: '#1F2937', muted: '#6B7280', border: '#D1D5DB', primary: '#037f8c' };

  const [text, setText] = useState(() => format(value, mode));
  const inputRef = useRef(null);
  const done = useRef(false);

  const finish = (event, date) => {
    if (done.current) return;
    done.current = true;
    onChange?.(event, date);
  };
  const cancel = () => finish({ type: 'dismissed', nativeEvent: {} }, undefined);
  const confirm = () => {
    const picked = parse(text, mode, value);
    if (!picked) return cancel();
    finish({ type: 'set', nativeEvent: { timestamp: picked.getTime() } }, picked);
  };

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Open the browser's calendar straight away where supported.
    try { el.showPicker?.(); } catch { /* needs a user gesture in some browsers */ }
  }, []);

  const min = minimumDate ? format(minimumDate, mode) : undefined;
  const max = maximumDate ? format(maximumDate, mode) : undefined;
  const title = mode === 'time' ? 'Choose a time' : mode === 'datetime' ? 'Choose date and time' : 'Choose a date';

  return (
    <Modal transparent animationType="fade" visible onRequestClose={cancel}>
      <Pressable style={styles.backdrop} onPress={cancel} accessibilityLabel="Close date picker">
        {/* Inner Pressable stops clicks on the card from closing it. */}
        <Pressable style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]} onPress={() => {}}>
          <Text style={[styles.title, { color: c.text }]}>{title}</Text>
          <input
            ref={inputRef}
            type={INPUT_TYPE[mode] || 'date'}
            value={text}
            min={min}
            max={max}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirm();
              if (e.key === 'Escape') cancel();
            }}
            style={{
              padding: 12,
              fontSize: 16,
              borderRadius: 10,
              border: `1px solid ${c.border}`,
              background: 'transparent',
              color: c.text,
              colorScheme: dark ? 'dark' : 'light',
              width: '100%',
              boxSizing: 'border-box',
            }}
          />
          <View style={styles.row}>
            <Pressable onPress={cancel} style={[styles.button, { borderColor: c.border }]} accessibilityRole="button">
              <Text style={{ color: c.muted, fontWeight: '600' }}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={confirm}
              disabled={!text}
              style={[styles.button, { backgroundColor: c.primary, borderColor: c.primary, opacity: text ? 1 : 0.5 }]}
              accessibilityRole="button"
            >
              <Text style={{ color: '#fff', fontWeight: '700' }}>OK</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    gap: 16,
  },
  title: { fontSize: 17, fontWeight: '700' },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  button: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    borderWidth: 1,
    cursor: 'pointer',
  },
});
