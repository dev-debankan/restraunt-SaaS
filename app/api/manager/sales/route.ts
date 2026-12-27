import { NextResponse } from 'next/server';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { requireStaff } from '@/lib/server/auth';
import { enforceRateLimit } from '@/lib/server/rate-limit';

function toLocalDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));
}

function toLocalMonth(iso: string): string {
  return toLocalDay(iso).slice(0, 7);
}

export async function GET(req: Request) {
  const auth = await requireStaff(['manager']);
  if ('response' in auth) return auth.response;
  const limited = await enforceRateLimit(req, 'mgr_sales', 30, 60, auth.staff.user_id);
  if (limited) return limited;

  const restaurantId = auth.staff.restaurant_id!;
  const admin = createAdminSupabase();
  const oneYearAgo = new Date(Date.now() - 370 * 24 * 60 * 60 * 1000).toISOString();

  const [ordersRes, paymentsRes] = await Promise.all([
    (admin as any)
      .from('orders')
      .select('status, subtotal_paise, gst_paise, total_paise, created_at')
      .eq('restaurant_id', restaurantId)
      .gte('created_at', oneYearAgo)
      .order('created_at', { ascending: false })
      .limit(5000),
    (admin as any)
      .from('payments')
      .select('status, amount_paise, method, confirmed_at, created_at')
      .eq('restaurant_id', restaurantId)
      .eq('status', 'confirmed')
      .gte('created_at', oneYearAgo)
      .limit(5000),
  ]);

  const dailyMap = new Map<
    string,
    { date: string; orderCount: number; cancelledCount: number; subtotalPaise: number; gstPaise: number; totalPaise: number; confirmedPaise: number }
  >();
  const monthlyMap = new Map<
    string,
    { month: string; orderCount: number; cancelledCount: number; subtotalPaise: number; gstPaise: number; totalPaise: number; confirmedPaise: number }
  >();

  const ensureDay = (date: string) => {
    let row = dailyMap.get(date);
    if (!row) {
      row = { date, orderCount: 0, cancelledCount: 0, subtotalPaise: 0, gstPaise: 0, totalPaise: 0, confirmedPaise: 0 };
      dailyMap.set(date, row);
    }
    return row;
  };
  const ensureMonth = (month: string) => {
    let row = monthlyMap.get(month);
    if (!row) {
      row = { month, orderCount: 0, cancelledCount: 0, subtotalPaise: 0, gstPaise: 0, totalPaise: 0, confirmedPaise: 0 };
      monthlyMap.set(month, row);
    }
    return row;
  };

  for (const o of (ordersRes.data ?? []) as any[]) {
    const day = toLocalDay(o.created_at);
    const month = day.slice(0, 7);
    const dRow = ensureDay(day);
    const mRow = ensureMonth(month);
    if (o.status === 'Cancelled') {
      dRow.cancelledCount += 1;
      mRow.cancelledCount += 1;
    } else {
      dRow.orderCount += 1;
      dRow.subtotalPaise += Number(o.subtotal_paise);
      dRow.gstPaise += Number(o.gst_paise);
      dRow.totalPaise += Number(o.total_paise);
      mRow.orderCount += 1;
      mRow.subtotalPaise += Number(o.subtotal_paise);
      mRow.gstPaise += Number(o.gst_paise);
      mRow.totalPaise += Number(o.total_paise);
    }
  }

  for (const p of (paymentsRes.data ?? []) as any[]) {
    const stamp = p.confirmed_at || p.created_at;
    const day = toLocalDay(stamp);
    const month = toLocalMonth(stamp);
    ensureDay(day).confirmedPaise += Number(p.amount_paise);
    ensureMonth(month).confirmedPaise += Number(p.amount_paise);
  }

  const daily = Array.from(dailyMap.values())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 31);
  const monthly = Array.from(monthlyMap.values())
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 12);

  const todayKey = toLocalDay(new Date().toISOString());
  const monthKey = todayKey.slice(0, 7);

  return NextResponse.json({
    today: dailyMap.get(todayKey) ?? {
      date: todayKey,
      orderCount: 0,
      cancelledCount: 0,
      subtotalPaise: 0,
      gstPaise: 0,
      totalPaise: 0,
      confirmedPaise: 0,
    },
    thisMonth: monthlyMap.get(monthKey) ?? {
      month: monthKey,
      orderCount: 0,
      cancelledCount: 0,
      subtotalPaise: 0,
      gstPaise: 0,
      totalPaise: 0,
      confirmedPaise: 0,
    },
    daily,
    monthly,
  });
}
