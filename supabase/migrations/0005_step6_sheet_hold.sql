-- Step 6: Hold <50% menu syncs for manager approval and allow 'held' sync status.

alter table public.restaurants
  add column if not exists pending_menu_approval jsonb;

alter table public.restaurants drop constraint if exists restaurants_last_menu_sync_status_check;
alter table public.restaurants
  add constraint restaurants_last_menu_sync_status_check
  check (last_menu_sync_status in ('never', 'ok', 'partial', 'held', 'failed'));

alter table public.menu_sync_logs drop constraint if exists menu_sync_logs_status_check;
alter table public.menu_sync_logs
  add constraint menu_sync_logs_status_check
  check (status in ('ok', 'partial', 'held', 'failed'));
