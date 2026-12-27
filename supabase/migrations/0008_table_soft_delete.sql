-- Soft-delete (archive) tables that have past orders or payments so sales history stays intact.

alter table public.tables
  add column if not exists deleted_at timestamptz;

alter table public.tables
  drop constraint if exists tables_restaurant_id_label_key;

create unique index if not exists tables_restaurant_active_label_idx
  on public.tables (restaurant_id, label)
  where deleted_at is null;

create index if not exists tables_restaurant_not_deleted_idx
  on public.tables (restaurant_id, label)
  where deleted_at is null;
