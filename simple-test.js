// Simple Supabase connection test
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

console.log('Testing with URL:', supabaseUrl);
console.log('Testing with key length:', supabaseKey?.length);

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing environment variables');
  process.exit(1);
}

// Create a simple client
const supabase = createClient(supabaseUrl, supabaseKey);

async function testConnection() {
  try {
    // Simple test - just check if we can get service info
    const { data, error } = await supabase.auth.getSession();
    
    if (error) {
      console.error('Auth test failed:', error);
      return false;
    }
    
    console.log('✅ Connection successful! Session check passed.');
    return true;
    
  } catch (err) {
    console.error('❌ Connection failed:', err.message);
    return false;
  }
}

testConnection();
