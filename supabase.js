import { createClient } from '@supabase/supabase-js';

// Replace with your Supabase project URL
const supabaseUrl = 'https://your-project-ref.supabase.co';
// Replace with your Supabase anon key
const supabaseAnonKey = 'your-anon-key';

export default createClient(supabaseUrl, supabaseAnonKey);