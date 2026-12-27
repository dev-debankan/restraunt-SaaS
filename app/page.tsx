import Link from 'next/link';
import { BRAND } from '@/config/brand';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-between px-5 py-10">
      <header className="flex items-center justify-between border-b border-stone-200 pb-4">
        <span className="text-lg font-semibold tracking-tight text-stone-900">{BRAND.name}</span>
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center rounded-lg border border-stone-300 px-4 text-sm font-medium text-stone-900 hover:bg-stone-50"
        >
          Staff login
        </Link>
      </header>

      <section className="py-12">
        <h1 className="text-3xl font-semibold leading-tight text-stone-900 sm:text-4xl">
          Scan your table QR to order
        </h1>
        <p className="mt-4 text-base text-stone-600">{BRAND.tagline}.</p>
        <p className="mt-3 text-sm text-stone-500">
          Diners scan the QR code placed on their table to browse the menu, place an order, track
          live kitchen status, and choose how to pay. No app download or login needed.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex min-h-12 items-center rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            Open staff portal
          </Link>
        </div>
      </section>

      <footer className="border-t border-stone-200 pt-4 text-xs text-stone-500">
        {BRAND.name} · Support: {BRAND.supportEmail}
      </footer>
    </main>
  );
}
