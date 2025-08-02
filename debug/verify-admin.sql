-- Quick Admin Verification Script
-- Run this to verify your admin setup is working

-- 1. Show all teachers with their admin status
SELECT 
  tsc_number,
  name,
  is_admin,
  CASE 
    WHEN is_admin = true THEN '🔓 ADMIN'
    WHEN is_admin = false THEN '🔒 Regular'
    ELSE '❓ Unknown'
  END as access_level
FROM teachers 
ORDER BY is_admin DESC, name ASC;

-- 2. Count admin vs regular teachers
SELECT 
  is_admin,
  COUNT(*) as count,
  CASE 
    WHEN is_admin = true THEN 'Admin Teachers'
    WHEN is_admin = false THEN 'Regular Teachers'
    ELSE 'Undefined Status'
  END as teacher_type
FROM teachers 
GROUP BY is_admin;

-- 3. Quick fix: Set a specific TSC number as admin
-- UNCOMMENT AND REPLACE 'YOUR_TSC_NUMBER' with your actual TSC number
-- UPDATE teachers SET is_admin = true WHERE tsc_number = 'YOUR_TSC_NUMBER';

-- 4. Verify your specific TSC number is admin
-- REPLACE 'YOUR_TSC_NUMBER' with your actual TSC number
-- SELECT 
--   tsc_number,
--   name,
--   is_admin,
--   CASE 
--     WHEN is_admin = true THEN '✅ YOU HAVE ADMIN ACCESS!'
--     ELSE '❌ Admin access not set'
--   END as your_status
-- FROM teachers 
-- WHERE tsc_number = 'YOUR_TSC_NUMBER';
