'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BRAND } from '@/config/brand';
import type { StaffRole } from '@/lib/types';

interface NavLink {
  href: string;
  label: string;
}

export function StaffNav({
  role,
  restaurantName,
  staffName,
}: {
  role: StaffRole;
  restaurantName?: string | null;
  staffName: string;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const links: NavLink[] =
    role === 'super_admin'
      ? [{ href: '/admin', label: 'Restaurants' }]
      : role === 'manager'
        ? [
            { href: '/manager', label: 'Overview' },
            { href: '/kitchen', label: 'Kitchen' },
            { href: '/manager/menu', label: 'Menu' },
            { href: '/manager/tables', label: 'Tables' },
            { href: '/manager/payments', label: 'Payments' },
            { href: '/manager/sales', label: 'Sales' },
            { href: '/manager/settings', label: 'Settings' },
            { href: '/manager/staff', label: 'Staff' },
          ]
        : [{ href: '/kitchen', label: 'Kitchen board' }];

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }

  return (
    <header className="no-print border-b border-stone-200 bg-white">
      <div className="mx-auto max-w-6xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-base font-semibold text-stone-900">{BRAND.name}</span>
            {restaurantName ? (
              <span className="ml-2 text-sm text-stone-500">· {restaurantName}</span>
            ) : (
              <span className="ml-2 text-sm text-stone-500">· Platform admin</span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-stone-600 sm:inline">{staffName}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-10 rounded-lg border border-stone-300 px-3 text-sm font-medium text-stone-800 hover:bg-stone-50"
            >
              Sign out
            </button>
          </div>
        </div>

        <nav className="mt-3 flex gap-1 overflow-x-auto pb-1">
          {links.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== '/manager' &&
                item.href !== '/admin' &&
                pathname.startsWith(`${item.href}/`));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex min-h-10 shrink-0 items-center rounded-lg px-3.5 text-sm font-medium ${
                  active
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-stone-700 hover:bg-stone-100'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
