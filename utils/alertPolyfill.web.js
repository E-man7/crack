// react-native-web ships Alert.alert as an empty function, so on the web every
// Alert.alert(...) did nothing: messages never showed and confirm dialogs
// (Sign Out, Delete, Cancel trip, ...) never ran their action.
//
// This makes Alert.alert work on the web with the same arguments as on phones:
//   Alert.alert(title, message?, buttons?, options?)
// Dialogs are queued here and drawn in-app by components/ui/WebAlertHost.web.js
// (mounted once in App.js), with the real button labels and styles
// ('cancel', 'destructive', default). Until that host has mounted, the
// browser's own alert / confirm boxes are used as a fallback.
//
// Imported once from App.js. Native platforms use the empty alertPolyfill.js.
import { Alert } from 'react-native';

let nextId = 1;
let queue = [];
const listeners = new Set();
let hostCount = 0;

const emit = () => listeners.forEach((fn) => fn(queue));

/** Used by WebAlertHost: get notified when the queue changes. */
export function subscribeAlerts(fn) {
  hostCount += 1;
  listeners.add(fn);
  fn(queue);
  return () => {
    listeners.delete(fn);
    hostCount -= 1;
  };
}

// Native runs onPress after the dialog closes; keep that order for callers
// that change state right after Alert.alert().
const run = (fn) => { if (typeof fn === 'function') setTimeout(fn, 0); };

/** Used by WebAlertHost: close dialog `id`, pressing `button` (or dismissing). */
export function closeAlert(id, button) {
  const dialog = queue.find((d) => d.id === id);
  if (!dialog) return;
  queue = queue.filter((d) => d.id !== id);
  emit();
  if (button) {
    run(button.onPress);
    return;
  }
  // Dismissed (Esc / click outside): behave like the cancel button; a lone
  // "OK" still runs its action; otherwise tell the caller it was dismissed.
  const cancel = dialog.buttons.find((b) => b.style === 'cancel');
  if (cancel) run(cancel.onPress);
  else if (dialog.buttons.length === 1) run(dialog.buttons[0].onPress);
  else run(dialog.options?.onDismiss);
}

// Browser boxes, only before the in-app host is mounted.
function browserFallback(title, message, buttons, options) {
  const text = [title, message].filter(Boolean).join('\n\n');
  if (buttons.length <= 1) {
    window.alert(text);
    run(buttons[0]?.onPress);
    return;
  }
  const cancel = buttons.find((b) => b.style === 'cancel') || buttons[0];
  const action = [...buttons].reverse().find((b) => b !== cancel);
  if (window.confirm(text)) run(action?.onPress);
  else run(cancel.onPress || options?.onDismiss);
}

function webAlert(title, message, buttons, options) {
  if (typeof window === 'undefined') return; // not in a browser
  const list = (Array.isArray(buttons) ? buttons.filter(Boolean) : []);
  const finalButtons = list.length ? list : [{ text: 'OK' }];

  if (hostCount === 0) {
    browserFallback(title, message, finalButtons, options);
    return;
  }
  queue = [...queue, {
    id: nextId++,
    title: title == null ? '' : String(title),
    message: message == null ? '' : String(message),
    buttons: finalButtons.map((b) => ({ ...b, text: b.text ?? 'OK' })),
    options,
  }];
  emit();
}

Alert.alert = webAlert;
