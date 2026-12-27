import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';
import { isValidUuid } from '@/lib/validate';
import { buildCsvDocument, exportRowsToGoogleSheet } from '@/lib/server/sheets';
import { logAudit } from '@/lib/server/audit';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireStaff(['super_admin']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'admin_export', 5, 60, auth.staff.user_id);
  if (limited) return limited;

  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid restaurant id.' }, { status: 400 });
  }

  const body = (await req.json().catch(() => ({}))) as { format?: string };
  const format = body.format === 'csv' ? 'csv' : 'google_sheet';

  const admin = createAdminSupabase();
  const { data: restaurant } = await (admin as any)
    .from('restaurants')
    .select('id, name, slug')
    .eq('id', id)
    .single();

  if (!restaurant) {
    return NextResponse.json({ error: 'Restaurant not found.' }, { status: 404 });
  }

  const [ordersRes, paymentsRes, menuRes, tablesRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select('order_number, status, subtotal_paise, gst_rate, gst_paise, total_paise, note, created_at')
      .eq('restaurant_id', id)
      .order('created_at', { ascending: false })
      .limit(5000),
    (admin as any)
      .from('payments')
      .select('method, status, amount_paise, reference_note, created_at, confirmed_at')
      .eq('restaurant_id', id)
      .order('created_at', { ascending: false })
      .limit(5000),
    (admin as any)
      .from('menu_items')
      .select('category, name, description, price_paise, is_veg, is_available')
      .eq('restaurant_id', id)
      .order('category', { ascending: true }),
    (admin as any)
      .from('tables')
      .select('label, is_active, created_at')
      .eq('restaurant_id', id)
      .order('label', { ascending: true }),
  ]);

  const orderRows: unknown[][] = [
    ['order_number', 'status', 'subtotal_inr', 'gst_rate', 'gst_inr', 'total_inr', 'note', 'created_at'],
    ...((ordersRes.data ?? []) as any[]).map((o) => [
      o.order_number,
      o.status,
      (o.subtotal_paise / 100).toFixed(2),
      o.gst_rate,
      (o.gst_paise / 100).toFixed(2),
      (o.total_paise / 100).toFixed(2),
      o.note ?? '',
      o.created_at,
    ]),
  ];

  const paymentRows: unknown[][] = [
    ['method', 'status', 'amount_inr', 'reference_note', 'created_at', 'confirmed_at'],
    ...((paymentsRes.data ?? []) as any[]).map((p) => [
      p.method,
      p.status,
      (p.amount_paise / 100).toFixed(2),
      p.reference_note ?? '',
      p.created_at,
      p.confirmed_at ?? '',
    ]),
  ];

  const menuRows: unknown[][] = [
    ['category', 'name', 'description', 'price_inr', 'veg', 'available'],
    ...((menuRes.data ?? []) as any[]).map((m) => [
      m.category,
      m.name,
      m.description ?? '',
      (m.price_paise / 100).toFixed(2),
      m.is_veg ? 'yes' : 'no',
      m.is_available ? 'yes' : 'no',
    ]),
  ];

  const tableRows: unknown[][] = [
    ['label', 'active', 'created_at'],
    ...((tablesRes.data ?? []) as any[]).map((t) => [t.label, t.is_active ? 'yes' : 'no', t.created_at]),
  ];

  if (format === 'csv') {
    const csv = buildCsvDocument([
      [`Export: ${restaurant.name}`],
      [],
      ['--- ORDERS ---'],
      ...orderRows,
      [],
      ['--- PAYMENTS ---'],
      ...paymentRows,
      [],
      ['--- MENU ---'],
      ...menuRows,
      [],
      ['--- TABLES ---'],
      ...tableRows,
    ]);

    await (admin as any).from('export_logs').insert({
      restaurant_id: id,
      requested_by: auth.staff.user_id,
      format: 'csv',
      status: 'ok',
    });

    await logAudit({
      restaurantId: id,
      actorUserId: auth.staff.user_id,
      actorRole: 'super_admin',
      action: 'restaurant_data_exported',
      entityType: 'restaurant',
      entityId: id,
      metadata: { format: 'csv' },
      req,
    });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${restaurant.slug}-export.csv"`,
      },
    });
  }

  try {
    const title = `${restaurant.name} export (${new Date().toISOString().slice(0, 10)})`;
    const exported = await exportRowsToGoogleSheet({
      title,
      sheets: [
        { name: 'Orders', rows: orderRows },
        { name: 'Payments', rows: paymentRows },
        { name: 'Menu', rows: menuRows },
        { name: 'Tables', rows: tableRows },
      ],
    });

    await (admin as any).from('export_logs').insert({
      restaurant_id: id,
      requested_by: auth.staff.user_id,
      target_sheet_url: exported.spreadsheetUrl,
      format: 'google_sheet',
      status: 'ok',
    });

    await logAudit({
      restaurantId: id,
      actorUserId: auth.staff.user_id,
      actorRole: 'super_admin',
      action: 'restaurant_data_exported',
      entityType: 'restaurant',
      entityId: id,
      metadata: { format: 'google_sheet', spreadsheetId: exported.spreadsheetId },
      req,
    });

    return NextResponse.json({ spreadsheetUrl: exported.spreadsheetUrl });
  } catch (err) {
    console.error('[admin/export] failed:', err instanceof Error ? err.message : 'unknown');
    const safeMsg = 'Google Sheet export failed. Check server credentials or use CSV export.';
    await (admin as any).from('export_logs').insert({
      restaurant_id: id,
      requested_by: auth.staff.user_id,
      format: 'google_sheet',
      status: 'failed',
      error_message: safeMsg,
    });
    return NextResponse.json({ error: safeMsg }, { status: 422 });
  }
}
