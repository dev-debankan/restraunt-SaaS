# Daily Backup and Restore Test Runbook

## Daily database backup
- Enable **Daily Backups** (and Point-in-Time Recovery if on Pro) in **Supabase → Project Settings → Database → Backups**.
- Optionally run a scheduled `pg_dump` snapshot encrypted at rest outside Supabase (never commit dumps to git).

## Monthly restore test
1. Restore the latest daily backup to a **separate staging Supabase project** (never overwrite production).
2. Verify row counts on `restaurants`, `orders`, `order_items`, `payments`, `staff_profiles`, and `audit_logs`.
3. Verify RLS policies are intact (`select tablename, rowsecurity from pg_tables where schemaname = 'public';`).
4. Verify a non-admin manager cannot read another restaurant's orders in the restored DB.
5. Verify hard delete on `orders` fails (`orders_prevent_hard_delete`) and soft-deleted rows remain excluded from sales totals.
6. Record the date, tester, backup timestamp, and pass/fail result in your ops log, then delete/pause the staging copy.
