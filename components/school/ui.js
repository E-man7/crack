// Small UI pieces shared by the school-ops screens.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type, TOUCH } from '../../constants/typography';

/** Toggle several values: options [{ value, label }] or strings. */
export function MultiChips({ label, options, value = [], onChange, disabled, style }) {
  const c = useColors();
  return (
    <View style={[{ marginBottom: space.md }, style]}>
      {!!label && <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>{label}</Text>}
      <View style={styles.wrap}>
        {options.map((o) => {
          const opt = typeof o === 'string' ? { value: o, label: o } : o;
          const on = value.includes(opt.value);
          return (
            <Pressable key={String(opt.value)} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled }}
              onPress={() => onChange(on ? value.filter((x) => x !== opt.value) : [...value, opt.value])}
              style={[styles.chip, { backgroundColor: on ? c.primary : c.card, borderColor: on ? c.primary : c.border, opacity: disabled ? 0.6 : 1 }]}>
              {on && <Icon name="check" size={14} color="#fff" style={{ marginRight: 4 }} />}
              <Text style={[type.label, { color: on ? '#fff' : c.text }]}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A large tappable tile for hubs. */
export function HubTile({ icon, label, hint, onPress, badge, tone }) {
  const c = useColors();
  const col = tone ? c[tone] : c.primary;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.tile, { backgroundColor: c.card, borderColor: c.border }, pressed && { opacity: 0.85 }]}>
      <View style={[styles.tileIcon, { backgroundColor: `${col}1f` }]}><Icon name={icon} size={22} color={col} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[type.bodyStrong, { color: c.text }]}>{label}</Text>
        {!!hint && <Text style={[type.caption, { color: c.muted }]} numberOfLines={2}>{hint}</Text>}
      </View>
      {badge != null && badge !== 0 && (
        <View style={[styles.count, { backgroundColor: c.danger }]}><Text style={[type.caption, { color: '#fff', fontWeight: '700' }]}>{badge}</Text></View>
      )}
      <Icon name="chevron-right" size={20} color={c.muted} />
    </Pressable>
  );
}

/** A row of segmented tabs inside a page. */
export function Segments({ value, onChange, options }) {
  const c = useColors();
  return (
    <View style={[styles.seg, { borderColor: c.border, backgroundColor: c.card }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={[styles.segItem, on && { backgroundColor: c.primary }]}>
            {!!o.icon && <Icon name={o.icon} size={16} color={on ? '#fff' : c.muted} style={{ marginRight: 4 }} />}
            <Text style={[type.label, { color: on ? '#fff' : c.text }]} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  chip: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH - 8, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 12, margin: 4 },
  tile: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: radius.lg, padding: space.md, marginBottom: space.sm, flexGrow: 1, flexBasis: 300 },
  tileIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  count: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  seg: { flexDirection: 'row', flexWrap: 'wrap', borderWidth: 1, borderRadius: radius.md, padding: 3, marginTop: space.md, alignSelf: 'flex-start' },
  segItem: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, minHeight: TOUCH - 10, borderRadius: radius.sm },
});
