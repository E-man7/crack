import supabase from '../app/supabase';

// The signed-in user's school, resolved by the database the same way RLS does
// (teacher via tsc_number, parent/student via adm_no). Falls back to sign-up
// metadata only if the RPC is unavailable. Returns null when there is none.
export const getMySchoolId = async () => {
  const { data, error } = await supabase.rpc('current_school_id');
  if (!error && data) return data;
  if (error) console.warn('current_school_id failed:', error.message);
  const { data: { user } } = await supabase.auth.getUser();
  return user?.user_metadata?.school_id || null;
};

export const getCurrentUserSchoolId = async ({ adm_no, tsc_number } = {}) => {
  if (!adm_no && !tsc_number) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return null;
    if (user.user_metadata?.tsc_number) {
      tsc_number = user.user_metadata.tsc_number;
    } else if (user.user_metadata?.adm_no) {
      adm_no = user.user_metadata.adm_no;
    } else {
      return null;
    }
  }

  let schoolIdFromTsc = null;
  let schoolIdFromAdm = null;

  if (tsc_number) {
    const { data } = await supabase
      .from('teachers')
      .select('school_id')
      .eq('tsc_number', tsc_number)
      .maybeSingle();
    schoolIdFromTsc = data?.school_id || null;
  }
  if (adm_no) {
    const { data } = await supabase
      .from('students')
      .select('school_id')
      .eq('adm_no', adm_no)
      .maybeSingle();
    schoolIdFromAdm = data?.school_id || null;
  }

  // If both provided, must match
  if (schoolIdFromTsc && schoolIdFromAdm) {
    return schoolIdFromTsc === schoolIdFromAdm ? schoolIdFromTsc : null;
  }
  return schoolIdFromTsc || schoolIdFromAdm || null;
};

// Filter an array of items by school_id
export const filterBySchoolId = (items, schoolId, key = 'school_id') => {
  if (!schoolId) return [];
  return items.filter(item => item[key] === schoolId);
};
