-- Create term_events table for managing school events like trips, activities, holidays, etc.

CREATE TABLE IF NOT EXISTS public.term_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  school_calendar_id uuid NOT NULL,
  event_name text NOT NULL,
  event_date date NOT NULL,
  event_color text NULL DEFAULT '#10b981'::text,
  event_description text NULL,
  created_at timestamp without time zone NULL DEFAULT now(),
  updated_at timestamp without time zone NULL DEFAULT now(),
  CONSTRAINT term_events_pkey PRIMARY KEY (id),
  CONSTRAINT term_events_school_calendar_id_fkey FOREIGN KEY (school_calendar_id) 
    REFERENCES school_calendar (id) ON DELETE CASCADE
) TABLESPACE pg_default;

-- Create indexes for better performance
CREATE INDEX IF NOT EXISTS idx_term_events_calendar_id 
  ON public.term_events USING btree (school_calendar_id) TABLESPACE pg_default;

CREATE INDEX IF NOT EXISTS idx_term_events_date 
  ON public.term_events USING btree (event_date) TABLESPACE pg_default;

-- Create trigger for updating updated_at column
CREATE TRIGGER update_term_events_updated_at 
  BEFORE UPDATE ON term_events 
  FOR EACH ROW 
  EXECUTE FUNCTION update_updated_at_column();

-- Enable RLS
ALTER TABLE public.term_events ENABLE ROW LEVEL SECURITY;

-- Create RLS policies for term_events
-- Policy for viewing events (all authenticated users can view)
CREATE POLICY "All authenticated users can view term events" ON public.term_events
    FOR SELECT
    USING (auth.role() = 'authenticated');

-- Policy for admin operations (only admins can insert/update/delete)
CREATE POLICY "Only admins can manage term events" ON public.term_events
    FOR ALL
    USING (
        EXISTS (
            SELECT 1 FROM public.teachers 
            WHERE tsc_number = (
                SELECT user_metadata->>'tsc_number' 
                FROM auth.users 
                WHERE id = auth.uid()
            ) 
            AND is_admin = true
        )
    );

-- Grant necessary permissions
GRANT SELECT ON public.term_events TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.term_events TO authenticated;
