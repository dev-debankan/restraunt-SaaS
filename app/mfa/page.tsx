import { redirect } from 'next/navigation';
import { BRAND } from '@/config/brand';
import { getCurrentStaff } from '@/lib/server/auth';
import { MfaClient } from '@/components/MfaClient';

export const dynamic = 'force-dynamic';

export default async function MfaPage() {
  const staff = await getCurrentStaff();
  if (!staff) redirect('/login');
  if (staff.role !== 'super_admin') redirect('/manager');

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <span className="text-sm font-medium text-stone-600">{BRAND.name}</span>
      <h1 className="mt-3 text-2xl font-semibold text-stone-900">Two-factor verification</h1>
      <p className="mt-1 text-sm text-stone-600">
        Super admin accounts require an authenticator code before accessing platform controls.
      </p>
      <MfaClient />
    </main>
  );
}
