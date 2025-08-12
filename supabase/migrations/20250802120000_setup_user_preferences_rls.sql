-- Setup user_preferences table RLS policies
-- This migration creates proper RLS policies for the user_preferences table

-- Enable RLS on user_preferences table
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist
DROP POLICY IF EXISTS "Users can view their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can insert their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can update their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can delete their own preferences" ON public.user_preferences;

-- Create RLS policies for user_preferences
-- Policy for viewing own preferences
CREATE POLICY "Users can view their own preferences" ON public.user_preferences
    FOR SELECT
    USING (
        user_id = (
            SELECT user_metadata->>'tsc_number' 
            FROM auth.users 
            WHERE id = auth.uid()
        )
    );

-- Policy for inserting own preferences
CREATE POLICY "Users can insert their own preferences" ON public.user_preferences
    FOR INSERT
    WITH CHECK (
        user_id = (
            SELECT user_metadata->>'tsc_number' 
            FROM auth.users 
            WHERE id = auth.uid()
        )
    );

-- Policy for updating own preferences
CREATE POLICY "Users can update their own preferences" ON public.user_preferences
    FOR UPDATE
    USING (
        user_id = (
            SELECT user_metadata->>'tsc_number' 
            FROM auth.users 
            WHERE id = auth.uid()
        )
    )
    WITH CHECK (
        user_id = (
            SELECT user_metadata->>'tsc_number' 
            FROM auth.users 
            WHERE id = auth.uid()
        )
    );

-- Policy for deleting own preferences
CREATE POLICY "Users can delete their own preferences" ON public.user_preferences
    FOR DELETE
    USING (
        user_id = (
            SELECT user_metadata->>'tsc_number' 
            FROM auth.users 
            WHERE id = auth.uid()
        )
    );

-- Grant necessary permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_preferences TO authenticated;
GRANT USAGE ON SCHEMA public TO authenticated;
