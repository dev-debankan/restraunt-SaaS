-- Step 2 RLS hardening: explicit default-deny policy, anon default privilege revoke,
-- and block temp-password accounts inside RLS auth helper functions.

-- Ensure future tables in public do not inherit anon grants by default.
alter default privileges in schema public revoke all on tables from anon;

-- Explicit default-deny policy for internal counter table (satisfies every-table-has-policy check).
drop policy if exists restaurant_order_counters_deny_all on public.restaurant_order_counters;
create policy restaurant_order_counters_deny_all on public.restaurant_order_counters
  for all to anon, authenticated
  using (false)
  with check (false);

-- Require must_change_password = false on all authorization helper lookups so temporary
-- accounts cannot bypass /change-password via direct Supabase Data API or Realtime access.
create or replace function private.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select sp.role
  from public.staff_profiles sp
  where sp.user_id = (select auth.uid())
    and sp.is_active = true
    and sp.must_change_password = false
  limit 1;
$$;

create or replace function private.current_restaurant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sp.restaurant_id
  from public.staff_profiles sp
  where sp.user_id = (select auth.uid())
    and sp.is_active = true
    and sp.must_change_password = false
  limit 1;
$$;

create or replace function private.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_profiles sp
    where sp.user_id = (select auth.uid())
      and sp.is_active = true
      and sp.must_change_password = false
      and sp.role = 'super_admin'
  );
$$;

create or replace function private.is_staff_of(target_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_profiles sp
    where sp.user_id = (select auth.uid())
      and sp.is_active = true
      and sp.must_change_password = false
      and (
        sp.role = 'super_admin' or
        (sp.role in ('manager', 'kitchen') and sp.restaurant_id = target_restaurant_id)
      )
  );
$$;

create or replace function private.is_manager_of(target_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.staff_profiles sp
    where sp.user_id = (select auth.uid())
      and sp.is_active = true
      and sp.must_change_password = false
      and (
        sp.role = 'super_admin' or
        (sp.role = 'manager' and sp.restaurant_id = target_restaurant_id)
      )
  );
$$;
