import { after, NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import {
  isValidEmail,
  isValidSheetUrl,
  parseGstRate,
  sanitizeSheetRange,
  slugify,
} from '@/lib/validate';
import { logAudit } from '@/lib/server/audit';
import { generateOpaqueToken } from '@/lib/server/crypto';

export async function GET(req: Request) {
  const auth = await requireStaff(['super_admin']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'admin_rest_get', 40, 60, auth.staff.user_id);
  if (limited) return limited;

  const admin = createAdminSupabase();
  let restRes = await (admin as any)
    .from('restaurants')
    .select(
      'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
    )
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  // Safe fallback if migration 0007_restaurant_soft_delete.sql is not yet applied.
  if (restRes.error?.code === '42703') {
    restRes = await (admin as any)
      .from('restaurants')
      .select(
        'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
      )
      .order('created_at', { ascending: false });
  }

  const exportsRes = await (admin as any)
    .from('export_logs')
    .select('id, restaurant_id, format, status, target_sheet_url, error_message, created_at')
    .order('created_at', { ascending: false })
    .limit(20);

  if (restRes.error) {
    return NextResponse.json({ error: 'Could not load restaurants.' }, { status: 500 });
  }

  return NextResponse.json({
    restaurants: restRes.data ?? [],
    exports: exportsRes.data ?? [],
  });
}

export async function POST(req: Request) {
  const auth = await requireStaff(['super_admin']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'admin_rest_post', 10, 60, auth.staff.user_id);
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }
  const allowedKeys = new Set([
    'name',
    'plan',
    'gst_rate',
    'sheet_url',
    'sheet_range',
    'manager_name',
    'manager_email',
    'manager_password',
  ]);
  for (const k of Object.keys(body)) {
    if (!allowedKeys.has(k)) {
      return NextResponse.json({ error: 'Unknown field in request.' }, { status: 400 });
    }
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const plan = body.plan === 'one_time' || body.plan === 'monthly' ? body.plan : 'monthly';
  const gstRate = body.gst_rate !== undefined ? parseGstRate(body.gst_rate) : 5;
  const rawSheet = typeof body.sheet_url === 'string' ? body.sheet_url.trim() : '';
  const sheetRange = sanitizeSheetRange(body.sheet_range);
  const managerEmail =
    typeof body.manager_email === 'string' ? body.manager_email.trim().toLowerCase() : '';
  const managerPassword =
    typeof body.manager_password === 'string' ? body.manager_password : '';
  const managerName =
    typeof body.manager_name === 'string' ? body.manager_name.trim() : 'Restaurant Manager';

  if (name.length < 2 || name.length > 120) {
    return NextResponse.json({ error: 'Restaurant name must be 2 to 120 characters.' }, { status: 400 });
  }
  if (gstRate === null) {
    return NextResponse.json({ error: 'GST rate must be between 0 and 28.' }, { status: 400 });
  }
  if (rawSheet && !isValidSheetUrl(rawSheet)) {
    return NextResponse.json({ error: 'Invalid Google Sheet URL.' }, { status: 400 });
  }
  if (managerEmail && !isValidEmail(managerEmail)) {
    return NextResponse.json({ error: 'Manager email is invalid.' }, { status: 400 });
  }
  if (managerEmail && managerPassword && managerPassword.length < 10) {
    return NextResponse.json(
      { error: 'Temporary manager password must be at least 10 characters (or leave blank to auto-generate).' },
      { status: 400 }
    );
  }
  const effectiveManagerPassword = managerEmail
    ? managerPassword || generateOpaqueToken(12)
    : '';

  const baseSlug = slugify(name) || 'restaurant';
  const slug = `${baseSlug}-${Math.random().toString(36).slice(2, 6)}`;

  const admin = createAdminSupabase();
  const { data: restaurant, error: restErr } = await (admin as any)
    .from('restaurants')
    .insert({
      name,
      slug,
      plan,
      is_active: true,
      gst_rate: gstRate,
      sheet_url: rawSheet || null,
      sheet_range: sheetRange,
    })
    .select(
      'id, name, slug, plan, is_active, sheet_url, sheet_range, gst_rate, last_menu_sync_at, last_menu_sync_status, created_at'
    )
    .single();

  if (restErr || !restaurant) {
    return NextResponse.json({ error: 'Could not create restaurant.' }, { status: 500 });
  }

  let managerCreated = false;
  let managerError: string | null = null;
  let tempCredentials: { email: string; password: string } | null = null;
  if (managerEmail) {
    const { data: userRes, error: userErr } = await admin.auth.admin.createUser({
      email: managerEmail,
      password: effectiveManagerPassword,
      email_confirm: true,
      app_metadata: { role: 'manager', restaurant_id: restaurant.id },
    });
    if (userErr || !userRes.user) {
      console.error('[admin/restaurants] createUser failed:', userErr?.code || 'unknown');
      managerError = 'Could not create manager login account. The email may already be in use.';
    } else {
      const { error: profErr } = await (admin as any).from('staff_profiles').insert({
        user_id: userRes.user.id,
        restaurant_id: restaurant.id,
        email: managerEmail,
        full_name: managerName.slice(0, 120),
        role: 'manager',
        is_active: true,
        must_change_password: true,
      });
      if (profErr) {
        await admin.auth.admin.deleteUser(userRes.user.id);
        managerError = 'Could not save manager profile.';
      } else {
        managerCreated = true;
        tempCredentials = { email: managerEmail, password: effectiveManagerPassword };
      }
    }
  }

  // Write audit log after sending the HTTP response to avoid blocking on an extra DB round-trip.
  after(() =>
    logAudit({
      restaurantId: restaurant.id,
      actorUserId: auth.staff.user_id,
      actorRole: 'super_admin',
      action: 'restaurant_created',
      entityType: 'restaurant',
      entityId: restaurant.id,
      metadata: { name, plan, managerCreated },
      req,
    })
  );

  return NextResponse.json(
    { restaurant, managerCreated, managerError, tempCredentials },
    { status: 201 }
  );
}
