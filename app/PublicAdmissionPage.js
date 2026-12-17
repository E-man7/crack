// Public admission pages (no sign-in): the application form (…/apply/<code>) and the family's
// tracking / offer page (…/application/<token>) linked from the SMS.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../components/layout/Screen';
import { ApplicationTrack, PublicApply } from '../components/school/Admissions';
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

export function PublicApplyPage({ navigation, route }) {
  return (
    <Screen bottom={false}>
      <Bar navigation={navigation} title="School360 · Apply for admission" />
      <PublicApply code={route?.params?.code} onSubmitted={(token) => navigation.replace('ApplicationTrack', { token })} />
    </Screen>
  );
}

export function ApplicationTrackPage({ navigation, route }) {
  return (
    <Screen bottom={false}>
      <Bar navigation={navigation} title="School360 · Your application" />
      <ApplicationTrack token={route?.params?.token} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
});
