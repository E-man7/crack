// Language and data-saver settings, shown on every role's profile / menu.
import React from 'react';
import { Text, View } from 'react-native';
import { useColors, space } from '../../constants/theme';
import { type } from '../../constants/typography';
import { Badge, Card, Chips, Muted } from '../ui/kit';
import { LANGUAGES, useLanguage, useT } from '../../utils/i18n';
import { useDataSaver } from '../../utils/dataSaver';

export default function AppSettings({ style }) {
  const c = useColors();
  const t = useT();
  const { language, setLanguage } = useLanguage();
  const { mode, active, setMode } = useDataSaver();
  return (
    <Card style={style}>
      <Text style={[type.heading, { color: c.text }]} accessibilityRole="header">{t('settings.title')}</Text>

      <Text style={[type.label, { color: c.text, marginTop: space.md, marginBottom: 6 }]}>{t('settings.language')}</Text>
      <Chips value={language} onChange={setLanguage} options={LANGUAGES} />

      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.lg, marginBottom: 6 }}>
        <Text style={[type.label, { color: c.text, marginRight: 8 }]}>{t('settings.dataSaver')}</Text>
        {active && <Badge label={t('settings.dataSaver.active')} tone="success" icon="leaf" />}
      </View>
      <Chips
        value={mode}
        onChange={setMode}
        options={[
          { value: 'auto', label: t('settings.dataSaver.auto') },
          { value: 'on', label: t('settings.dataSaver.on') },
          { value: 'off', label: t('settings.dataSaver.off') },
        ]}
      />
      <Muted style={{ marginTop: 6 }}>{t('settings.dataSaver.help')}</Muted>
    </Card>
  );
}
