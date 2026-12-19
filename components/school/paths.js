// Web paths and page titles for the school-ops screens (kept separate so
// app/navigation/linking.js doesn't load the screens themselves).
export const SCHOOL_PATHS = {
  SchHub: 'school', SchAccounts: 'school/accounts', SchMessages: 'school/messages', SchExams: 'school/exams', SchExam: 'school/exams/:examId',
  SchMarks: 'school/exams/:examId/marks', SchAnalysis: 'school/exams/:examId/analysis', SchBoarding: 'school/boarding',
  SchDorms: 'school/boarding/dorms', SchRollcall: 'school/boarding/roll-call', SchExeats: 'school/boarding/exeats',
  SchSickbay: 'school/boarding/sick-bay', SchPocket: 'school/boarding/pocket-money',
  SchBus: 'school/bus', SchBusTrip: 'school/bus/:tripId', SchBusCards: 'school/bus-cards', SchTripHistory: 'school/bus-history',
  SchWarnings: 'school/early-warnings', SchBrief: 'school/brief', SchAi: 'school/ai',
  SchForms: 'school/forms', SchFormEdit: 'school/forms/edit/:formId?', SchForm: 'school/forms/:formId', SchCampuses: 'school/campuses', SchGroup: 'school/group',
  SchCbe: 'school/cbe', SchMeetings: 'school/meetings', SchMeeting: 'school/meetings/:meetingId',
  SchChat: 'school/chat/:threadId?', SchStaff: 'school/staff', SchClubs: 'school/clubs', SchClub: 'school/clubs/:clubId', SchCertificates: 'school/certificates',
  SchGiving: 'school/fundraising', SchBilling: 'school/plan', SchPlatform: 'school/platform',
  SchLibrary: 'school/library', SchLibCatalogue: 'school/library/catalogue', SchLibClassSet: 'school/library/class-sets',
  SchLibBorrower: 'school/library/borrower', SchStores: 'school/stores',
  SchAdmissions: 'school/admissions', SchApplicant: 'school/admissions/:id',
  SchPayroll: 'school/payroll', SchPayrollRun: 'school/payroll/:runId', SchMyPayslips: 'school/my-payslips',
  SchConduct: 'school/conduct', SchStudentConduct: 'school/conduct/:adm', SchHealth: 'school/health', SchHealthProfile: 'school/health/:adm',
};
export const SCHOOL_TITLES = {
  SchHub: 'School', SchAccounts: 'Accounts & invites', SchMessages: 'Messages', SchExams: 'Exams', SchExam: 'Exam', SchMarks: 'Enter marks',
  SchAnalysis: 'Exam analysis', SchBoarding: 'Boarding', SchDorms: 'Dormitories', SchRollcall: 'Roll call',
  SchExeats: 'Exeats', SchSickbay: 'Sick bay', SchPocket: 'Pocket money', School: 'School',
  SchBus: 'Bus register', SchBusTrip: 'Bus register', SchBusCards: 'Bus cards', SchTripHistory: 'Bus trip history',
  SchWarnings: 'Early warnings', SchBrief: 'Daily brief', SchAi: 'AI teaching tools',
  SchForms: 'Forms & RSVPs', SchFormEdit: 'Form', SchForm: 'Form replies', SchCampuses: 'Campuses', SchGroup: 'School group',
  SchCbe: 'CBE assessment', SchMeetings: 'Parent–teacher meetings', SchMeeting: 'Meeting',
  SchChat: 'Chat with parents', SchStaff: 'Staff attendance & leave', SchClubs: 'Clubs & sports', SchClub: 'Club', SchCertificates: 'Leaving certificates & transcripts',
  SchGiving: 'Fundraising & alumni', SchBilling: 'School360 plan', SchPlatform: 'School360 console',
  SchLibrary: 'Library', SchLibCatalogue: 'Library catalogue', SchLibClassSet: 'Class textbook sets', SchLibBorrower: 'Borrower', SchStores: 'Stores & inventory',
  SchAdmissions: 'Admissions', SchApplicant: 'Applicant',
  SchPayroll: 'Payroll', SchPayrollRun: 'Payroll', SchMyPayslips: 'My payslips', SchConduct: 'Discipline & conduct',
  SchStudentConduct: 'Conduct record', SchHealth: 'Health', SchHealthProfile: 'Health record',
};
