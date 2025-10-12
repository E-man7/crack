import { useState, useEffect } from 'react';

export function useDashboardStats(schoolId: string) {
  const [loading, setLoading] = useState(true);
  const [totalStudents, setTotalStudents] = useState(0);
  const [totalTeachers, setTotalTeachers] = useState(0);
  const [totalClasses, setTotalClasses] = useState(0);

  useEffect(() => {
    // Simulate async fetch
    setTimeout(() => {
      setTotalStudents(320);
      setTotalTeachers(25);
      setTotalClasses(18);
      setLoading(false);
    }, 800);
  }, [schoolId]);

  return { totalStudents, totalTeachers, totalClasses, loading };
}
