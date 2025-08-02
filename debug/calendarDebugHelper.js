/**
 * Calendar Debug Helper
 * 
 * This file contains debugging functions to help identify why calendars
 * are not appearing after creation.
 * 
 * Usage: Import and call these functions from your Calendar components
 */

import supabase from '../app/supabase';

export const debugCalendarIssues = async () => {
  console.log('🔍 Starting Calendar Debug Analysis...');
  
  try {
    // 1. Test database connection
    console.log('1. Testing database connection...');
    const { data: pingData, error: pingError } = await supabase
      .from('school_calendar')
      .select('count', { count: 'exact', head: true });
    
    console.log('   Connection result:', { count: pingData?.count, error: pingError });
    
    // 2. Get current user info
    console.log('2. Checking current user...');
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    const tscNumber = user?.user_metadata?.tsc_number;
    
    console.log('   User TSC Number:', tscNumber);
    console.log('   User Error:', userError);
    
    // 3. Check teacher exists
    if (tscNumber) {
      console.log('3. Validating teacher record...');
      const { data: teacherData, error: teacherError } = await supabase
        .from('teachers')
        .select('*')
        .eq('tsc_number', tscNumber);
      
      console.log('   Teacher data:', teacherData);
      console.log('   Teacher error:', teacherError);
    }
    
    // 4. Get all calendars (no filters)
    console.log('4. Fetching all calendars...');
    const { data: allCalendars, error: allError } = await supabase
      .from('school_calendar')
      .select('*')
      .order('created_at', { ascending: false });
    
    console.log('   Total calendars:', allCalendars?.length || 0);
    console.log('   All calendars:', allCalendars);
    console.log('   Fetch error:', allError);
    
    // 5. Check status distribution
    if (allCalendars) {
      console.log('5. Status distribution:');
      const statusCounts = allCalendars.reduce((acc, cal) => {
        const status = cal.status || 'null';
        acc[status] = (acc[status] || 0) + 1;
        return acc;
      }, {});
      console.log('   Status counts:', statusCounts);
    }
    
    // 6. Check recent calendars
    console.log('6. Recent calendars (last 24 hours):');
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    
    const recentCalendars = allCalendars?.filter(cal => 
      new Date(cal.created_at) > yesterday
    ) || [];
    
    console.log('   Recent calendars:', recentCalendars);
    
    // 7. Test calendar creation permissions
    console.log('7. Testing calendar creation...');
    const testData = {
      term_name: 'DEBUG_TEST_CALENDAR',
      opening_date: '2024-01-01',
      closing_date: '2024-12-31',
      academic_year: '2024',
      status: 'draft',
      created_by: tscNumber
    };
    
    const { data: testInsert, error: testInsertError } = await supabase
      .from('school_calendar')
      .insert([testData])
      .select();
    
    console.log('   Test insert result:', testInsert);
    console.log('   Test insert error:', testInsertError);
    
    // Clean up test record
    if (testInsert && testInsert[0]) {
      const { error: deleteError } = await supabase
        .from('school_calendar')
        .delete()
        .eq('id', testInsert[0].id);
      console.log('   Test cleanup error:', deleteError);
    }
    
    // 8. Check RLS policies
    console.log('8. Checking RLS policies...');
    const { data: rlsData, error: rlsError } = await supabase
      .rpc('check_rls_policies', { table_name: 'school_calendar' })
      .single();
    
    console.log('   RLS check:', rlsData, rlsError);
    
    console.log('✅ Debug analysis complete. Check console for detailed results.');
    
    return {
      connection: !pingError,
      userTscNumber: tscNumber,
      teacherExists: teacherData?.length > 0,
      totalCalendars: allCalendars?.length || 0,
      recentCalendars: recentCalendars?.length || 0,
      canInsert: !testInsertError,
      errors: {
        ping: pingError,
        user: userError,
        teacher: teacherError,
        fetch: allError,
        insert: testInsertError
      }
    };
    
  } catch (error) {
    console.error('❌ Debug analysis failed:', error);
    return { error: error.message };
  }
};

export const validateCalendarData = (calendarForm, tscNumber) => {
  const errors = [];
  
  if (!calendarForm.term_name?.trim()) {
    errors.push('Term name is required');
  }
  
  if (!calendarForm.academic_year?.trim()) {
    errors.push('Academic year is required');
  }
  
  if (!tscNumber) {
    errors.push('TSC number is missing');
  }
  
  if (!calendarForm.opening_date || isNaN(calendarForm.opening_date.getTime())) {
    errors.push('Invalid opening date');
  }
  
  if (!calendarForm.closing_date || isNaN(calendarForm.closing_date.getTime())) {
    errors.push('Invalid closing date');
  }
  
  if (calendarForm.opening_date >= calendarForm.closing_date) {
    errors.push('Opening date must be before closing date');
  }
  
  if (!calendarForm.status) {
    errors.push('Status is required (should default to "active")');
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
};

export const testSupabaseConnection = async () => {
  try {
    const { data, error } = await supabase
      .from('school_calendar')
      .select('id')
      .limit(1);
    
    return {
      connected: !error,
      error: error?.message
    };
  } catch (error) {
    return {
      connected: false,
      error: error.message
    };
  }
};

export const checkTeacherPermissions = async (tscNumber) => {
  try {
    const { data, error } = await supabase
      .from('teachers')
      .select('tsc_number, name, is_admin')
      .eq('tsc_number', tscNumber)
      .single();
    
    return {
      exists: !error && !!data,
      isAdmin: data?.is_admin || false,
      data,
      error: error?.message
    };
  } catch (error) {
    return {
      exists: false,
      isAdmin: false,
      error: error.message
    };
  }
};
