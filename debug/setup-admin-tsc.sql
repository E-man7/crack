-- Admin Setup Script for Teachers Table
-- Run these queries in your Supabase SQL Editor

-- 1. First, check your current teachers table structure
SELECT 
  id,
  tsc_number,
  name,
  class_teacher,
  is_admin,
  uuid_id,
  created_at
FROM teachers 
ORDER BY created_at DESC;

-- 2. Check if any teachers are currently marked as admin
SELECT 
  tsc_number,
  name,
  is_admin
FROM teachers 
WHERE is_admin = true;

-- 3. Find your user account and associated TSC number
-- Replace 'your-email@example.com' with your actual email
SELECT 
  u.id as user_id,
  u.email,
  u.user_metadata,
  (u.user_metadata->>'tsc_number') as metadata_tsc_number,
  t.tsc_number,
  t.name,
  t.is_admin
FROM auth.users u
LEFT JOIN teachers t ON t.uuid_id = u.id
WHERE u.email = 'your-email@example.com';

-- 4. Set admin status using TSC number (Method 1 - Direct TSC Number)
-- Replace 'YOUR_TSC_NUMBER' with your actual TSC number
UPDATE teachers 
SET is_admin = true 
WHERE tsc_number = 'YOUR_TSC_NUMBER';

-- 5. Alternative: Set admin status using email (Method 2 - Via Email)
-- This works if your TSC number is stored in user metadata
-- Replace 'your-email@example.com' with your actual email
UPDATE teachers 
SET is_admin = true 
WHERE tsc_number = (
  SELECT (user_metadata->>'tsc_number')
  FROM auth.users 
  WHERE email = 'your-email@example.com'
);

-- 6. Verify the admin status was set correctly
SELECT 
  tsc_number,
  name,
  is_admin,
  CASE 
    WHEN is_admin = true THEN '✅ ADMIN ACCESS GRANTED'
    ELSE '❌ No admin access'
  END as status
FROM teachers 
WHERE tsc_number = 'YOUR_TSC_NUMBER';

-- 7. Check all admin users
SELECT 
  tsc_number,
  name,
  is_admin,
  created_at
FROM teachers 
WHERE is_admin = true
ORDER BY created_at DESC;

-- 8. Optional: Remove admin access from a specific TSC number
-- UPDATE teachers SET is_admin = false WHERE tsc_number = 'TSC_NUMBER_TO_REMOVE';

-- 9. Optional: Make multiple teachers admin (replace with actual TSC numbers)
-- UPDATE teachers 
-- SET is_admin = true 
-- WHERE tsc_number IN ('TSC001', 'TSC002', 'TSC003');
