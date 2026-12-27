-- Step 3: Hash table QR tokens (drop plaintext), add accepts_scans gate for closed tables,
-- add 4-hour idle session expiry tracking, and require active session for orders/payments.

-- 1) Hash tables.qr_token and drop plaintext column.
alter table public.tables add column if not exists qr_token_hash text;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'tables' and column_name = 'qr_token'
  ) then
    update public.tables
      set qr_token_hash = encode(digest(qr_token, 'sha256'), 'hex')
      where qr_token_hash is null;
  end if;
end $$;

alter table public.tables alter column qr_token_hash set not null;
alter table public.tables drop constraint if exists tables_qr_token_hash_check;
alter table public.tables add constraint tables_qr_token_hash_check check (qr_token_hash ~ '^[a-f0-9]{64}$');
alter table public.tables drop constraint if exists tables_qr_token_hash_key;
alter table public.tables add constraint tables_qr_token_hash_key unique (qr_token_hash);

alter table public.tables drop column if exists qr_token;

-- Track whether a table accepts new QR scans (set false when staff close the table).
alter table public.tables add column if not exists accepts_scans boolean not null default true;

-- 2) Track session idle activity and close reason.
alter table public.table_sessions add column if not exists last_active_at timestamptz not null default now();
alter table public.table_sessions add column if not exists closed_reason text
  check (closed_reason is null or closed_reason in ('closed_by_staff', 'idle_expired', 'rejected'));

update public.table_sessions
  set last_active_at = coalesce(updated_at, created_at)
  where last_active_at is null;

create index if not exists table_sessions_status_last_active_idx
  on public.table_sessions (status, last_active_at);

-- 3) A table session starts only when staff accept the table: block orders/payments on pending_acceptance.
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
  if s_status <> 'active' then
    raise exception 'Table session must be accepted by staff before ordering or paying' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke execute on function private.validate_open_session_child() from public, anon, authenticated;
