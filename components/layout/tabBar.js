// Shared bottom-tab bar sizing.
// The old tab bars forced `height: 60`, which cut into the iPhone home
// indicator and the Android gesture / 3-button navigation bar, and clipped
// labels at large font sizes. This adds the bottom inset and grows with the
// user's font size (labels are capped at MAX_SCALE.dense).
import React from 'react';
import { Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_SCALE } from '../../constants/typography';
import { useT } from '../../utils/i18n';

export function useTabBarStyle(extra = {}) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const labelScale = Math.min(fontScale, MAX_SCALE.dense);
  const content = Math.round(34 + 14 * labelScale); // icon + label
  return {
    height: content + 12 + insets.bottom,
    paddingTop: 6,
    paddingBottom: Math.max(insets.bottom, 6),
    ...extra,
  };
}

export function TabLabel({ children, color, focused }) {
  // Tab names are route names; show them in the chosen language.
  const t = useT();
  const label = typeof children === 'string' ? t(`tab.${children}`, null, children) : children;
  return (
    <Text
      numberOfLines={1}
      maxFontSizeMultiplier={MAX_SCALE.dense}
      style={{ color, fontSize: 11, fontWeight: focused ? '700' : '500', marginTop: 2 }}
    >
      {label}
    </Text>
  );
}

// tabBarLabel option: ({ color, focused, children }) => <TabLabel .../>
export const renderTabLabel = ({ color, focused, children }) => (
  <TabLabel color={color} focused={focused}>{children}</TabLabel>
);
