# Calendar Display Issues - Troubleshooting Guide

## Problem: Newly created calendars don't appear in CalendarViewer or Calendar screen

### Root Causes & Solutions

## 1. Status Filter Issue ❌
**Problem**: CalendarViewer filters calendars by `status IN ('active', 'draft')` but:
- Calendar might be created with different status
- Status might be null/undefined
- Case sensitivity issues ('Active' vs 'active')

**✅ Solution Applied**: 
- Enhanced validation in Calendar.js to ensure status defaults to 'active'
- Modified CalendarViewer.js to be more inclusive with status filtering
- Added logging to see actual status values

## 2. Foreign Key Constraint Failure ❌
**Problem**: `created_by` references `teachers(tsc_number)` but:
- User's TSC number might not exist in teachers table
- TSC number might be null in user metadata
- Different data types or formatting

**✅ Solution Applied**:
- Added validation to check if teacher exists before inserting
- Enhanced error handling with specific foreign key error messages
- Added debug logging for TSC number validation

## 3. Date Validation Issues ❌
**Problem**: Invalid Date objects cause:
- `toISOString()` failures
- Database constraint violations
- Silent insert failures

**✅ Solution Applied**:
- Added date validation before submission
- Check for invalid Date objects
- Validate date logic (opening < closing)

## 4. UI Refresh Issues ❌
**Problem**: UI doesn't refresh after creation:
- No re-fetch after successful insert
- Navigation between screens doesn't trigger refresh
- React state not updating

**✅ Solution Applied**:
- Added navigation focus listener to CalendarViewer
- Enhanced fetchCalendars with better error handling
- Added delay before refresh to ensure data is committed

## 5. Database Connection Issues ❌
**Problem**: Silent connection failures:
- Network timeouts
- Supabase configuration issues
- RLS policy blocking access

**✅ Solution Applied**:
- Added comprehensive connection testing
- Enhanced error logging and user feedback
- Debug functions to test all database operations

---

## How to Debug

### 1. Use the Debug Button
- Added debug button (bug icon) in Calendar header
- Click to run comprehensive database tests
- Check console logs for detailed results

### 2. Check Console Logs
Look for these key log messages:
```javascript
// Connection tests
"Database connection OK, total calendars: X"
"Testing database connection..."

// Calendar creation
"Submitting calendar data: {...}"
"Supabase result: {...}"
"Teacher validation error: ..."

// Fetch operations
"All calendars in database: [...]"
"Filtered calendars: [...]"
```

### 3. Manual Database Check
Run this SQL in Supabase SQL Editor:
```sql
-- Check all calendars
SELECT id, term_name, status, created_by, created_at 
FROM school_calendar 
ORDER BY created_at DESC;

-- Check status distribution
SELECT status, COUNT(*) 
FROM school_calendar 
GROUP BY status;

-- Check if TSC number exists
SELECT tsc_number, name, is_admin 
FROM teachers 
WHERE tsc_number = 'YOUR_TSC_NUMBER';
```

### 4. Test Calendar Creation Flow
1. Open Calendar admin screen
2. Click debug button (bug icon) in header
3. Check alert messages and console logs
4. Try creating a test calendar
5. Navigate to CalendarViewer and check if it appears

---

## Quick Fixes Checklist

### ✅ Ensure Status is Set Correctly
```javascript
status: calendarForm.status || 'active'  // Always defaults to 'active'
```

### ✅ Validate TSC Number Exists
```javascript
// Check teacher exists before inserting
const { data: teacherCheck } = await supabase
  .from('teachers')
  .select('tsc_number')
  .eq('tsc_number', tscNumber)
  .single();
```

### ✅ Validate Dates
```javascript
if (!date || isNaN(date.getTime())) {
  Alert.alert('Error', 'Invalid date');
  return;
}
```

### ✅ Refresh UI After Creation
```javascript
// In Calendar.js after successful insert
setTimeout(async () => {
  await fetchCalendars();
}, 500);

// In CalendarViewer.js - refresh on navigation focus
useEffect(() => {
  const unsubscribe = navigation.addListener('focus', () => {
    fetchCalendars();
  });
  return unsubscribe;
}, [navigation]);
```

---

## Testing Steps

1. **Test Database Connection**
   - Click debug button in Calendar header
   - Verify connection is OK

2. **Test Teacher Record**
   - Verify your TSC number exists in teachers table
   - Check is_admin permissions

3. **Test Calendar Creation**
   - Try creating a simple calendar with basic info
   - Check console for error messages
   - Verify calendar appears in database

4. **Test UI Refresh**
   - Create calendar in admin screen
   - Navigate to CalendarViewer
   - Verify calendar appears in list

5. **Test Status Filtering**
   - Check what status values exist in database
   - Verify filtering logic includes your status

---

## Common Error Messages & Solutions

| Error Message | Cause | Solution |
|---------------|-------|----------|
| "Foreign key constraint failed" | TSC number not in teachers table | Add teacher record or fix TSC number |
| "Term name is required" | Empty term name | Fill in term name field |
| "Invalid date" | Date picker returned invalid date | Reset date picker or use manual date input |
| "Connection Error" | Network/Supabase issue | Check internet connection and Supabase config |
| "No calendars found" | Status filtering too restrictive | Check actual status values in database |

---

## Files Modified

1. **Calendar.js**
   - Enhanced validation and error handling
   - Added teacher existence check
   - Improved database error messages
   - Added debug functionality

2. **CalendarViewer.js**
   - Removed restrictive status filtering
   - Added navigation refresh listener
   - Enhanced error logging

3. **calendarDebugHelper.js** (new)
   - Comprehensive debugging functions
   - Database testing utilities
   - Validation helpers
