// Draws Alert.alert dialogs on the web (see utils/alertPolyfill.web.js).
// Mounted once in App.js. Shows one dialog at a time, oldest first.
//
//   - Button labels and styles as passed to Alert.alert: 'cancel' is a quiet
//     button, 'destructive' is red, the last other button is the main action.
//   - Enter / Space press the focused button (Enter: the main action when
//     no button has focus); Esc (or a click outside) cancels.
//   - Keyboard focus moves to the main action and is kept inside the dialog.
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { subscribeAlerts, closeAlert } from '../../utils/alertPolyfill';

const COLORS = {
  primary: '#037f8c',
  danger: '#dc2626',
  text: '#111827',
  muted: '#4b5563',
  border: '#d1d5db',
};

export default function WebAlertHost() {
  const [queue, setQueue] = useState([]);
  useEffect(() => subscribeAlerts((q) => setQueue([...q])), []);

  const dialog = queue[0];
  if (!dialog) return null;
  return <Dialog key={dialog.id} dialog={dialog} />;
}

function Dialog({ dialog }) {
  const { width } = useWindowDimensions();
  const mainRef = useRef(null);
  const cardRef = useRef(null);

  const cancel = dialog.buttons.find((b) => b.style === 'cancel');
  const others = dialog.buttons.filter((b) => b !== cancel);
  const main = others[others.length - 1] || cancel;
  // Cancel on the left, actions after it, main action last (rightmost).
  const ordered = cancel ? [cancel, ...others] : others;
  const stacked = ordered.length > 2 || width < 360;

  const idPrefix = `rn-alert-${dialog.id}-btn-`;
  const press = (button) => closeAlert(dialog.id, button);
  const dismiss = () => closeAlert(dialog.id, null);

  useEffect(() => {
    // Move focus into the dialog (to the main action) and back afterwards.
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    const t = setTimeout(() => mainRef.current?.focus?.(), 0);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
      } else if ((e.key === 'Enter' || e.key === ' ') && !e.isComposing) {
        // Enter / Space press the focused dialog button, else Enter presses
        // the main action. Handled here: react-native-web buttons don't
        // reliably react to the keyboard on their own.
        const focusedId = document.activeElement?.id || '';
        const idx = focusedId.startsWith(idPrefix) ? Number(focusedId.slice(idPrefix.length)) : -1;
        if (idx >= 0 && ordered[idx]) {
          e.preventDefault();
          e.stopPropagation();
          press(ordered[idx]);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          press(main);
        }
      } else if (e.key === 'Tab' && cardRef.current) {
        // Keep Tab inside the dialog.
        const items = cardRef.current.querySelectorAll('[role="button"]');
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', onKey, true);
      if (previous && previous.focus) previous.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal transparent visible animationType="fade" onRequestClose={dismiss}>
      <Pressable style={styles.backdrop} onPress={dismiss} accessibilityLabel="Close dialog">
        {/* Inner Pressable: clicks on the card do not close it. */}
        <Pressable
          ref={cardRef}
          onPress={() => {}}
          style={styles.card}
          accessibilityRole="alertdialog"
          accessibilityLabel={dialog.title || dialog.message}
          aria-modal="true"
        >
          {dialog.title ? <Text style={styles.title}>{dialog.title}</Text> : null}
          {dialog.message ? (
            <Text style={[styles.message, !dialog.title && { marginTop: 0 }]} selectable>
              {dialog.message}
            </Text>
          ) : null}

          <View style={[styles.buttons, stacked && styles.buttonsStacked]}>
            {ordered.map((button, i) => {
              const isMain = button === main;
              const isCancel = button.style === 'cancel';
              const danger = button.style === 'destructive';
              const filled = isMain && !isCancel;
              const color = danger ? COLORS.danger : COLORS.primary;
              return (
                <Pressable
                  key={`${i}-${button.text}`}
                  nativeID={`${idPrefix}${i}`}
                  ref={isMain ? mainRef : undefined}
                  onPress={() => press(button)}
                  accessibilityRole="button"
                  style={({ hovered, pressed }) => [
                    styles.button,
                    stacked && styles.buttonStacked,
                    filled
                      ? { backgroundColor: color, borderColor: color }
                      : { backgroundColor: '#fff', borderColor: isCancel ? COLORS.border : color },
                    (hovered || pressed) && { opacity: 0.85 },
                  ]}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      { color: filled ? '#fff' : isCancel ? COLORS.muted : color },
                    ]}
                    numberOfLines={1}
                  >
                    {button.text}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 24, 39, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    cursor: 'default',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
  },
  title: { fontSize: 18, fontWeight: '700', color: COLORS.text },
  message: { fontSize: 15, lineHeight: 22, color: COLORS.muted, marginTop: 8 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 24, flexWrap: 'wrap' },
  buttonsStacked: { flexDirection: 'column-reverse', alignItems: 'stretch' },
  button: {
    minWidth: 96,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonStacked: { width: '100%' },
  buttonText: { fontSize: 15, fontWeight: '600' },
});
