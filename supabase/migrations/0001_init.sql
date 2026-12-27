-- Multi-restaurant QR ordering schema with strict RLS
-- Apply via Supabase SQL editor or `supabase db push` on a fresh project.

create extension if not exists pgcrypto;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) >= 2 and char_length(name) <= 120),
  slug text not null unique check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  plan text not null default 'monthly' check (plan in ('one_time', 'monthly')),
  is_active boolean not null default true,
  sheet_url text check (sheet_url is null or sheet_url ~ '^https://docs\.google\.com/spreadsheets/'),
  sheet_range text not null default 'Sheet1!A:H',
  gst_rate numeric(5,2) not null default 5.00 check (gst_rate >= 0 and gst_rate <= 28),
  upi_id text check (upi_id is null or upi_id ~ '^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$'),
  payment_qr_url text,
  last_menu_sync_at timestamptz,
  last_menu_sync_status text not null default 'never' check (last_menu_sync_status in ('never', 'ok', 'partial', 'failed')),
  menu_version integer not null default 0 check (menu_version >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.staff_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  restaurant_id uuid references public.restaurants(id) on delete cascade,
  email text not null,
  full_name text not null check (char_length(trim(full_name)) >= 1 and char_length(full_name) <= 120),
  role text not null check (role in ('super_admin', 'manager', 'kitchen')),
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_role_restaurant_check check (
    (role = 'super_admin' and restaurant_id is null) or
    (role in ('manager', 'kitchen') and restaurant_id is not null)
  )
);

create table if not exists public.tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  label text not null check (char_length(trim(label)) >= 1 and char_length(label) <= 40),
  qr_token text not null unique check (char_length(qr_token) >= 32),
  qr_token_rotated_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, label)
);

create table if not exists public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  table_id uuid not null references public.tables(id) on delete cascade,
  session_token_hash text not null unique check (session_token_hash ~ '^[a-f0-9]{64}$'),
  qr_token_version timestamptz not null,
  status text not null default 'pending_acceptance' check (status in ('pending_acceptance', 'active', 'rejected', 'closed')),
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  category text not null check (char_length(trim(category)) >= 1 and char_length(category) <= 60),
  name text not null check (char_length(trim(name)) >= 1 and char_length(name) <= 120),
  description text not null default '' check (char_length(description) <= 400),
  price_paise integer not null check (price_paise > 0 and price_paise <= 10000000),
  is_veg boolean not null default true,
  image_url text,
  is_available boolean not null default true,
  sort_order integer not null default 0,
  menu_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, category, name)
);

create table if not exists public.menu_sync_logs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  triggered_by uuid references auth.users(id) on delete set null,
  status text not null check (status in ('ok', 'partial', 'failed')),
  total_rows integer not null default 0,
  synced_rows integer not null default 0,
  bad_rows jsonb not null default '[]'::jsonb,
  error_message text,
  created_at timestamptz not null default now()
);

create table if not exists public.restaurant_order_counters (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  last_order_number integer not null default 0
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  table_id uuid not null references public.tables(id) on delete restrict,
  session_id uuid not null references public.table_sessions(id) on delete restrict,
  order_number integer not null,
  status text not null default 'Received' check (status in ('Received', 'Preparing', 'Ready', 'Served', 'Cancelled')),
  released_to_kitchen boolean not null default false,
  subtotal_paise integer not null check (subtotal_paise > 0),
  gst_rate numeric(5,2) not null check (gst_rate >= 0 and gst_rate <= 28),
  gst_paise integer not null check (gst_paise >= 0),
  total_paise integer not null check (total_paise = subtotal_paise + gst_paise),
  note text not null default '' check (char_length(note) <= 300),
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 200),
  cancelled_by uuid references auth.users(id) on delete set null,
  cancelled_at timestamptz,
  status_updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (restaurant_id, order_number)
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete set null,
  item_name text not null,
  is_veg boolean not null default true,
  unit_price_paise integer not null check (unit_price_paise > 0),
  quantity integer not null check (quantity >= 1 and quantity <= 50),
  line_total_paise integer not null check (line_total_paise = unit_price_paise * quantity),
  created_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  session_id uuid not null references public.table_sessions(id) on delete restrict,
  table_id uuid not null references public.tables(id) on delete restrict,
  method text not null check (method in ('qr', 'counter', 'table')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  amount_paise integer not null check (amount_paise > 0),
  reference_note text not null default '' check (char_length(reference_note) <= 120),
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid references public.restaurants(id) on delete set null,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create table if not exists public.export_logs (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  target_sheet_url text,
  format text not null check (format in ('google_sheet', 'csv')),
  status text not null check (status in ('ok', 'failed')),
  error_message text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

create index if not exists staff_profiles_restaurant_idx on public.staff_profiles (restaurant_id);
create index if not exists tables_restaurant_idx on public.tables (restaurant_id);
create index if not exists table_sessions_restaurant_status_idx on public.table_sessions (restaurant_id, status);
create index if not exists table_sessions_table_status_idx on public.table_sessions (table_id, status);
create index if not exists menu_items_restaurant_cat_idx on public.menu_items (restaurant_id, category, sort_order);
create index if not exists menu_sync_logs_restaurant_created_idx on public.menu_sync_logs (restaurant_id, created_at desc);
create index if not exists orders_restaurant_created_idx on public.orders (restaurant_id, created_at desc);
create index if not exists orders_restaurant_status_idx on public.orders (restaurant_id, status) where released_to_kitchen = true;
create index if not exists orders_session_idx on public.orders (session_id);
create index if not exists orders_table_idx on public.orders (table_id);
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_items_restaurant_idx on public.order_items (restaurant_id);
create index if not exists payments_restaurant_status_idx on public.payments (restaurant_id, status);
create index if not exists payments_session_idx on public.payments (session_id);
create unique index if not exists payments_one_pending_per_session_idx on public.payments (session_id) where status = 'pending';
create index if not exists audit_logs_restaurant_created_idx on public.audit_logs (restaurant_id, created_at desc);
create index if not exists export_logs_restaurant_created_idx on public.export_logs (restaurant_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Private auth helper functions (non-exposed schema, no recursion)
-- ---------------------------------------------------------------------------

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
      and (
        sp.role = 'super_admin' or
        (sp.role = 'manager' and sp.restaurant_id = target_restaurant_id)
      )
  );
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on function private.current_user_role() to authenticated;
grant execute on function private.current_restaurant_id() to authenticated;
grant execute on function private.is_super_admin() to authenticated;
grant execute on function private.is_staff_of(uuid) to authenticated;
grant execute on function private.is_manager_of(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Triggers (timestamps, atomic order numbers, invariants, append-only audit)
-- ---------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.assign_order_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_num integer;
begin
  insert into public.restaurant_order_counters (restaurant_id, last_order_number)
  values (new.restaurant_id, 1)
  on conflict (restaurant_id)
  do update set last_order_number = public.restaurant_order_counters.last_order_number + 1
  returning last_order_number into next_num;

  new.order_number := next_num;
  return new;
end;
$$;

create or replace function private.enforce_order_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.restaurant_id is distinct from old.restaurant_id
     or new.table_id is distinct from old.table_id
     or new.session_id is distinct from old.session_id
     or new.order_number is distinct from old.order_number
     or new.subtotal_paise is distinct from old.subtotal_paise
     or new.gst_rate is distinct from old.gst_rate
     or new.gst_paise is distinct from old.gst_paise
     or new.total_paise is distinct from old.total_paise then
    raise exception 'Immutable order fields cannot be modified' using errcode = '22023';
  end if;

  if new.status is distinct from old.status then
    if old.status = 'Received' and new.status in ('Preparing', 'Cancelled') then
      null;
    elsif old.status = 'Preparing' and new.status = 'Ready' then
      null;
    elsif old.status = 'Ready' and new.status = 'Served' then
      null;
    else
      raise exception 'Invalid order status transition from % to %', old.status, new.status using errcode = '22023';
    end if;
  end if;

  if old.released_to_kitchen = true and new.released_to_kitchen = false then
    raise exception 'Cannot retract an order already released to kitchen' using errcode = '22023';
  end if;

  return new;
end;
$$;

create or replace function private.enforce_payment_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.restaurant_id is distinct from old.restaurant_id
     or new.session_id is distinct from old.session_id
     or new.table_id is distinct from old.table_id
     or new.amount_paise is distinct from old.amount_paise
     or new.method is distinct from old.method then
    raise exception 'Immutable payment fields cannot be modified' using errcode = '22023';
  end if;

  if old.status = 'confirmed' and new.status is distinct from old.status then
    raise exception 'Confirmed payment cannot be changed' using errcode = '22023';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only' using errcode = '42501';
end;
$$;

create or replace function private.validate_open_session_child()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s_restaurant uuid;
  s_table uuid;
  s_status text;
begin
  select restaurant_id, table_id, status
    into s_restaurant, s_table, s_status
  from public.table_sessions
  where id = new.session_id;

  if not found then
    raise exception 'Table session not found' using errcode = '22023';
  end if;
  if s_restaurant is distinct from new.restaurant_id or s_table is distinct from new.table_id then
    raise exception 'Session restaurant/table mismatch' using errcode = '42501';
  end if;
  if s_status not in ('pending_acceptance', 'active') then
    raise exception 'Cannot write to a closed or rejected table session' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_require_open_session on public.orders;
create trigger orders_require_open_session before insert on public.orders
  for each row execute function private.validate_open_session_child();

drop trigger if exists payments_require_open_session on public.payments;
create trigger payments_require_open_session before insert on public.payments
  for each row execute function private.validate_open_session_child();

revoke execute on function private.validate_open_session_child() from public, anon, authenticated;

drop trigger if exists restaurants_updated_at on public.restaurants;
create trigger restaurants_updated_at before update on public.restaurants
  for each row execute function private.set_updated_at();

drop trigger if exists staff_profiles_updated_at on public.staff_profiles;
create trigger staff_profiles_updated_at before update on public.staff_profiles
  for each row execute function private.set_updated_at();

drop trigger if exists tables_updated_at on public.tables;
create trigger tables_updated_at before update on public.tables
  for each row execute function private.set_updated_at();

drop trigger if exists table_sessions_updated_at on public.table_sessions;
create trigger table_sessions_updated_at before update on public.table_sessions
  for each row execute function private.set_updated_at();

drop trigger if exists menu_items_updated_at on public.menu_items;
create trigger menu_items_updated_at before update on public.menu_items
  for each row execute function private.set_updated_at();

drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at before update on public.orders
  for each row execute function private.set_updated_at();

drop trigger if exists orders_assign_number on public.orders;
create trigger orders_assign_number before insert on public.orders
  for each row execute function private.assign_order_number();

drop trigger if exists orders_enforce_invariants on public.orders;
create trigger orders_enforce_invariants before update on public.orders
  for each row execute function private.enforce_order_invariants();

drop trigger if exists payments_updated_at on public.payments;
create trigger payments_updated_at before update on public.payments
  for each row execute function private.set_updated_at();

drop trigger if exists payments_enforce_invariants on public.payments;
create trigger payments_enforce_invariants before update on public.payments
  for each row execute function private.enforce_payment_invariants();

drop trigger if exists audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function private.prevent_audit_mutation();

revoke execute on function private.set_updated_at() from public, anon, authenticated;
revoke execute on function private.assign_order_number() from public, anon, authenticated;
revoke execute on function private.enforce_order_invariants() from public, anon, authenticated;
revoke execute on function private.enforce_payment_invariants() from public, anon, authenticated;
revoke execute on function private.prevent_audit_mutation() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row-Level Security & Grants
-- ---------------------------------------------------------------------------

alter table public.restaurants enable row level security;
alter table public.staff_profiles enable row level security;
alter table public.tables enable row level security;
alter table public.table_sessions enable row level security;
alter table public.menu_items enable row level security;
alter table public.menu_sync_logs enable row level security;
alter table public.restaurant_order_counters enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;
alter table public.audit_logs enable row level security;
alter table public.export_logs enable row level security;

-- Revoke public/anon Data API access on every table (customers go through server routes with session token).
revoke all on all tables in schema public from anon;
revoke all on all tables in schema public from authenticated;

grant select on public.restaurants to authenticated;
grant insert, update, delete on public.restaurants to authenticated;

grant select on public.staff_profiles to authenticated;

grant select, insert, update, delete on public.tables to authenticated;

grant select, update on public.table_sessions to authenticated;

grant select, insert, update, delete on public.menu_items to authenticated;

grant select on public.menu_sync_logs to authenticated;

grant select, update on public.orders to authenticated;

grant select on public.order_items to authenticated;

grant select, update on public.payments to authenticated;

grant select on public.audit_logs to authenticated;

grant select on public.export_logs to authenticated;

-- restaurants
create policy restaurants_select on public.restaurants
  for select to authenticated
  using ((select private.is_super_admin()) or id = (select private.current_restaurant_id()));

create policy restaurants_insert on public.restaurants
  for insert to authenticated
  with check ((select private.is_super_admin()));

create policy restaurants_update on public.restaurants
  for update to authenticated
  using ((select private.is_super_admin()))
  with check ((select private.is_super_admin()));

create policy restaurants_delete on public.restaurants
  for delete to authenticated
  using ((select private.is_super_admin()));

-- staff_profiles (writes strictly server-side via service_role)
create policy staff_profiles_select on public.staff_profiles
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_super_admin())
    or (restaurant_id is not null and (select private.is_manager_of(restaurant_id)))
  );

-- tables
create policy tables_select on public.tables
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

create policy tables_insert on public.tables
  for insert to authenticated
  with check ((select private.is_manager_of(restaurant_id)));

create policy tables_update on public.tables
  for update to authenticated
  using ((select private.is_manager_of(restaurant_id)))
  with check ((select private.is_manager_of(restaurant_id)));

create policy tables_delete on public.tables
  for delete to authenticated
  using ((select private.is_manager_of(restaurant_id)));

-- table_sessions (created strictly server-side on QR scan)
create policy table_sessions_select on public.table_sessions
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

create policy table_sessions_update on public.table_sessions
  for update to authenticated
  using ((select private.is_staff_of(restaurant_id)))
  with check ((select private.is_staff_of(restaurant_id)));

-- menu_items
create policy menu_items_select on public.menu_items
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

create policy menu_items_insert on public.menu_items
  for insert to authenticated
  with check ((select private.is_manager_of(restaurant_id)));

create policy menu_items_update on public.menu_items
  for update to authenticated
  using ((select private.is_manager_of(restaurant_id)))
  with check ((select private.is_manager_of(restaurant_id)));

create policy menu_items_delete on public.menu_items
  for delete to authenticated
  using ((select private.is_manager_of(restaurant_id)));

-- menu_sync_logs
create policy menu_sync_logs_select on public.menu_sync_logs
  for select to authenticated
  using ((select private.is_manager_of(restaurant_id)));

-- orders (created strictly server-side after pricing/GST recomputation)
create policy orders_select on public.orders
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

create policy orders_update on public.orders
  for update to authenticated
  using ((select private.is_staff_of(restaurant_id)))
  with check ((select private.is_staff_of(restaurant_id)));

-- order_items
create policy order_items_select on public.order_items
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

-- payments (customers create pending requests strictly server-side; managers confirm)
create policy payments_select on public.payments
  for select to authenticated
  using ((select private.is_staff_of(restaurant_id)));

create policy payments_update on public.payments
  for update to authenticated
  using ((select private.is_manager_of(restaurant_id)))
  with check ((select private.is_manager_of(restaurant_id)));

-- audit_logs (append-only, server inserts via service_role)
create policy audit_logs_select on public.audit_logs
  for select to authenticated
  using (
    (select private.is_super_admin())
    or (restaurant_id is not null and (select private.is_manager_of(restaurant_id)))
  );

-- export_logs (super_admin only)
create policy export_logs_select on public.export_logs
  for select to authenticated
  using ((select private.is_super_admin()));

-- ---------------------------------------------------------------------------
-- Realtime publication (staff tables; customers use signed Broadcast channels)
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'table_sessions'
  ) then
    alter publication supabase_realtime add table public.table_sessions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'payments'
  ) then
    alter publication supabase_realtime add table public.payments;
  end if;
end $$;
