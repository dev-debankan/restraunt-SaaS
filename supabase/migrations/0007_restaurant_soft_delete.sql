-- Soft-delete (archive) restaurants without breaking append-only audit_logs or non-deletable orders.

alter table public.restaurants
  add column if not exists deleted_at timestamptz;

create index if not exists restaurants_not_deleted_idx
  on public.restaurants (created_at desc)
  where deleted_at is null;
