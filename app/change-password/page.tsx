import { redirect } from 'next/navigation';
import { BRAND } from '@/config/brand';
import { getCurrentStaff } from '@/lib/server/auth';
import { ChangePasswordForm } from '@/components/ChangePasswordForm';

export const dynamic = 'force-dynamic';

export default async function ChangePasswordPage() {
  const staff = await getCurrentStaff();
  if (!staff) redirect('/login');

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <span className="text-sm font-medium text-stone-600">{BRAND.name}</span>
      <h1 className="mt-3 text-2xl font-semibold text-stone-900">Change temporary password</h1>
      <p className="mt-1 text-sm text-stone-600">
        Set a new password (at least 10 characters) before continuing to your dashboard.
      </p>
      <ChangePasswordForm />
    </main>
  );
}
