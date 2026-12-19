// School operations hub: messages, attendance alerts, exams, boarding.
// Shown as the "School" tab for office staff and from the teacher / Director menus.
import React from 'react';
import { View } from 'react-native';
import { space } from '../../constants/theme';
import { InfoBanner } from '../ui/kit';
import { FinPage } from '../finance/ui';
import { useLoad } from '../finance/lib';
import { HubTile } from './ui';
import { CampusBar } from './Campuses';
import { SubscriptionBanner } from './Billing';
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
    <FinPage title="School" subtitle="Messages, attendance, exams, insights, AI tools, transport and boarding." refreshing={att.refreshing} onRefresh={() => { att.refresh(); board.refresh(); }}>
      <CampusBar navigation={navigation} />
      <SubscriptionBanner sub={tools.subscription} onOpen={tools.is_director || tools.is_platform_admin ? () => go('SchBilling') : null} />
      {tools.subscription?.state === 'locked' && !tools.is_platform_admin ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
          <HubTile icon="card-account-details-star-outline" label="School360 plan" tone="danger" hint="See the invoice and pay by M-PESA" onPress={() => go('SchBilling')} />
        </View>
      ) : (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.md }}>
        {tools.is_platform_admin && <HubTile icon="shield-crown-outline" label="School360 console" tone="info"
          hint="All schools, plans, trial, billing a term, payments" onPress={() => go('SchPlatform')} />}
        {!!tools.group && <HubTile icon="office-building-marker-outline" label={tools.group.name || 'School group'} tone="info" badge={tools.group.waiting || null}
          hint={tools.group.waiting ? `${tools.group.waiting} waiting for head office approval` : 'All branches: reports, approvals, setup, transfers, head-office staff'}
          onPress={() => go('SchGroup', tools.group.waiting ? { tab: 'approvals' } : undefined)} />}
        {tools.can_finance && <HubTile icon="cash-register" label="Fees & finance" tone="success"
          hint="Fee desk, who owes, reminders, statements, fee structure, reports" onPress={() => go('FinHome')} />}
        {!tools.can_finance && tools.can_setup_fees && <HubTile icon="file-table-outline" label="Fee structure" tone="success"
          hint="Fee items (Tuition, Bus, Uniform …) and what each class pays" onPress={() => go('FinBilling')} />}
        {tools.can_approve_accounts && <HubTile icon="account-key-outline" label="Accounts & invites" tone={tools.accounts_waiting ? 'danger' : 'info'} badge={tools.accounts_waiting || null}
          hint={tools.accounts_waiting ? 'People are waiting for you to check who they are' : 'Invite parents, teachers and drivers with a code; approve people who ask'}
          onPress={() => go('SchAccounts', tools.accounts_waiting ? undefined : { tab: 'invite' })} />}
        <HubTile icon="message-text-outline" label="Messages" onPress={() => go('SchMessages')}
          hint={tools.can_message ? 'Notices to parents or staff by app and SMS; templates; scheduling' : `Message parents of ${tools.class_teacher_of || 'your class'}; your inbox`} />
        {(!!tools.tsc || tools.can_review_chat) && <HubTile icon="forum-outline" label="Chat with parents" tone="info" badge={tools.chat_unread || null}
          hint={tools.tsc ? 'Private messages with parents of the learners you teach, with quiet hours' : 'Review reported conversations, set quiet hours'}
          onPress={() => go('SchChat')} />}
        <HubTile icon="account-clock-outline" label="Staff attendance & leave" tone="success" badge={tools.leave_waiting || null}
          hint={tools.leave_waiting ? 'Leave requests are waiting for a decision' : tools.can_message ? 'Who is in today, leave requests, clock-in screen, report' : 'Clock in and out, ask for leave'}
          onPress={() => go('SchStaff', tools.leave_waiting ? { tab: 'leave' } : undefined)} />
        <HubTile icon="bell-alert-outline" label="Attendance today" tone={absent ? 'danger' : 'success'} badge={absent || null}
          hint={`${absent} absent · ${notMarked} class${notMarked === 1 ? '' : 'es'} not marked. Parents are alerted automatically.`}
          onPress={() => go('SchMessages', { tab: 'alerts' })} />
        {tools.can_enter_marks && <HubTile icon="clipboard-text-outline" label="Exams & results"
          hint={tools.can_manage_exams ? 'Set up exams, track marks entry, analyse, report forms, publish' : 'Enter marks, see analysis, write remarks'} onPress={() => go('SchExams')} />}
        {tools.can_enter_marks && <HubTile icon="clipboard-check-multiple-outline" label="CBE assessment" tone="success"
          hint="Rate learners strand by strand, competencies and values, report cards, KEMIS export" onPress={() => go('SchCbe')} />}
        <HubTile icon="calendar-account-outline" label="Parent–teacher meetings" tone="info"
          hint={tools.can_message ? 'Families book a time; teachers call the next family on the day' : 'Meetings you host and your queue on the day'} onPress={() => go('SchMeetings')} />
        <HubTile icon="soccer" label="Clubs & sports" hint="Sign-ups, teams, fixtures and results" onPress={() => go('SchClubs')} />
        {tools.can_issue_certificates && <HubTile icon="certificate-outline" label="Certificates & transcripts" tone="info"
          hint="Leaving certificates and transcripts with a QR code to check them" onPress={() => go('SchCertificates')} />}
        <HubTile icon="timetable" label={tools.can_manage_timetable ? 'Timetable & cover' : 'Timetable & my cover'} tone="info"
          hint={tools.can_manage_timetable ? 'Generate, edit by hand, lock lessons, arrange substitutes' : 'School timetable and cover lessons you have been given'}
          onPress={() => go('ScheduleManagement')} />
        <HubTile icon="file-sign" label="Forms & RSVPs" tone="info"
          hint={tools.can_send_forms ? 'Permission slips, consent forms, sign-ups, event and PTA invitations parents sign in the app' : 'Forms sent to your classes and who has replied'}
          onPress={() => go('SchForms')} />
        {tools.can_see_brief && <HubTile icon="clipboard-pulse-outline" label="Daily brief" tone="success"
          hint="Money in, attendance, transport and boarding today. SMS to the Director at 18:30." onPress={() => go('SchBrief')} />}
        {(tools.can_view_insights || !!tools.class_teacher_of) && <HubTile icon="chart-line-variant" label="Early warnings" tone="danger"
          hint={tools.can_view_insights ? 'Students and classes slipping in attendance or marks, with an AI brief' : `Students in ${tools.class_teacher_of} who are slipping`}
          onPress={() => go('SchWarnings')} />}
        {tools.can_use_ai && <HubTile icon="creation" label="AI teaching tools" tone="info"
          hint="Lesson plans and schemes of work (KICD), question papers with marking schemes, marking help" onPress={() => go('SchAi')} />}
        <HubTile icon="gavel" label="Discipline & conduct" tone={tools.can_manage_discipline ? 'danger' : undefined}
          hint={tools.can_manage_discipline ? 'Incidents, actions, suspensions, merits; students to watch' : 'Record an incident or a merit; your class’s record'}
          onPress={() => go('SchConduct')} />
        <HubTile icon="heart-pulse" label="Health" tone={tools.can_sickbay ? 'success' : undefined}
          hint={tools.can_sickbay ? 'Health records, alerts, medicines, sick bay' : 'Allergies and conditions of the students you teach'}
          onPress={() => go('SchHealth')} />
        {tools.can_run_payroll && <HubTile icon="cash-multiple" label="Payroll" tone="warning" badge={tools.payroll_waiting || null}
          hint={tools.payroll_waiting ? 'A payroll is waiting for your approval' : 'Salaries, PAYE, NSSF, SHIF, housing levy, payslips, P9'} onPress={() => go('SchPayroll')} />}
        {tools.has_payslips && <HubTile icon="file-document-outline" label="My payslips" hint="Your payslips and P9" onPress={() => go('SchMyPayslips')} />}
        {tools.can_manage_admissions && <HubTile icon="account-plus-outline" label="Admissions" tone="success" badge={tools.admissions_new || null}
          hint="Online applications, interviews and entrance tests, offer letters, enrol new students" onPress={() => go('SchAdmissions')} />}
        <HubTile icon="bookshelf" label="Library" tone={tools.can_manage_library ? 'info' : undefined}
          hint={tools.can_manage_library ? 'Issue and return, catalogue, class textbook sets, overdue books, fines' : 'Search the catalogue, see what a student has out'}
          onPress={() => go('SchLibrary')} />
        <HubTile icon="warehouse" label="Stores & inventory" tone={tools.can_manage_stores ? 'warning' : undefined}
          hint={tools.can_manage_stores ? 'Stock in and out, requisitions, stock take, asset register, reports' : 'Request supplies for your department or class'}
          onPress={() => go('SchStores')} />
        <HubTile icon="bus-school" label="Bus register" tone={tools.has_bus_duty ? 'warning' : undefined}
          hint={tools.has_bus_duty ? 'You are on bus duty today: mark children on and off' : 'Mark riders on and off, hand-overs, QR bus cards'}
          onPress={() => go('SchBus')} />
        {(tools.is_boarding_school || tools.can_manage_boarding) && <HubTile icon="bunk-bed-outline" label="Boarding" tone="warning"
          badge={b ? (b.requests || 0) + (b.overdue || []).length || null : null}
          hint={b ? `${b.boarders} boarders · ${b.out_now} out · ${(b.in_sickbay || []).length} in sick bay` : 'Dorms, roll call, exeats, sick bay, pocket money'}
          onPress={() => go('SchBoarding')} />}
        {!tools.is_boarding_school && tools.can_manage_boarding && <InfoBanner message="Set up dormitories under Boarding to start using roll call and exeats." />}
        {tools.can_giving && <HubTile icon="hand-heart-outline" label="Fundraising & alumni" tone="success"
          hint="Appeals people give to by M-PESA, a share link, gifts at the office, the alumni register" onPress={() => go('SchGiving')} />}
        {tools.is_director && tools.subscription && tools.subscription.state !== 'free' && <HubTile icon="card-account-details-star-outline" label="School360 plan"
          hint="Your plan, invoices, pay by M-PESA" onPress={() => go('SchBilling')} />}
      </View>
      )}
    </FinPage>
  );
}
