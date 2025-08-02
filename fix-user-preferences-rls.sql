-- Fix RLS policies for user_preferences table
-- Run this in your Supabase SQL editor
-- This assumes your existing table structure with user_id as primary key referencing teachers.tsc_number

-- Enable RLS on the table (if not already enabled)
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

-- Drop existing policies if they exist
DROP POLICY IF EXISTS "Users can view their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can insert their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can update their own preferences" ON public.user_preferences;
DROP POLICY IF EXISTS "Users can delete their own preferences" ON public.user_preferences;

-- Create comprehensive RLS policies that work with your schema

-- Policy for viewing user preferences
-- This allows users to view their preferences based on their tsc_number stored in user_metadata
CREATE POLICY "Users can view their own preferences" ON public.user_preferences
    FOR SELECT
    TO authenticated
    USING (
        user_id = (auth.jwt() -> 'user_metadata' ->> 'tsc_number')
    );

-- Policy for inserting user preferences
-- This allows users to insert preferences for their own tsc_number
CREATE POLICY "Users can insert their own preferences" ON public.user_preferences
    FOR INSERT
    TO authenticated
    WITH CHECK (
        user_id = (auth.jwt() -> 'user_metadata' ->> 'tsc_number')
    );

-- Policy for updating user preferences
-- This allows users to update their own preferences
CREATE POLICY "Users can update their own preferences" ON public.user_preferences
    FOR UPDATE
    TO authenticated
    USING (
        user_id = (auth.jwt() -> 'user_metadata' ->> 'tsc_number')
    )
    WITH CHECK (
        user_id = (auth.jwt() -> 'user_metadata' ->> 'tsc_number')
    );

-- Policy for deleting user preferences
-- This allows users to delete their own preferences
CREATE POLICY "Users can delete their own preferences" ON public.user_preferences
    FOR DELETE
    TO authenticated
    USING (
        user_id = (auth.jwt() -> 'user_metadata' ->> 'tsc_number')
    );

-- Add an index for better performance (if not already exists)
CREATE INDEX IF NOT EXISTS idx_user_preferences_user_id ON public.user_preferences(user_id);

-- Add a trigger to automatically update the updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

DROP TRIGGER IF EXISTS update_user_preferences_updated_at ON user_preferences;
CREATE TRIGGER update_user_preferences_updated_at
    BEFORE UPDATE ON user_preferences
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
