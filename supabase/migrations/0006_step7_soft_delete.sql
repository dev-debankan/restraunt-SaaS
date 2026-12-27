-- Step 7: Soft-delete orders (prevent hard DELETE on orders).

alter table public.orders
  add column if not exists deleted_at timestamptz;

create index if not exists orders_restaurant_not_deleted_idx
  on public.orders (restaurant_id, created_at desc)
  where deleted_at is null;

create or replace function private.prevent_order_hard_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Orders cannot be hard-deleted; set deleted_at instead' using errcode = '42501';
end;
$$;

drop trigger if exists orders_prevent_hard_delete on public.orders;
create trigger orders_prevent_hard_delete before delete on public.orders
  for each row execute function private.prevent_order_hard_delete();

revoke execute on function private.prevent_order_hard_delete() from public, anon, authenticated;
