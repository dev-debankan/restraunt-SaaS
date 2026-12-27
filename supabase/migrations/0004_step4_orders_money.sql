-- Step 4: Server-enforced money limits, manager order total cap, order idempotency keys,
-- and tighter per-item quantity constraint (1 to 20).

alter table public.restaurants
  add column if not exists max_order_total_paise integer not null default 2500000
    check (max_order_total_paise >= 10000 and max_order_total_paise <= 100000000);

alter table public.orders
  add column if not exists idempotency_key text
    check (idempotency_key is null or idempotency_key ~ '^[A-Za-z0-9_-]{8,100}$');

create unique index if not exists orders_session_idempotency_idx
  on public.orders (session_id, idempotency_key)
  where idempotency_key is not null;

-- Tighten order_items.quantity upper bound from 50 to 20.
alter table public.order_items drop constraint if exists order_items_quantity_check;
alter table public.order_items
  add constraint order_items_quantity_check check (quantity >= 1 and quantity <= 20);
