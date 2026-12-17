// School operations hub: messages, attendance alerts, exams, boarding.
// Shown as the "School" tab for office staff and from the teacher / Director menus.
import React from 'react';
import { View } from 'react-native';
import { space } from '../../constants/theme';
import { InfoBanner } from '../ui/kit';
import { FinPage } from '../finance/ui';
import { useLoad } from '../finance/lib';
import { HubTile } from './ui';
import { rpc, todayKE, useStaffTools } from './lib';

export default function SchoolHub({ navigation }) {
  const tools = useStaffTools();
  const att = useLoad(() => rpc('attendance_alert_summary', { p_day: todayKE() }).catch(() => null), []);
  const board = useLoad(() => (tools?.is_boarding_school ? rpc('boarding_dashboard').catch(() => null) : Promise.resolve(null)), [tools?.is_boarding_school]);
  if (!tools) return <FinPage title="School" loading />;
  if (!tools.staff) return <FinPage title="School"><InfoBanner message="Only school staff can open this." /></FinPage>;
  const a = att.data || {};
  const absent = (a.absent || []).filter((x) => x.kind === 'absent').length;
  const notMarked = (a.all_classes || []).filter((k) => !(a.marked_classes || []).includes(k)).length;
  const b = board.data;
  const go = (name, params) => navigation.navigate(name, params);
  return (
    <FinPage title="School" subtitle="Messages, attendance alerts, exams and boarding." refreshing={att.refreshing} onRefresh={() => { att.refresh(); board.refresh(); }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
        <HubTile icon="message-text-outline" label="Messages" onPress={() => go('SchMessages')}
          hint={tools.can_message ? 'Notices to parents or staff by app and SMS; templates; scheduling' : `Message parents of ${tools.class_teacher_of || 'your class'}; your inbox`} />
        <HubTile icon="bell-alert-outline" label="Attendance today" tone={absent ? 'danger' : 'success'} badge={absent || null}
          hint={`${absent} absent · ${notMarked} class${notMarked === 1 ? '' : 'es'} not marked. Parents are alerted automatically.`}
          onPress={() => go('SchMessages', { tab: 'alerts' })} />
        {tools.can_enter_marks && <HubTile icon="clipboard-text-outline" label="Exams & results"
          hint={tools.can_manage_exams ? 'Set up exams, track marks entry, analyse, report forms, publish' : 'Enter marks, see analysis, write remarks'} onPress={() => go('SchExams')} />}
        {(tools.is_boarding_school || tools.can_manage_boarding) && <HubTile icon="bunk-bed-outline" label="Boarding" tone="warning"
          badge={b ? (b.requests || 0) + (b.overdue || []).length || null : null}
          hint={b ? `${b.boarders} boarders · ${b.out_now} out · ${(b.in_sickbay || []).length} in sick bay` : 'Dorms, roll call, exeats, sick bay, pocket money'}
          onPress={() => go('SchBoarding')} />}
        {!tools.is_boarding_school && tools.can_manage_boarding && <InfoBanner message="Set up dormitories under Boarding to start using roll call and exeats." />}
      </View>
    </FinPage>
  );
}
