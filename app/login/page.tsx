import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BRAND } from '@/config/brand';
import { getCurrentStaff } from '@/lib/server/auth';
import { LoginForm } from '@/components/LoginForm';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const staff = await getCurrentStaff();
  if (staff) {
    if (staff.role === 'super_admin') redirect('/admin');
    if (staff.role === 'manager') redirect('/manager');
    redirect('/kitchen');
  }
  const sp = await searchParams;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <Link href="/" className="text-sm font-medium text-stone-600 hover:text-stone-900">
        ← {BRAND.name}
      </Link>
      <h1 className="mt-4 text-2xl font-semibold text-stone-900">Staff sign in</h1>
      <p className="mt-1 text-sm text-stone-600">
        Sign in with your restaurant manager, kitchen, or super admin account.
      </p>
      <LoginForm nextPath={sp.next} />
    </main>
  );
}
