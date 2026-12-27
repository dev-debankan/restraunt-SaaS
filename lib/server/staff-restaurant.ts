import { redirect } from 'next/navigation';
import { createAdminSupabase } from '../supabase/admin';
import { createServerSupabase } from '../supabase/server';
import { getCurrentStaff } from './auth';
import type { StaffProfile, StaffRole } from '../types';

export interface StaffWithRestaurant {
  staff: StaffProfile;
  restaurant: {
    id: string;
    name: string;
    slug: string;
    is_active: boolean;
    gst_rate: number;
    max_order_total_paise?: number;
    plan: string;
    sheet_url: string | null;
    sheet_range: string;
    upi_id: string | null;
    payment_qr_url: string | null;
    last_menu_sync_at: string | null;
    last_menu_sync_status: string;
    menu_version: number;
  } | null;
}

export async function requireStaffPage(allowedRoles: StaffRole[]): Promise<StaffWithRestaurant> {
  const staff = await getCurrentStaff();
  if (!staff) redirect('/login');
  if (staff.must_change_password) redirect('/change-password');
  if (staff.role === 'super_admin') {
    const supabase = await createServerSupabase();
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== 'aal2') redirect('/mfa');
  }
  if (!allowedRoles.includes(staff.role)) {
    if (staff.role === 'super_admin') redirect('/admin');
    if (staff.role === 'manager') redirect('/manager');
    redirect('/kitchen');
  }

  let restaurant: StaffWithRestaurant['restaurant'] = null;
  if (staff.restaurant_id) {
    const admin = createAdminSupabase();
    const { data } = await (admin as any)
      .from('restaurants')
      .select(
        'id, name, slug, is_active, gst_rate, max_order_total_paise, plan, sheet_url, sheet_range, upi_id, payment_qr_url, last_menu_sync_at, last_menu_sync_status, menu_version'
      )
      .eq('id', staff.restaurant_id)
      .single();
    restaurant = data ?? null;
  }

  return { staff, restaurant };
}
