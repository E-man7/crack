// Status bar that only applies while its screen is focused.
// Tab screens stay mounted when you switch tabs; without this the last screen
// that mounted would keep controlling the status bar on every other screen.
import React, { useContext, useEffect, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';

export function useOptionalIsFocused() {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => (navigation ? navigation.isFocused() : true));
  useEffect(() => {
    if (!navigation) return undefined;
    setFocused(navigation.isFocused());
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => { offFocus(); offBlur(); };
  }, [navigation]);
  return focused;
}

export default function FocusAwareStatusBar(props) {
  const focused = useOptionalIsFocused();
  // Android draws edge-to-edge: the bar itself is transparent and the screen's
  // background shows through, so only the icon style matters.
  return focused ? <StatusBar translucent animated {...props} /> : null;
}
