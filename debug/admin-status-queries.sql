-- Run these queries in your Supabase SQL Editor to debug and fix admin status

-- 1. Check all teachers and their admin status
SELECT 
  id,
  name,
  tsc_number,
  uuid_id,
  is_admin,
  created_at
FROM teachers
ORDER BY created_at DESC;

-- 2. Check current user's auth record (replace with your actual user email)
-- SELECT * FROM auth.users WHERE email = 'your-email@example.com';

-- 3. Find your teacher record by email and show TSC number
-- SELECT t.*, u.email 
-- FROM teachers t
-- JOIN auth.users u ON t.uuid_id = u.id
-- WHERE u.email = 'your-email@example.com';

-- 4. Set yourself as admin by TSC number (replace with your TSC number)
UPDATE teachers 
SET is_admin = true 
WHERE tsc_number = 'YOUR_TSC_NUMBER';

-- 5. Alternative: Set admin by email (if you know which TSC number belongs to your email)
-- UPDATE teachers 
-- SET is_admin = true 
-- WHERE tsc_number = (
--   SELECT (u.user_metadata->>'tsc_number') 
--   FROM auth.users u 
--   WHERE u.email = 'your-email@example.com'
-- );

-- 6. Verify the update worked
SELECT name, tsc_number, is_admin 
FROM teachers 
WHERE is_admin = true;
