// Registers this phone for push for whoever is signed in, and opens the right
// screen when a notification is tapped.
import { useEffect, useRef, useState } from 'react';
import { createNavigationContainerRef } from '@react-navigation/native';
import { useUser } from '../context/UserContext';
import { onNotificationTap, registerForPushNotifications } from '../../utils/pushNotifications';

export const navigationRef = createNavigationContainerRef();

// Where a tapped notification goes: [root screen, params] for navigate().
export function pushTarget(role, data = {}) {
  const family = role === 'parent' || role === 'student';
  if (family) {
    if (data.type === 'chat' && role === 'parent') return ['Home', { screen: 'ParentChat', params: { threadId: data.thread }, initial: false }];
    if (data.type === 'transport') return ['Home', { screen: 'TripMonitor', initial: false }];
    return ['Home', { screen: 'Main', params: { screen: 'Notifications' } }];
  }
  if (role === 'teacher') {
    if (data.type === 'chat') return ['TeacherTabs', { screen: 'SchChat', params: { threadId: data.thread }, initial: false }];
    if (data.type === 'leave') return ['TeacherTabs', { screen: 'SchStaff', initial: false }];
    return ['TeacherTabs', { screen: 'Main', params: { screen: 'Notifications' } }];
  }
  if (role === 'admin') {
    if (data.type === 'leave') return ['AdminHome', { screen: 'SchStaff', initial: false }];
    if (data.type === 'office') return ['AdminHome', { screen: 'SchHub', initial: false }];
    return ['AdminHome', { screen: 'SchMessages', initial: false }];
  }
  return null;
}

/** Mount once inside the NavigationContainer. */
export default function PushBridge() {
  const { session, user } = useUser();
  const ready = session && user?.id === session.user.id ? user : null;
  const role = ready?.role || null;
  const [tap, setTap] = useState(null);
  const done = useRef(null);

  useEffect(() => onNotificationTap((data) => setTap({ data })), []);

  useEffect(() => {
    if (!role) return;
    registerForPushNotifications().catch((e) => console.warn('Push registration failed:', e?.message || e));
  }, [role, ready?.id]);

  useEffect(() => {
    if (!tap || !role || done.current === tap) return undefined;
    // The container may still be opening when the tap started the app.
    let timer;
    const go = (tries) => {
      if (!navigationRef.isReady()) { if (tries) timer = setTimeout(() => go(tries - 1), 250); return; }
      done.current = tap;
      const target = pushTarget(role, tap.data);
      if (target) navigationRef.navigate(...target);
    };
    go(40);
    return () => clearTimeout(timer);
  }, [tap, role]);

  return null;
}
