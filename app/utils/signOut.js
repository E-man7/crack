// Sign out of the app on this phone. Use this instead of supabase.auth.signOut().
//
// supabase.auth.signOut() keeps the login when it can't reach the server (no
// connection), so the app would reopen in the same account and keep its saved
// data. Here the login is always removed from the phone and every cache is
// wiped, online or not. Only this phone's session is ended ("local"), so
// signing out here doesn't sign the person out of their other devices.
import supabase from '../supabase';
import { clearQueryCache } from '../queryClient';

export async function signOutOfApp() {
  let failed = false;
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    failed = !!error;
  } catch {
    failed = true;
  }
  if (failed) {
    // Offline (or the server refused): end the session on the phone anyway.
    // _removeSession() clears the saved login and emits SIGNED_OUT, which
    // UserContext and the attendance outbox listen for.
    try {
      await supabase.auth._removeSession();
    } catch {
      // fall back to deleting the saved login directly
      try { await supabase.auth.storage?.removeItem?.(supabase.auth.storageKey); } catch { /* ignore */ }
    }
  }
  await clearQueryCache();
}
