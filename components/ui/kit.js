// Shared building blocks so every role's screens look and behave the same:
// cards, buttons, badges, empty states, error banners, loading skeletons and
// form fields. Colours come from constants/theme.js (light + dark).
//
// All text scales with the user's font-size setting; nothing here has a fixed
// height that would clip larger text (minHeight + padding instead).
import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View,
} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useColors, radius, space } from '../../constants/theme';
import { type, TOUCH, MAX_SCALE } from '../../constants/typography';

export function Card({ children, style, padded = true, onPress, accessibilityLabel }) {
  const c = useColors();
  const base = [styles.card, { backgroundColor: c.card, borderColor: c.border }, padded && styles.cardPad, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [...base, pressed && { opacity: 0.85 }]}
    >
      {children}
    </Pressable>
  );
}

export function Title({ children, style }) {
  const c = useColors();
  return <Text accessibilityRole="header" style={[type.title, { color: c.text }, style]}>{children}</Text>;
}

export function SectionTitle({ children, right, style }) {
  const c = useColors();
  return (
    <View style={[styles.rowBetween, { marginTop: space.lg, marginBottom: space.sm }, style]}>
      <Text accessibilityRole="header" style={[type.heading, { color: c.text, flexShrink: 1 }]}>{children}</Text>
      {right}
    </View>
  );
}

export function Muted({ children, style, numberOfLines }) {
  const c = useColors();
  return <Text numberOfLines={numberOfLines} style={[type.body, { color: c.muted }, style]}>{children}</Text>;
}

const BUTTON_TONES = {
  primary: (c) => ({ bg: c.primary, fg: '#fff', border: c.primary }),
  secondary: (c) => ({ bg: c.card, fg: c.text, border: c.border }),
  danger: (c) => ({ bg: c.danger, fg: '#fff', border: c.danger }),
  success: (c) => ({ bg: c.success, fg: '#fff', border: c.success }),
  ghost: (c) => ({ bg: 'transparent', fg: c.primary, border: 'transparent' }),
};

export function Button({
  label, onPress, icon, tone = 'primary', loading = false, disabled = false, style, small = false, testID,
}) {
  const c = useColors();
  const t = BUTTON_TONES[tone](c);
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: loading }}
      style={({ pressed }) => [
        styles.button,
        small && styles.buttonSmall,
        { backgroundColor: t.bg, borderColor: t.border, opacity: off ? 0.55 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading
        ? <ActivityIndicator size="small" color={t.fg} />
        : icon ? <MaterialCommunityIcons name={icon} size={small ? 16 : 20} color={t.fg} /> : null}
      {!!label && (
        <Text
          maxFontSizeMultiplier={MAX_SCALE.compact}
          style={[small ? type.label : type.bodyStrong, { color: t.fg, marginLeft: icon || loading ? 8 : 0 }]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const BADGE_TONES = {
  neutral: (c) => [c.cardAlt, c.muted],
  success: (c) => [c.successSoft, c.success],
  warning: (c) => [c.warningSoft, c.warning],
  danger: (c) => [c.dangerSoft, c.danger],
  info: (c) => [c.infoSoft, c.info],
  primary: (c) => [c.primarySoft, c.primary],
};

export function Badge({ label, tone = 'neutral', icon, style }) {
  const c = useColors();
  const [bg, fg] = BADGE_TONES[tone](c);
  return (
    <View style={[styles.badge, { backgroundColor: bg }, style]}>
      {icon ? <MaterialCommunityIcons name={icon} size={13} color={fg} style={{ marginRight: 4 }} /> : null}
      <Text maxFontSizeMultiplier={MAX_SCALE.dense} style={[type.caption, { color: fg, fontWeight: '700' }]}>{label}</Text>
    </View>
  );
}

/** Shown when a list has nothing in it: an icon, what's missing, what to do. */
export function EmptyState({ icon = 'inbox-outline', title, message, actionLabel, onAction, style }) {
  const c = useColors();
  return (
    <View style={[styles.empty, style]} accessibilityRole="summary">
      <View style={[styles.emptyIcon, { backgroundColor: c.primarySoft }]}>
        <MaterialCommunityIcons name={icon} size={32} color={c.primary} />
      </View>
      {!!title && <Text style={[type.heading, { color: c.text, textAlign: 'center', marginTop: space.md }]}>{title}</Text>}
      {!!message && <Text style={[type.body, { color: c.muted, textAlign: 'center', marginTop: space.xs }]}>{message}</Text>}
      {!!actionLabel && <Button label={actionLabel} onPress={onAction} style={{ marginTop: space.lg }} />}
    </View>
  );
}

/** Red banner with the error and a retry action. */
export function ErrorBanner({ message, onRetry, style }) {
  const c = useColors();
  if (!message) return null;
  return (
    <Pressable
      onPress={onRetry}
      disabled={!onRetry}
      accessibilityRole={onRetry ? 'button' : 'alert'}
      style={[styles.banner, { backgroundColor: c.dangerSoft }, style]}
    >
      <MaterialCommunityIcons name="alert-circle-outline" size={20} color={c.danger} />
      <Text style={[type.body, { color: c.danger, marginLeft: 8, flex: 1 }]}>
        {message}{onRetry ? ' Tap to retry.' : ''}
      </Text>
    </Pressable>
  );
}

export function InfoBanner({ message, icon = 'information-outline', tone = 'info', style, children }) {
  const c = useColors();
  const [bg, fg] = BADGE_TONES[tone](c);
  return (
    <View style={[styles.banner, { backgroundColor: bg }, style]}>
      <MaterialCommunityIcons name={icon} size={20} color={fg} />
      <View style={{ marginLeft: 8, flex: 1 }}>
        {!!message && <Text style={[type.body, { color: c.text }]}>{message}</Text>}
        {children}
      </View>
    </View>
  );
}

/** Grey placeholder block that gently pulses while content loads. */
export function Skeleton({ width = '100%', height = 14, style, rounded = radius.sm }) {
  const c = useColors();
  const pulse = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0.5, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: rounded, backgroundColor: c.skeleton, opacity: pulse }, style]}
    />
  );
}

/** A few card-shaped skeletons: use instead of a bare spinner for lists. */
export function SkeletonList({ count = 4, style }) {
  return (
    <View style={style} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }).map((_, i) => (
        <Card key={i} style={{ marginBottom: space.md }}>
          <Skeleton width="55%" height={16} />
          <Skeleton width="85%" style={{ marginTop: 10 }} />
          <Skeleton width="40%" style={{ marginTop: 8 }} />
        </Card>
      ))}
    </View>
  );
}

export function StatTile({ label, value, icon, tone = 'primary', style }) {
  const c = useColors();
  const [bg, fg] = BADGE_TONES[tone](c);
  return (
    <Card style={[styles.stat, style]}>
      {icon ? (
        <View style={[styles.statIcon, { backgroundColor: bg }]}>
          <MaterialCommunityIcons name={icon} size={20} color={fg} />
        </View>
      ) : null}
      <Text style={[type.title, { color: c.text, marginTop: icon ? 8 : 0 }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[type.caption, { color: c.muted }]} numberOfLines={2}>{label}</Text>
    </Card>
  );
}

export function Field({ label, hint, error, style, inputStyle, ...props }) {
  const c = useColors();
  return (
    <View style={[{ marginBottom: space.md }, style]}>
      {!!label && <Text style={[type.label, { color: c.text, marginBottom: 6 }]}>{label}</Text>}
      <TextInput
        placeholderTextColor={c.muted}
        accessibilityLabel={label}
        {...props}
        style={[
          styles.input,
          type.body,
          { backgroundColor: c.input, borderColor: error ? c.danger : c.border, color: c.text },
          inputStyle,
        ]}
      />
      {!!error && <Text style={[type.caption, { color: c.danger, marginTop: 4 }]}>{error}</Text>}
      {!error && !!hint && <Text style={[type.caption, { color: c.muted, marginTop: 4 }]}>{hint}</Text>}
    </View>
  );
}

/** Single-choice chips (filters, small option sets). */
export function Chips({ options, value, onChange, style }) {
  const c = useColors();
  return (
    <View style={[styles.chips, style]}>
      {options.map((o) => {
        const opt = typeof o === 'string' ? { value: o, label: o } : o;
        const on = opt.value === value;
        return (
          <Pressable
            key={String(opt.value)}
            onPress={() => onChange(opt.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={[
              styles.chip,
              { backgroundColor: on ? c.primary : c.card, borderColor: on ? c.primary : c.border },
            ]}
          >
            {opt.icon ? <MaterialCommunityIcons name={opt.icon} size={16} color={on ? '#fff' : c.muted} style={{ marginRight: 6 }} /> : null}
            <Text maxFontSizeMultiplier={MAX_SCALE.compact} style={[type.label, { color: on ? '#fff' : c.text }]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius.lg },
  cardPad: { padding: space.lg },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  button: {
    minHeight: TOUCH + 4, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.lg,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
  },
  buttonSmall: { minHeight: TOUCH - 8, paddingHorizontal: space.md },
  badge: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: space.xl },
  emptyIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.md, padding: space.md },
  stat: { flex: 1, minWidth: 140, margin: space.xs },
  statIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: TOUCH + 4, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 },
  chip: {
    flexDirection: 'row', alignItems: 'center', minHeight: TOUCH - 4, borderWidth: 1,
    borderRadius: radius.pill, paddingHorizontal: 14, margin: 4,
  },
});

/** Whole-page loading placeholder: a title bar and a few cards. */
export function PageSkeleton({ cards = 4, style }) {
  return (
    <View style={[{ padding: space.lg, width: '100%', maxWidth: 1000, alignSelf: 'center' }, style]}>
      <Skeleton width="45%" height={26} />
      <Skeleton width="30%" style={{ marginTop: 10, marginBottom: space.lg }} />
      <SkeletonList count={cards} />
    </View>
  );
}
