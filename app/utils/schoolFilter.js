import supabase from '../supabase';

/**
 * Get the school ID associated with the current user.
 * 
 * Supports two types of users:
 * - Teachers: identified by `tsc_number`
 * - Admins: identified by `admid` (their user.id)
 * 
 * @param {Object} params - Parameters object
 * @param {string} params.adm_no - Student admission number (not used for teachers/admins, included for flexibility)
 * @param {string} params.tsc_number - Teacher's TSC number
 * @returns {Promise<string|null>} - School ID or null if not found
 */
export const getCurrentUserSchoolId = async ({ adm_no, tsc_number } = {}) => {
  try {
    // The database's own answer (teachers, office admins, parents): the same
    // resolver row security uses, so screens and permissions always agree.
    const { data: rpcSchool, error: rpcError } = await supabase.rpc('current_school_id');
    if (!rpcError && rpcSchool) return rpcSchool;

    // Get current authenticated user
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    
    if (authError || !user) {
      console.warn('No authenticated user found');
      return null;
    }

    const userId = user.id;

    // Priority 1: Try to find school via teacher's TSC number
    if (tsc_number) {
      const { data: teacher, error: teacherError } = await supabase
        .from('teachers')
        .select('school_id')
        .eq('tsc_number', tsc_number)
        .single();

      if (!teacherError && teacher?.school_id) {
        return teacher.school_id;
      }
    }

    // Priority 2: Try to find school via admin_roles (admin access)
    const { data: adminRole, error: adminError } = await supabase
      .from('admin_roles')
      .select('school_id')
      .eq('admid', userId)
      .single();

    if (!adminError && adminRole?.school_id) {
      return adminRole.school_id;
    }

    // Priority 3: Try to find school via user's student record (fallback)
    if (adm_no) {
      const { data: student, error: studentError } = await supabase
        .from('students')
        .select('school_id')
        .eq('adm_no', adm_no)
        .single();

      if (!studentError && student?.school_id) {
        return student.school_id;
      }
    }

    console.warn('User has no associated school');
    return null;
  } catch (err) {
    console.error('Error fetching user school ID:', err);
    return null;
  }
};

/**
 * Check if a user has permission to access/modify a specific school.
 * 
 * @param {string} schoolId - The school ID to check access for
 * @param {string} tsc_number - Teacher's TSC number (optional)
 * @returns {Promise<boolean>} - True if user has access to this school
 */
export const hasSchoolAccess = async (schoolId, tsc_number) => {
  try {
    const userSchoolId = await getCurrentUserSchoolId({ adm_no: null, tsc_number });
    return userSchoolId === schoolId;
  } catch (err) {
    console.error('Error checking school access:', err);
    return false;
  }
};
