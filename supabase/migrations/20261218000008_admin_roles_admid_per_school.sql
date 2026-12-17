-- ============================================================================
-- Admin IDs are per school (every school has its own A0001, A0002, …).
--
-- An older UNIQUE constraint on admin_roles.admid made the ID unique across
-- ALL schools, so once one school had A0001:
--   * no other school could add an admin (add_school_admin picks A0001), and
--   * a new school could not register (its first admin is always A0001).
-- The per-school index admin_roles_school_admid_uq (school_id, admid) from
-- 20261217000002_admin_portal.sql already keeps IDs unique within a school.
--
-- users.admid had a foreign key to admin_roles(admid). With IDs repeated
-- across schools it cannot stay (an ID alone no longer names one row), so it
-- is replaced by a trigger: deleting an admin_roles row unlinks that school's
-- account (users.admid = null), which removes its admin access and lets the
-- ID be reused safely. The old foreign key also made "remove admin" fail for
-- anyone who had signed up.
--
-- Run once in the SQL Editor (one transaction).
-- ============================================================================

begin;

alter table public.users drop constraint if exists users_admid_fkey;
alter table public.admin_roles drop constraint if exists admin_roles_admid_key;

-- Keep the per-school rule (no-op if it already exists).
create unique index if not exists admin_roles_school_admid_uq
  on public.admin_roles (school_id, admid) where admid is not null;

-- Removing an admin unlinks their account at that school.
create or replace function public._unlink_removed_admin()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if old.admid is not null then
    update public.users u
       set admid = null
      from public.schools s
     where s.id = old.school_id
       and u.school = s.school_name
       and u.role = 'admin'
       and upper(u.admid) = upper(old.admid);
  end if;
  return old;
end $$;

drop trigger if exists admin_roles_unlink_user on public.admin_roles;
create trigger admin_roles_unlink_user
  after delete on public.admin_roles
  for each row execute function public._unlink_removed_admin();

-- Accounts whose Admin ID no longer matches an admin at their school.
update public.users u
   set admid = null
 where u.role = 'admin'
   and u.admid is not null
   and not exists (
     select 1 from public.admin_roles a
       join public.schools s on s.id = a.school_id
      where s.school_name = u.school and upper(a.admid) = upper(u.admid));

commit;
