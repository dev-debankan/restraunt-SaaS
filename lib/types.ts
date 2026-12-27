export type StaffRole = 'super_admin' | 'manager' | 'kitchen';

export type OrderStatus = 'Received' | 'Preparing' | 'Ready' | 'Served' | 'Cancelled';

export type PaymentMethod = 'qr' | 'counter' | 'table';
export type PaymentStatus = 'pending' | 'confirmed' | 'rejected';

export type TableSessionStatus = 'pending_acceptance' | 'active' | 'rejected' | 'closed';

export type PlanType = 'one_time' | 'monthly';

export type MenuSyncStatus = 'never' | 'ok' | 'partial' | 'held' | 'failed';

export interface StaffProfile {
  user_id: string;
  restaurant_id: string | null;
  email: string;
  full_name: string;
  role: StaffRole;
  is_active: boolean;
  must_change_password: boolean;
}

export interface CachedMenuItem {
  id: string;
  category: string;
  name: string;
  description: string;
  pricePaise: number;
  isVeg: boolean;
  imageUrl: string | null;
  isAvailable: boolean;
  sortOrder: number;
}

export interface CachedMenu {
  restaurantId: string;
  restaurantName: string;
  gstRate: number;
  version: number;
  syncedAt: string;
  items: CachedMenuItem[];
}

export interface BadMenuRow {
  row: number;
  reason: string;
  raw?: string;
}

export interface BillSummary {
  subtotalPaise: number;
  gstRate: number;
  gstPaise: number;
  totalPaise: number;
}
