import type { BillSummary, OrderStatus } from './types';

export const ORDER_STATUSES: OrderStatus[] = [
  'Received',
  'Preparing',
  'Ready',
  'Served',
  'Cancelled',
];

export const ACTIVE_ORDER_STATUSES: OrderStatus[] = ['Received', 'Preparing', 'Ready'];

export function getNextOrderStatus(current: OrderStatus): OrderStatus | null {
  switch (current) {
    case 'Received':
      return 'Preparing';
    case 'Preparing':
      return 'Ready';
    case 'Ready':
      return 'Served';
    default:
      return null;
  }
}

export function canTransitionOrderStatus(from: OrderStatus, to: OrderStatus): boolean {
  if (from === 'Received') return to === 'Preparing' || to === 'Cancelled';
  if (from === 'Preparing') return to === 'Ready';
  if (from === 'Ready') return to === 'Served';
  return false;
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === 'Received';
}

export function computeBill(subtotalPaise: number, gstRate: number): BillSummary {
  const safeSubtotal = Math.max(0, Math.round(subtotalPaise));
  const safeRate = Math.min(28, Math.max(0, Number(gstRate) || 0));
  const gstPaise = Math.round((safeSubtotal * safeRate) / 100);
  return {
    subtotalPaise: safeSubtotal,
    gstRate: safeRate,
    gstPaise,
    totalPaise: safeSubtotal + gstPaise,
  };
}

export function formatMoney(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}
