// A tool screen opened on top of another area (e.g. the Director's Import or
// Fee desk): one status-bar-safe header with a back button, the tool below.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../layout/Screen';
import { useColors, space } from '../../constants/theme';
import { type, TOUCH } from '../../constants/typography';

export function StackPage({ title, navigation, children }) {
  const c = useColors();
  return (
    <Screen bottom={false}>
      <View style={[styles.bar, { backgroundColor: c.card, borderBottomColor: c.border }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.back}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Icon name="arrow-left" size={24} color={c.text} />
        </Pressable>
        <Text style={[type.heading, { color: c.text, flex: 1 }]} numberOfLines={1} accessibilityRole="header">{title}</Text>
      </View>
      {children}
    </Screen>
  );
}

/** Wrap a tool component as a stack screen with a back header. */
export const asStackPage = (Component, title, props = {}) => {
  function Page({ navigation, route }) {
    return (
      <StackPage title={title} navigation={navigation}>
        <Component {...props} {...(route?.params || {})} />
      </StackPage>
    );
  }
  Page.displayName = `StackPage(${title})`;
  return Page;
};

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
});
