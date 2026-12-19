// Registers the school-operations screens (messages, exams, boarding) on a
// stack navigator, each with a back header. Route params become props.
import React from 'react';
import { StackPage } from '../admin/StackPage';
import SchoolHub from './SchoolHub';
import Accounts from './Accounts';
import Messages from './Messages';
import ExamsHome, { ExamAnalysis, ExamDetail, MarksEntry } from './Exams';
import BoardingHome, { Dorms, Exeats, PocketMoney, Rollcall, Sickbay } from './Boarding';
import BusRegister, { BusCards, BusTrip, TripHistory } from './Bus';
import EarlyWarnings, { DirectorBrief } from './Insights';
import AiTools from './AiTools';
import FormsHome, { FormDetail, FormEditor } from './Forms';
import Campuses from './Campuses';
import Group from './Group';
import CbeHome from './Cbe';
import MeetingsHome, { MeetingDetail } from './Meetings';
import StaffChat from './Chat';
import StaffAttendance from './StaffAttendance';
import ClubsHome, { ClubDetail } from './Clubs';
import CertificatesHome from './Certificates';
import GivingHome from './Giving';
import Billing, { PlatformConsole } from './Billing';
import LibraryHome, { LibBorrower, LibCatalogue, LibClassSet } from './Library';
import Stores from './Stores';
import AdmissionsHome, { Applicant } from './Admissions';
import PayrollHome, { MyPayslips, PayrollRun } from './Payroll';
import ConductHome, { StudentConduct } from './Conduct';
import HealthHome, { HealthProfile } from './Health';

const SCREENS = [
  ['SchHub', 'School', SchoolHub],
  ['SchAccounts', 'Accounts & invites', Accounts],
  ['SchMessages', 'Messages', Messages],
  ['SchExams', 'Exams', ExamsHome],
  ['SchExam', 'Exam', ExamDetail],
  ['SchMarks', 'Enter marks', MarksEntry],
  ['SchAnalysis', 'Exam analysis', ExamAnalysis],
  ['SchBoarding', 'Boarding', BoardingHome],
  ['SchDorms', 'Dormitories & beds', Dorms],
  ['SchRollcall', 'Roll call', Rollcall],
  ['SchExeats', 'Exeats & gate passes', Exeats],
  ['SchSickbay', 'Sick bay', Sickbay],
  ['SchPocket', 'Pocket money', PocketMoney],
  ['SchBus', 'Bus register', BusRegister],
  ['SchBusTrip', 'Bus register', BusTrip],
  ['SchBusCards', 'Bus cards', BusCards],
  ['SchTripHistory', 'Bus trip history', TripHistory],
  ['SchWarnings', 'Early warnings', EarlyWarnings],
  ['SchBrief', 'Daily brief', DirectorBrief],
  ['SchAi', 'AI teaching tools', AiTools],
  ['SchForms', 'Forms & RSVPs', FormsHome],
  ['SchFormEdit', 'Form', FormEditor],
  ['SchForm', 'Form replies', FormDetail],
  ['SchCampuses', 'Campuses', Campuses],
  ['SchGroup', 'School group', Group],
  ['SchCbe', 'CBE assessment', CbeHome],
  ['SchMeetings', 'Parent–teacher meetings', MeetingsHome],
  ['SchMeeting', 'Meeting', MeetingDetail],
  ['SchChat', 'Chat with parents', StaffChat],
  ['SchStaff', 'Staff attendance & leave', StaffAttendance],
  ['SchClubs', 'Clubs & sports', ClubsHome],
  ['SchClub', 'Club', ClubDetail],
  ['SchCertificates', 'Certificates & transcripts', CertificatesHome],
  ['SchGiving', 'Fundraising & alumni', GivingHome],
  ['SchBilling', 'School360 plan', Billing],
  ['SchPlatform', 'School360 console', PlatformConsole],
  ['SchLibrary', 'Library', LibraryHome],
  ['SchLibCatalogue', 'Library catalogue', LibCatalogue],
  ['SchLibClassSet', 'Class textbook sets', LibClassSet],
  ['SchLibBorrower', 'Borrower', LibBorrower],
  ['SchStores', 'Stores & inventory', Stores],
  ['SchAdmissions', 'Admissions', AdmissionsHome],
  ['SchApplicant', 'Applicant', Applicant],
  ['SchPayroll', 'Payroll', PayrollHome],
  ['SchPayrollRun', 'Payroll', PayrollRun],
  ['SchMyPayslips', 'My payslips', MyPayslips],
  ['SchConduct', 'Discipline & conduct', ConductHome],
  ['SchStudentConduct', 'Conduct record', StudentConduct],
  ['SchHealth', 'Health', HealthHome],
  ['SchHealthProfile', 'Health record', HealthProfile],
];

const PAGES = SCREENS.map(([name, title, Component]) => {
  function Page({ navigation, route }) {
    return (
      <StackPage title={title} navigation={navigation}>
        <Component navigation={navigation} route={route} {...(route?.params || {})} />
      </StackPage>
    );
  }
  Page.displayName = `School(${name})`;
  return [name, Page];
});

/** Use inside a Stack.Navigator: {renderSchoolScreens(Stack)} */
export function renderSchoolScreens(Stack) {
  return PAGES.map(([name, Page]) => <Stack.Screen key={name} name={name} component={Page} />);
}

export { SCHOOL_PATHS, SCHOOL_TITLES } from './paths';
