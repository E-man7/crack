// Web paths and page titles for the school-ops screens (kept separate so
// app/navigation/linking.js doesn't load the screens themselves).
export const SCHOOL_PATHS = {
  SchHub: 'school', SchMessages: 'school/messages', SchExams: 'school/exams', SchExam: 'school/exams/:examId',
  SchMarks: 'school/exams/:examId/marks', SchAnalysis: 'school/exams/:examId/analysis', SchBoarding: 'school/boarding',
  SchDorms: 'school/boarding/dorms', SchRollcall: 'school/boarding/roll-call', SchExeats: 'school/boarding/exeats',
  SchSickbay: 'school/boarding/sick-bay', SchPocket: 'school/boarding/pocket-money',
};
export const SCHOOL_TITLES = {
  SchHub: 'School', SchMessages: 'Messages', SchExams: 'Exams', SchExam: 'Exam', SchMarks: 'Enter marks',
  SchAnalysis: 'Exam analysis', SchBoarding: 'Boarding', SchDorms: 'Dormitories', SchRollcall: 'Roll call',
  SchExeats: 'Exeats', SchSickbay: 'Sick bay', SchPocket: 'Pocket money', School: 'School',
};
