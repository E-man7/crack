// Admin Logic Comparison: TeacherTabs vs Dashboard
// Both components now use identical TSC-based admin verification

/* TeacherTabs.js - checkUserInfo() */
const checkUserInfo = async () => {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      // Get TSC number from user metadata
      const tscNumber = user.user_metadata?.tsc_number;
      if (!tscNumber) {
        console.log('No TSC number found in user metadata');
        return;
      }

      // Check if user is admin teacher using TSC number
      const { data: teacherData, error } = await supabase
        .from('teachers')
        .select('*')
        .eq('tsc_number', tscNumber)
        .single();

      if (!error && teacherData) {
        setUserInfo(teacherData);
        setIsAdmin(teacherData.is_admin || false);
        console.log('TeacherTabs - Admin status:', teacherData.is_admin);
      }
    }
  } catch (error) {
    console.error('Error checking user info:', error);
  }
};

/* Dashboard.js - fetchTeacherData() */
const fetchTeacherData = async () => {
  try {
    setLoading(true);
    
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      // Get TSC number from user metadata (same as TeacherTabs)
      const tscNumber = user.user_metadata?.tsc_number;
      if (!tscNumber) {
        console.log('Dashboard - No TSC number found in user metadata');
        return;
      }

      // Check if user is admin teacher using TSC number (same as TeacherTabs)
      const { data: teacherData, error } = await supabase
        .from('teachers')
        .select('*')
        .eq('tsc_number', tscNumber)
        .single();

      if (!error && teacherData) {
        setTeacher(teacherData);
        setTscNumber(teacherData.tsc_number);
        setIsAdmin(teacherData.is_admin || false);
        console.log('Dashboard - Admin status:', teacherData.is_admin);
      }
    }
  } catch (error) {
    console.error('Dashboard - Error fetching teacher data:', error);
  } finally {
    setLoading(false);
  }
};

/* Key Similarities: */
// ✅ Both get TSC number from user.user_metadata?.tsc_number
// ✅ Both check for missing TSC number and return early
// ✅ Both use .eq('tsc_number', tscNumber) for database lookup
// ✅ Both use .select('*') to get full teacher record
// ✅ Both set isAdmin from teacherData.is_admin || false
// ✅ Both log admin status for debugging

/* Differences: */
// - Dashboard has additional loading state management
// - Dashboard has offline cache error handling
// - Dashboard sets additional state (teacher, tscNumber)
// - TeacherTabs sets userInfo state
// - But the core admin logic is identical!
