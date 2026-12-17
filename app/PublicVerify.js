// Public page behind the QR code on receipts, invoices and clearance
// certificates (school360://verify/CODE or https://…/verify/CODE). No sign-in.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import Screen from '../components/layout/Screen';
import VerifyDocument from '../components/finance/VerifyDocument';
import { useColors, space } from '../constants/theme';
import { type, TOUCH } from '../constants/typography';

export default function PublicVerify({ navigation, route }) {
  const c = useColors();
  const back = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('SignIn'));
  return (
    <Screen bottom={false}>
      <View style={[styles.bar, { backgroundColor: c.card, borderBottomColor: c.border }]}>
        <Pressable onPress={back} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="arrow-left" size={24} color={c.text} />
        </Pressable>
        <Text style={[type.heading, { color: c.text, flex: 1 }]} accessibilityRole="header">School360 · Document check</Text>
      </View>
      <VerifyDocument route={route} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  back: { minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs },
});
