-- Seed data for two fictional restaurants (idempotent).
-- Note: Staff auth users must be created via Supabase Auth (or the setup SQL below / Admin API)
-- and linked into public.staff_profiles with their user_id.

insert into public.restaurants (id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, upi_id, last_menu_sync_status, menu_version, last_menu_sync_at)
values
  (
    '11111111-1111-4111-8111-111111111111',
    'Kaveri Spice Kitchen',
    'kaveri-spice-kitchen',
    'monthly',
    true,
    'https://docs.google.com/spreadsheets/d/1ExampleKaveriSpiceMenuSheet/edit',
    'Sheet1!A:H',
    5.00,
    'kaverispice@okaxis',
    'ok',
    1,
    now()
  ),
  (
    '22222222-2222-4222-8222-222222222222',
    'Harbor Roast Bistro',
    'harbor-roast-bistro',
    'one_time',
    true,
    'https://docs.google.com/spreadsheets/d/1ExampleHarborRoastMenuSheet/edit',
    'Sheet1!A:H',
    12.00,
    'harborroast@okicici',
    'ok',
    1,
    now()
  )
on conflict (id) do nothing;

-- Tables store only the SHA-256 hash of a random 256-bit token (never plaintext, never table numbers)
insert into public.tables (restaurant_id, label, qr_token_hash, is_active, accepts_scans)
values
  ('11111111-1111-4111-8111-111111111111', 'T1', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true),
  ('11111111-1111-4111-8111-111111111111', 'T2', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true),
  ('11111111-1111-4111-8111-111111111111', 'Patio 1', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true),
  ('22222222-2222-4222-8222-222222222222', 'A1', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true),
  ('22222222-2222-4222-8222-222222222222', 'A2', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true),
  ('22222222-2222-4222-8222-222222222222', 'Window 1', encode(digest(replace(replace(replace(encode(gen_random_bytes(32), 'base64'), '+', '-'), '/', '_'), '=', ''), 'sha256'), 'hex'), true, true)
on conflict (restaurant_id, label) do nothing;

-- Sample menu items (prices in paise)
insert into public.menu_items (restaurant_id, category, name, description, price_paise, is_veg, is_available, sort_order, menu_version)
values
  ('11111111-1111-4111-8111-111111111111', 'Starters', 'Crisp Ghee Roast Idli', 'Mini idlis tossed with house spiced podi and ghee.', 19000, true, true, 1, 1),
  ('11111111-1111-4111-8111-111111111111', 'Starters', 'Pepper Chicken Fry', 'Pan-seared chicken with crushed black pepper and curry leaves.', 32000, false, true, 2, 1),
  ('11111111-1111-4111-8111-111111111111', 'Mains', 'Malabar Vegetable Stew', 'Coconut milk stew with garden vegetables, served with appam.', 34000, true, true, 3, 1),
  ('11111111-1111-4111-8111-111111111111', 'Mains', 'Chettinad Chicken Curry', 'Slow-simmered roasted spice gravy with steamed rice.', 42000, false, true, 4, 1),
  ('11111111-1111-4111-8111-111111111111', 'Drinks', 'Filter Coffee', 'South Indian brass-tumbler decoction coffee.', 11000, true, true, 5, 1),
  ('22222222-2222-4222-8222-222222222222', 'Small plates', 'Charred Corn Bruschetta', 'Sourdough toast with roasted sweet corn and herb butter.', 24000, true, true, 1, 1),
  ('22222222-2222-4222-8222-222222222222', 'Small plates', 'Smoked Chicken Skewers', 'Grilled skewers with garlic yogurt dip.', 35000, false, true, 2, 1),
  ('22222222-2222-4222-8222-222222222222', 'Mains', 'Wild Mushroom Pasta', 'Tagliatelle tossed in roasted garlic and thyme oil.', 46000, true, true, 3, 1),
  ('22222222-2222-4222-8222-222222222222', 'Mains', 'Grilled Sea Bass', 'Lemon butter sea bass with mashed potatoes.', 68000, false, true, 4, 1),
  ('22222222-2222-4222-8222-222222222222', 'Beverages', 'Cold Brew Tonic', '16-hour cold brew topped with chilled tonic water.', 21000, true, true, 5, 1)
on conflict (restaurant_id, category, name) do nothing;

-- Example staff profile bootstrap (replace UUIDs after creating auth users in Supabase Auth):
-- insert into public.staff_profiles (user_id, restaurant_id, email, full_name, role)
-- values
--   ('<super_admin_auth_uid>', null, 'admin@example.com', 'Platform Admin', 'super_admin'),
--   ('<kaveri_manager_auth_uid>', '11111111-1111-4111-8111-111111111111', 'manager@kaveri.example', 'Meera Nair', 'manager'),
--   ('<kaveri_kitchen_auth_uid>', '11111111-1111-4111-8111-111111111111', 'kitchen@kaveri.example', 'Arjun Rao', 'kitchen'),
--   ('<harbor_manager_auth_uid>', '22222222-2222-4222-8222-222222222222', 'manager@harbor.example', 'Rohan Mehta', 'manager'),
--   ('<harbor_kitchen_auth_uid>', '22222222-2222-4222-8222-222222222222', 'kitchen@harbor.example', 'Nadia Khan', 'kitchen')
-- on conflict (user_id) do nothing;
