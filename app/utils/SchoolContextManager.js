import supabase from '../supabase';

class SchoolContextManager {
  static currentSchoolId = null;
  static currentUserType = null;

  /**
   * Initialize school context for the current user
   */
  static async initializeSchoolContext() {
    try {
      const { data: { user }, error } = await supabase.auth.getUser();
      if (error) throw error;
      if (!user) return null;

      const userMetadata = user.user_metadata;
      const role = userMetadata?.role;

      let schoolId = null;

      if (role === 'teacher') {
        const { data: teacherData, error: teacherError } = await supabase
          .from('teachers')
          .select('school_id')
          .eq('tsc_number', userMetadata.tsc_number)
          .single();
        
        if (!teacherError && teacherData) {
          schoolId = teacherData.school_id;
        }
      } else if (role === 'student') {
        const { data: studentData, error: studentError } = await supabase
          .from('students')
          .select('school_id')
          .eq('adm_no', userMetadata.adm_no)
          .single();
        
        if (!studentError && studentData) {
          schoolId = studentData.school_id;
        }
      }

      this.currentSchoolId = schoolId;
      this.currentUserType = role;
      
      return {
        schoolId,
        userType: role,
        userId: userMetadata.tsc_number || userMetadata.adm_no
      };
    } catch (error) {
      console.error('Error initializing school context:', error);
      return null;
    }
  }

  /**
   * Get current school ID
   */
  static getCurrentSchoolId() {
    return this.currentSchoolId;
  }

  /**
   * Get current user type
   */
  static getCurrentUserType() {
    return this.currentUserType;
  }

  /**
   * Clear school context (for logout)
   */
  static clearContext() {
    this.currentSchoolId = null;
    this.currentUserType = null;
  }

  /**
   * Add school filter to a Supabase query builder
   */
  static addSchoolFilter(queryBuilder, tableName = null) {
    if (!this.currentSchoolId) {
      console.warn('No school context available for filtering');
      return queryBuilder;
    }

    // For tables that have school_id column
    const tablesWithSchoolId = [
      'students', 'teachers', 'assignments', 'attendance', 
      'reports', 'scores', 'notifications', 'lesson_schedule'
    ];

    if (!tableName || tablesWithSchoolId.includes(tableName)) {
      return queryBuilder.eq('school_id', this.currentSchoolId);
    }

    return queryBuilder;
  }

  /**
   * Validate if user has access to specific school data
   */
  static async validateSchoolAccess(targetSchoolId) {
    if (!this.currentSchoolId) {
      await this.initializeSchoolContext();
    }

    return this.currentSchoolId === targetSchoolId;
  }
}

export default SchoolContextManager;
