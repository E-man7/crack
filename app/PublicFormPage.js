// Public page behind the private reply link in form / RSVP SMS messages (…/form/<token>). No sign-in.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../components/layout/Screen';
import { PublicForm } from '../components/school/Forms';
import { useColors, space } from '../constants/theme';
import { type, TOUCH } from '../constants/typography';

export default function PublicFormPage({ navigation, route }) {
  const c = useColors();
  const back = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('SignIn'));
  return (
    <Screen bottom={false}>
      <View style={[styles.bar, { backgroundColor: c.card, borderBottomColor: c.border }]}>
        <Pressable onPress={back} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="arrow-left" size={24} color={c.text} />
        </Pressable>
        <Text style={[type.heading, { color: c.text, flex: 1 }]} accessibilityRole="header">School360 · Reply to the school</Text>
      </View>
      <PublicForm token={route?.params?.token} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
});
