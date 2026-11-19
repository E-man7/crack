// react-native-web ships Alert.alert as an empty function, so on the web every
// Alert.alert(...) in the app did nothing: messages never showed and confirm
// dialogs (Sign Out, Delete, Cancel trip, ...) never ran their action.
//
// This swaps in the browser's own dialogs. Every call in the app has at most
// two buttons, which maps onto window.confirm:
//   - 0 or 1 button  → window.alert, then that button's onPress
//   - 2 buttons      → window.confirm; OK runs the non-cancel button,
//                      Cancel runs the cancel button (or options.onDismiss)
// A third button, if one is ever added, is not offered on the web.
//
// Imported once from app/_layout.tsx. Native platforms use the empty
// alertPolyfill.js instead and keep the real Alert.
import { Alert } from 'react-native';

function webAlert(title, message, buttons, options) {
  if (typeof window === 'undefined') return; // static rendering

  const text = [title, message].filter(Boolean).join('\n\n');
  const list = Array.isArray(buttons) ? buttons.filter(Boolean) : [];
  // Native runs onPress after the dialog closes; keep that order for callers
  // that set state right after Alert.alert().
  const run = (fn) => { if (typeof fn === 'function') setTimeout(fn, 0); };

  if (list.length <= 1) {
    window.alert(text);
    run(list[0]?.onPress);
    return;
  }

  const cancel = list.find(b => b.style === 'cancel') || list[0];
  const action = [...list].reverse().find(b => b !== cancel);
  if (window.confirm(text)) {
    run(action?.onPress);
  } else {
    run(cancel.onPress || options?.onDismiss);
  }
}

Alert.alert = webAlert;
