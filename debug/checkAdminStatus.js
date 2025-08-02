// Run this script to check and fix admin status
// You can run this in your app or in a separate Node.js script

import { createClient } from '@supabase/supabase-js'

// You'll need to replace these with your actual Supabase credentials
const supabaseUrl = 'YOUR_SUPABASE_URL'
const supabaseAnonKey = 'YOUR_SUPABASE_ANON_KEY'

const supabase = createClient(supabaseUrl, supabaseAnonKey)

async function checkAndFixAdminStatus() {
  try {
    console.log('=== ADMIN STATUS DEBUG ===')
    
    // 1. Get current user
    const { data: { user }, error: userError } = await supabase.auth.getUser()
    
    if (userError) {
      console.error('❌ User error:', userError)
      return
    }
    
    if (!user) {
      console.log('❌ No authenticated user found')
      return
    }
    
    console.log('✅ Current user ID:', user.id)
    console.log('✅ Current user email:', user.email)
    
    // 2. Check teacher record
    const { data: teacherData, error: teacherError } = await supabase
      .from('teachers')
      .select('*')
      .eq('uuid_id', user.id)
      .single()
    
    if (teacherError) {
      console.error('❌ Teacher lookup error:', teacherError)
      
      // If no teacher found, let's see what teachers exist
      const { data: allTeachers } = await supabase
        .from('teachers')
        .select('uuid_id, name, tsc_number, is_admin')
        .limit(10)
      
      console.log('📋 Existing teachers:')
      allTeachers?.forEach(teacher => {
        console.log(`  - ${teacher.name} (${teacher.tsc_number}) - Admin: ${teacher.is_admin} - UUID: ${teacher.uuid_id}`)
      })
      
      return
    }
    
    if (!teacherData) {
      console.log('❌ No teacher record found for current user')
      return
    }
    
    console.log('✅ Teacher record found:')
    console.log('  - Name:', teacherData.name)
    console.log('  - TSC Number:', teacherData.tsc_number)
    console.log('  - Is Admin:', teacherData.is_admin)
    console.log('  - UUID matches:', teacherData.uuid_id === user.id)
    
    // 3. Fix admin status if needed
    if (!teacherData.is_admin) {
      console.log('🔧 Setting admin status to true...')
      
      const { error: updateError } = await supabase
        .from('teachers')
        .update({ is_admin: true })
        .eq('uuid_id', user.id)
      
      if (updateError) {
        console.error('❌ Failed to update admin status:', updateError)
      } else {
        console.log('✅ Admin status updated successfully!')
      }
    } else {
      console.log('✅ User is already marked as admin')
    }
    
  } catch (error) {
    console.error('❌ Unexpected error:', error)
  }
}

// Export for use in your app
export default checkAndFixAdminStatus

// If running as standalone script:
// checkAndFixAdminStatus()
