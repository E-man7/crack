// Web replacement for react-native-web's RefreshControl (swapped in by
// metro.config.js, so no screen imports this directly).
//
// On the web there is no pull-to-refresh: react-native-web's RefreshControl
// just renders the list. This one renders the list plus a small refresh button
// in its top-right corner, so every screen that offers pull-to-refresh on
// phones (ScrollView refreshControl or FlatList onRefresh) can be refreshed
// with the mouse or keyboard too. The button only shows on tablet / desktop
// widths, where the phone layout's top-right menu button is hidden.
//
// Imports come straight from react-native-web's module files, not from
// 'react-native': its index loads RefreshControl, which is this file, so going
// through it would be a circular import.
import React from 'react';
import ActivityIndicator from 'react-native-web/dist/exports/ActivityIndicator';
import Pressable from 'react-native-web/dist/exports/Pressable';
import StyleSheet from 'react-native-web/dist/exports/StyleSheet';
import Text from 'react-native-web/dist/exports/Text';
import View from 'react-native-web/dist/exports/View';
import useWindowDimensions from 'react-native-web/dist/exports/useWindowDimensions';

const MIN_WIDTH = 600; // same as the sidebar / rail breakpoint (AdaptiveTabBar)

export default function RefreshControl(props) {
  const {
    refreshing,
    onRefresh,
    enabled,
    tintColor,
    colors,
    progressViewOffset,
    // unused native-only props
    progressBackgroundColor, size, title, titleColor,
    style,
    children,
    ...rest
  } = props;
  const { width } = useWindowDimensions();
  const show = typeof onRefresh === 'function' && enabled !== false && width >= MIN_WIDTH;
  const color = tintColor || colors?.[0] || '#037f8c';

  return (
    <View {...rest} style={style}>
      {children}
      {show ? (
        <Pressable
          onPress={() => { if (!refreshing) onRefresh(); }}
          disabled={!!refreshing}
          accessibilityRole="button"
          accessibilityLabel={refreshing ? 'Refreshing' : 'Refresh'}
          style={({ hovered }) => [
            styles.button,
            { top: 12 + (progressViewOffset || 0) },
            hovered && !refreshing ? styles.hovered : null,
          ]}
        >
          {refreshing
            ? <ActivityIndicator size="small" color={color} />
            : <Text style={[styles.glyph, { color }]} selectable={false}>{'\u21BB'}</Text>}
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,0,0,0.12)',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    zIndex: 20,
  },
  hovered: { backgroundColor: '#ffffff', shadowOpacity: 0.2 },
  glyph: { fontSize: 20, lineHeight: 22, fontWeight: '700' },
});
