-- Migration: Fix school calendar visibility and permissions
-- Date: 2025-08-01
-- Description: Ensure school calendars are visible to all users but editable only by admins

-- Create or update school_calendar table with proper structure
CREATE TABLE IF NOT EXISTS public.school_calendar (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  term_name text NOT NULL,
  opening_date date NOT NULL,
  closing_date date NOT NULL,
  midterm_break_start date NULL,
  midterm_break_end date NULL,
  academic_year text NOT NULL,
  created_by text NOT NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  term_color text NULL DEFAULT '#3b82f6'::text,
  midterm_color text NULL DEFAULT '#f59e0b'::text,
  status text NULL DEFAULT 'active'::text,
  description text NULL,
  CONSTRAINT school_calendar_pkey PRIMARY KEY (id),
  CONSTRAINT fk_school_calendar_created_by FOREIGN KEY (created_by) REFERENCES teachers (tsc_number),
  CONSTRAINT school_calendar_status_check CHECK (
    status = ANY (ARRAY['active'::text, 'archived'::text, 'draft'::text])
  )
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_school_calendar_created_by ON public.school_calendar USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_school_calendar_academic_year ON public.school_calendar USING btree (academic_year);
CREATE INDEX IF NOT EXISTS idx_school_calendar_status ON public.school_calendar USING btree (status);

-- Create trigger for updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE 'plpgsql';

DROP TRIGGER IF EXISTS update_school_calendar_updated_at ON school_calendar;
CREATE TRIGGER update_school_calendar_updated_at 
  BEFORE UPDATE ON school_calendar 
  FOR EACH ROW 
  EXECUTE FUNCTION update_updated_at_column();

-- Enable RLS
ALTER TABLE public.school_calendar ENABLE ROW LEVEL SECURITY;

-- Drop existing policies
DROP POLICY IF EXISTS "Teachers can view all school calendars" ON public.school_calendar;
DROP POLICY IF EXISTS "Admins can insert school calendars" ON public.school_calendar;
DROP POLICY IF EXISTS "Admins can update school calendars" ON public.school_calendar;
DROP POLICY IF EXISTS "Admins can delete school calendars" ON public.school_calendar;

-- Create new RLS policies

-- All authenticated teachers can read/view all school calendars
CREATE POLICY "Teachers can view all school calendars" ON public.school_calendar
  FOR SELECT USING (
    auth.role() = 'authenticated' AND
    EXISTS (
      SELECT 1 FROM public.teachers t 
      WHERE t.tsc_number = auth.jwt() ->> 'tsc_number'
    )
  );

-- Only admins can insert school calendars
CREATE POLICY "Admins can insert school calendars" ON public.school_calendar
  FOR INSERT WITH CHECK (
    auth.role() = 'authenticated' AND
    EXISTS (
      SELECT 1 FROM public.teachers t 
      WHERE t.tsc_number = auth.jwt() ->> 'tsc_number' 
      AND t.is_admin = true
    )
  );

-- Only admins can update school calendars
CREATE POLICY "Admins can update school calendars" ON public.school_calendar
  FOR UPDATE USING (
    auth.role() = 'authenticated' AND
    EXISTS (
      SELECT 1 FROM public.teachers t 
      WHERE t.tsc_number = auth.jwt() ->> 'tsc_number' 
      AND t.is_admin = true
    )
  );

-- Only admins can delete school calendars
CREATE POLICY "Admins can delete school calendars" ON public.school_calendar
  FOR DELETE USING (
    auth.role() = 'authenticated' AND
    EXISTS (
      SELECT 1 FROM public.teachers t 
      WHERE t.tsc_number = auth.jwt() ->> 'tsc_number' 
      AND t.is_admin = true
    )
  );

-- Grant necessary permissions
GRANT SELECT ON public.school_calendar TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.school_calendar TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- Add some helpful comments
COMMENT ON TABLE public.school_calendar IS 'School calendar terms, visible to all teachers but manageable only by admins';
COMMENT ON COLUMN public.school_calendar.created_by IS 'TSC number of the admin who created this calendar';
COMMENT ON COLUMN public.school_calendar.status IS 'Status of the calendar: active, draft, or archived';
