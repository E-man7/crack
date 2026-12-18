// Public fundraising and alumni pages (no sign-in): …/give/<campaign code> and …/alumni/<school code>.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../components/layout/Screen';
import { PublicAlumni, PublicGive } from '../components/school/Giving';
import { useColors, space } from '../constants/theme';
import { type, TOUCH } from '../constants/typography';

function Bar({ navigation, title }) {
  const c = useColors();
  const back = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('SignIn'));
  return (
    <View style={[styles.bar, { backgroundColor: c.card, borderBottomColor: c.border }]}>
      <Pressable onPress={back} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
        <Icon name="arrow-left" size={24} color={c.text} />
      </Pressable>
      <Text style={[type.heading, { color: c.text, flex: 1 }]} accessibilityRole="header">{title}</Text>
    </View>
  );
}

export function PublicGivePage({ navigation, route }) {
  return (
    <Screen bottom={false}>
      <Bar navigation={navigation} title="School360 · Give" />
      <PublicGive code={route?.params?.code} />
    </Screen>
  );
}

export function PublicAlumniPage({ navigation, route }) {
  return (
    <Screen bottom={false}>
      <Bar navigation={navigation} title="School360 · Alumni" />
      <PublicAlumni code={route?.params?.code} onGive={(code) => navigation.navigate('PublicGive', { code })} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
});
