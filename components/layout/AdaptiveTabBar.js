// One tab bar for every role that adapts to the window width (web, tablets,
// phones in landscape). Pass it as the `tabBar` of a bottom-tab navigator and
// set `tabBarPosition` from useNavLayout():
//
//   const nav = useNavLayout();
//   <Tab.Navigator
//     tabBar={props => <AdaptiveTabBar {...props} mode={nav.mode} header={...} menu={[...]} />}
//     screenOptions={{ tabBarPosition: nav.position, ... }}
//   >
//
//   width < 600        'bottom'   the normal bottom tab bar (unchanged)
//   600 – 1199         'rail'     narrow icon rail on the left
//   >= 1200            'sidebar'  sidebar with profile header and labels
//
// It drives the real navigator (tabPress events + navigate), so screens get
// the right `navigation` and tab state survives resizing.
//
// header: { name, subtitle, avatarUrl, onPress }   (rail shows the avatar only)
// menu:   [{ key, label, icon, iconColor?, onPress, danger?, hidden? }]
//         extra actions under the tabs (theme, sign out, other sections). On
//         phones these stay in each role's own hamburger menu.
import React, { useState } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BottomTabBar } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTheme } from '../../app/ThemeContext';
import { MAX_SCALE } from '../../constants/typography';
import { useT } from '../../utils/i18n';

export const NAV_BREAKPOINTS = { rail: 600, sidebar: 1200 };
const RAIL_WIDTH = 84;
const SIDEBAR_WIDTH = 248;

export function useNavLayout() {
  const { width } = useWindowDimensions();
  const mode = width >= NAV_BREAKPOINTS.sidebar ? 'sidebar' : width >= NAV_BREAKPOINTS.rail ? 'rail' : 'bottom';
  return { mode, isSide: mode !== 'bottom', position: mode === 'bottom' ? 'bottom' : 'left' };
}

export default function AdaptiveTabBar({ mode = 'bottom', header, menu = [], ...props }) {
  if (mode === 'bottom') return <BottomTabBar {...props} />;
  return <SideBar mode={mode} header={header} menu={menu} {...props} />;
}

function SideBar({ mode, header, menu, state, descriptors, navigation }) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const dark = !!theme?.isDarkMode;
  const rail = mode === 'rail';
  const t = useT();

  // Colours follow the navigator's own options so each role keeps its look.
  const first = descriptors[state.routes[0].key].options;
  const active = first.tabBarActiveTintColor || '#037f8c';
  const inactive = first.tabBarInactiveTintColor || (dark ? '#BBB' : 'gray');
  const bg = StyleSheet.flatten(first.tabBarStyle)?.backgroundColor || (dark ? '#23262F' : '#fff');
  const border = dark ? '#181A20' : '#e5e7eb';
  const text = dark ? '#F1F1F1' : '#1e293b';
  const muted = dark ? '#94a3b8' : '#64748b';
  const highlight = dark ? 'rgba(255,255,255,0.08)' : 'rgba(3,127,140,0.10)';
  const hover = dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';

  const goTo = (route, focused) => {
    const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
  };

  return (
    <View
      style={[
        styles.bar,
        {
          width: (rail ? RAIL_WIDTH : SIDEBAR_WIDTH) + insets.left,
          paddingLeft: insets.left,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          backgroundColor: bg,
          borderRightColor: border,
        },
      ]}
      accessibilityRole="tablist"
    >
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {header ? (
          <ProfileHeader header={header} rail={rail} active={active} text={text} muted={muted} border={border} hover={hover} />
        ) : null}

        <View style={styles.group}>
          {state.routes.map((route, index) => {
            const focused = state.index === index;
            const options = descriptors[route.key].options;
            const label = typeof options.title === 'string' ? options.title : t(`tab.${route.name}`, null, route.name);
            const color = focused ? active : inactive;
            return (
              <NavItem
                key={route.key}
                rail={rail}
                label={label}
                color={color}
                labelColor={focused ? active : text}
                focused={focused}
                highlight={highlight}
                hover={hover}
                accent={active}
                accessibilityRole="tab"
                icon={options.tabBarIcon?.({ focused, color, size: 22 })}
                onPress={() => goTo(route, focused)}
              />
            );
          })}
        </View>

        <View style={{ flex: 1, minHeight: 16 }} />

        {menu.some(m => !m.hidden) ? (
          <View style={[styles.group, styles.menu, { borderTopColor: border }]}>
            {menu.filter(m => !m.hidden).map(item => (
              <NavItem
                key={item.key}
                rail={rail}
                label={item.label}
                color={item.iconColor || (item.danger ? '#ef4444' : inactive)}
                labelColor={item.danger ? '#ef4444' : text}
                highlight={highlight}
                hover={hover}
                accent={active}
                accessibilityRole="button"
                icon={<Icon name={item.icon} size={22} color={item.iconColor || (item.danger ? '#ef4444' : inactive)} />}
                onPress={item.onPress}
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function ProfileHeader({ header, rail, active, text, muted, border, hover }) {
  const [broken, setBroken] = useState(false);
  const size = rail ? 44 : 64;
  const avatar = header.avatarUrl && !broken ? (
    <Image
      source={{ uri: header.avatarUrl }}
      onError={() => setBroken(true)}
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: active, backgroundColor: '#eee' }}
    />
  ) : (
    <Icon name="account-circle" size={size} color={active} />
  );
  return (
    <Pressable
      onPress={header.onPress}
      disabled={!header.onPress}
      accessibilityRole={header.onPress ? 'button' : undefined}
      accessibilityLabel={header.onPress ? `${header.name || 'Profile'}, open profile` : undefined}
      style={({ hovered }) => [
        styles.header,
        { borderBottomColor: border, paddingVertical: rail ? 14 : 20 },
        hovered && header.onPress ? { backgroundColor: hover } : null,
        header.onPress ? webPointer : null,
      ]}
    >
      {avatar}
      {!rail ? (
        <>
          <Text style={[styles.name, { color: text }]} numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE.dense}>
            {header.name || ''}
          </Text>
          {header.subtitle ? (
            <Text style={[styles.subtitle, { color: muted }]} numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE.dense}>
              {header.subtitle}
            </Text>
          ) : null}
        </>
      ) : null}
    </Pressable>
  );
}

function NavItem({ rail, label, icon, color, labelColor, focused, highlight, hover, accent, onPress, accessibilityRole }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={label}
      accessibilityState={focused !== undefined ? { selected: focused } : undefined}
      style={({ hovered, pressed }) => [
        rail ? styles.railItem : styles.item,
        focused ? { backgroundColor: highlight } : (hovered || pressed) ? { backgroundColor: hover } : null,
        webPointer,
      ]}
    >
      {!rail && focused ? <View style={[styles.indicator, { backgroundColor: accent }]} /> : null}
      <View style={rail ? null : styles.itemIcon}>{icon}</View>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={MAX_SCALE.dense}
        style={rail
          ? [styles.railLabel, { color: focused ? color : labelColor }]
          : [styles.label, { color: labelColor, fontWeight: focused ? '700' : '500' }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const webPointer = Platform.OS === 'web' ? { cursor: 'pointer' } : null;

const styles = StyleSheet.create({
  bar: { height: '100%', borderRightWidth: StyleSheet.hairlineWidth },
  scroll: { flexGrow: 1, paddingBottom: 8 },
  header: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 8, paddingHorizontal: 12 },
  name: { fontSize: 15, fontWeight: '700', marginTop: 8, maxWidth: '100%' },
  subtitle: { fontSize: 12, marginTop: 2, maxWidth: '100%' },
  group: { paddingHorizontal: 8, gap: 2 },
  menu: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 10,
    overflow: 'hidden',
  },
  itemIcon: { width: 28, alignItems: 'center', marginRight: 12 },
  indicator: { position: 'absolute', left: 0, top: 8, bottom: 8, width: 3, borderRadius: 2 },
  label: { fontSize: 14, flexShrink: 1 },
  railItem: { alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 12, minHeight: 56 },
  railLabel: { fontSize: 11, fontWeight: '600', marginTop: 4, textAlign: 'center' },
});
