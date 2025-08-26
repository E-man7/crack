create table public.notifications (
  id uuid not null default gen_random_uuid(),
  title text not null,
  content text not null,
  sender_id text null,
  recipient_type text null,
  recipient_id text null,
  priority text null default 'normal'::text,
  created_at timestamp without time zone null default now(),
  expires_at timestamp without time zone null,
  is_active boolean null default true,
  notification_type text null,
  constraint notifications_merged_pkey primary key (id),
  constraint notifications_merged_notification_type_check check (
    (
      notification_type = any (
        array[
          'system'::text,
          'announcement'::text,
          'alert'::text
        ]
      )
    )
  ),
  constraint notifications_merged_priority_check check (
    (
      priority = any (
        array[
          'low'::text,
          'normal'::text,
          'high'::text,
          'urgent'::text
        ]
      )
    )
  )
) TABLESPACE pg_default;
