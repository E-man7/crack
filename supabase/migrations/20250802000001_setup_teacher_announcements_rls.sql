-- Setup teacher_announcements table and RLS policies

-- Create teacher_announcements table if it doesn't exist
CREATE TABLE IF NOT EXISTS public.teacher_announcements (
    id BIGSERIAL PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    priority TEXT DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    sender_id TEXT NOT NULL REFERENCES public.teachers(tsc_number) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NULL,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS on teacher_announcements
ALTER TABLE public.teacher_announcements ENABLE ROW LEVEL SECURITY;

-- Create function to get current user's TSC number
CREATE OR REPLACE FUNCTION public.get_current_user_tsc()
RETURNS TEXT AS $$
DECLARE
    current_tsc TEXT;
    current_uuid UUID;
BEGIN
    -- Get the current user's UUID
    current_uuid := auth.uid();
    
    -- First try to get TSC from user metadata
    SELECT COALESCE(
        (auth.jwt() -> 'user_metadata' ->> 'tsc_number'),
        ''
    ) INTO current_tsc;
    
    -- If TSC from metadata exists and is valid, return it
    IF current_tsc IS NOT NULL AND current_tsc != '' THEN
        -- Verify this TSC exists in teachers table
        IF EXISTS (SELECT 1 FROM public.teachers WHERE tsc_number = current_tsc) THEN
            RETURN current_tsc;
        END IF;
    END IF;
    
    -- Fallback: lookup by UUID
    SELECT tsc_number INTO current_tsc
    FROM public.teachers 
    WHERE uuid_id = current_uuid;
    
    RETURN current_tsc;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permission on the function
GRANT EXECUTE ON FUNCTION public.get_current_user_tsc() TO authenticated;

-- Policy: Teachers can view all announcements
CREATE POLICY "Teachers can view all announcements" ON public.teacher_announcements
    FOR SELECT
    USING (
        auth.role() = 'authenticated' AND
        EXISTS (
            SELECT 1 FROM public.teachers 
            WHERE tsc_number = public.get_current_user_tsc()
        )
    );

-- Policy: Teachers can insert their own announcements
CREATE POLICY "Teachers can create announcements" ON public.teacher_announcements
    FOR INSERT
    WITH CHECK (
        auth.role() = 'authenticated' AND
        sender_id = public.get_current_user_tsc()
    );

-- Policy: Teachers can update their own announcements
CREATE POLICY "Teachers can update own announcements" ON public.teacher_announcements
    FOR UPDATE
    USING (
        auth.role() = 'authenticated' AND
        sender_id = public.get_current_user_tsc()
    )
    WITH CHECK (
        auth.role() = 'authenticated' AND
        sender_id = public.get_current_user_tsc()
    );

-- Policy: Teachers can delete their own announcements
CREATE POLICY "Teachers can delete own announcements" ON public.teacher_announcements
    FOR DELETE
    USING (
        auth.role() = 'authenticated' AND
        sender_id = public.get_current_user_tsc()
    );

-- Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_teacher_announcements_sender_id ON public.teacher_announcements(sender_id);
CREATE INDEX IF NOT EXISTS idx_teacher_announcements_created_at ON public.teacher_announcements(created_at);
CREATE INDEX IF NOT EXISTS idx_teacher_announcements_is_active ON public.teacher_announcements(is_active);
CREATE INDEX IF NOT EXISTS idx_teacher_announcements_expires_at ON public.teacher_announcements(expires_at);

-- Create updated_at trigger
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_teacher_announcements_updated_at
    BEFORE UPDATE ON public.teacher_announcements
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();
