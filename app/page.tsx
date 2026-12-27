import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { BRAND } from '@/config/brand';
import { CONTACT, getMailtoHref, getWhatsAppHref } from '@/config/contact';

const pageTitle = `${BRAND.name} — Table orders, straight to your kitchen`;
const pageDescription =
  'QR table ordering for restaurants. Guests scan, order, track live kitchen status, and choose how to pay with no app. Menu syncs from Google Sheets with GST billing and sales reports.';

export const metadata: Metadata = {
  title: pageTitle,
  description: pageDescription,
  openGraph: {
    type: 'website',
    title: pageTitle,
    description: pageDescription,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: `${BRAND.name} guest menu beside the live kitchen board`,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: pageTitle,
    description: pageDescription,
    images: ['/og-image.png'],
  },
};

const WORKFLOW_STEPS = [
  {
    number: '01',
    title: 'Scan the table QR',
    body: 'Each table has its own random QR link printed from your dashboard. It opens straight in the phone browser with no app download or guest login.',
  },
  {
    number: '02',
    title: 'Browse and order on the phone',
    body: 'Guests filter by category or veg, search dishes, add notes for the kitchen, and see the running bill with your GST rate before placing the order.',
    shots: [
      {
        src: '/screenshots/menu.png',
        alt: `Guest phone menu in ${BRAND.name} showing search, Veg only filter, category tabs, dish prices, and Add buttons`,
        width: 780,
        height: 1688,
        caption: 'Guest menu',
      },
      {
        src: '/screenshots/cart.png',
        alt: `Open order drawer in ${BRAND.name} showing selected items, quantity steppers, kitchen note, subtotal, GST, and Place order button`,
        width: 780,
        height: 1688,
        caption: 'Cart with GST',
      },
    ],
  },
  {
    number: '03',
    title: 'Staff accept the table and the kitchen gets the order',
    body: 'New table scans wait for staff approval before their first order enters the kitchen queue. Sound alerts flag incoming orders, and staff move statuses forward in one tap.',
    shot: {
      src: '/screenshots/kitchen.png',
      alt: `${BRAND.name} kitchen board showing a pending table acceptance request alongside active table orders`,
      width: 2880,
      height: 1800,
      caption: 'Live kitchen board',
    },
  },
  {
    number: '04',
    title: 'Track live status from the table',
    body: 'Guests follow every order through Received, Preparing, Ready, and Served in real time. Orders can be cancelled only before Preparing starts.',
    shot: {
      src: '/screenshots/status.png',
      alt: `Guest bill and order status screen in ${BRAND.name} showing Order #1 and Order #2 in Preparing, running GST bill, and payment choices`,
      width: 780,
      height: 1688,
      caption: 'Live status and bill',
    },
  },
  {
    number: '05',
    title: 'Pay by QR, at the counter, or at the table',
    body: 'Diners pick Pay by QR, At counter, or At table right under their running bill. Payments stay pending until staff confirm receipt and close the table.',
  },
] as const;

const OWNER_LIST = [
  {
    title: 'Live kitchen board',
    body: 'New tables appear first for acceptance. Active orders group by table with sound alerts and one-tap status changes.',
  },
  {
    title: 'Staff logins',
    body: 'Separate manager and kitchen accounts. Temporary manager passwords must be changed on first sign-in.',
  },
  {
    title: 'GST on the bill',
    body: 'Set your restaurant’s GST rate once in settings. The server recalculates item prices, GST, and totals on every order.',
  },
  {
    title: 'Printable table QR codes',
    body: 'Create tables, print QR sheets from your dashboard, disable tables, or rotate a QR token whenever needed.',
  },
] as const;

const INCLUDED_ITEMS = [
  'Guest QR menu, cart, GST bill, and live order tracking',
  'Kitchen board with table acceptance and sound alerts',
  'Google Sheet menu sync with Redis cache and bad-row report',
  'Payment QR, counter, and table methods with staff confirmation',
  'Printable table QR sheets, staff logins, and daily/monthly sales',
] as const;

const FAQ_ITEMS = [
  {
    question: 'Do guests need an app?',
    answer:
      'No. Guests scan the QR code on the table and the menu opens directly in their phone browser. There is no app download or guest account.',
  },
  {
    question: 'How do I change the menu?',
    answer:
      'Edit your view-only Google Sheet and run a sync from the manager dashboard. Bad rows are skipped and reported by row number, and if a sync fails the last good menu stays live.',
  },
  {
    question: 'Where does payment go?',
    answer:
      'Directly to the restaurant. Guests either scan your uploaded payment QR / UPI ID, pay at the counter, or pay at the table. Every payment stays pending until staff confirm it.',
  },
  {
    question: 'Can someone order later from an old QR photo?',
    answer:
      'Each new scan must be accepted by staff before its first order reaches the kitchen. Closing a table ends that session immediately, and managers can rotate any table’s QR link.',
  },
] as const;

function PhoneShot({
  src,
  alt,
  width,
  height,
  priority = false,
  className = '',
}: {
  src: string;
  alt: string;
  width: number;
  height: number;
  priority?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-stone-200 bg-white ${className}`}
    >
      <Image
        src={src}
        alt={alt}
        width={width}
        height={height}
        priority={priority}
        className="block h-auto w-full"
      />
    </div>
  );
}

function DesktopShot({
  src,
  alt,
  width,
  height,
  priority = false,
  className = '',
}: {
  src: string;
  alt: string;
  width: number;
  height: number;
  priority?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-lg border border-stone-200 bg-white ${className}`}
    >
      <Image
        src={src}
        alt={alt}
        width={width}
        height={height}
        priority={priority}
        className="block h-auto w-full"
      />
    </div>
  );
}

export default function HomePage() {
  const whatsappHref = getWhatsAppHref();
  const mailtoHref = getMailtoHref();
  const primaryDemoHref = whatsappHref ?? '#book-demo';

  return (
    <div className="min-h-screen bg-white text-stone-900">
      <header className="sticky top-0 z-20 border-b border-stone-200 bg-white/95">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link
            href="/"
            className="shrink-0 text-base font-semibold tracking-tight text-stone-900"
          >
            {BRAND.name}
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-2 sm:gap-6">
            <a
              href="#how-it-works"
              className="hidden text-sm text-stone-600 hover:text-stone-900 md:inline"
            >
              How it works
            </a>
            <a
              href="#pricing"
              className="hidden text-sm text-stone-600 hover:text-stone-900 md:inline"
            >
              Pricing
            </a>
            <Link
              href="/login"
              className="inline-flex min-h-10 items-center px-2 text-sm text-stone-700 hover:text-stone-900 sm:px-1"
            >
              Staff login
            </Link>
            <a
              href={primaryDemoHref}
              className="inline-flex min-h-10 shrink-0 items-center rounded-lg bg-[var(--accent)] px-3.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] sm:px-4"
            >
              Book a demo
            </a>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-5 pb-16 pt-10 sm:px-8 sm:pb-24 sm:pt-14">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-[var(--accent)]">
              QR table ordering for restaurants
            </p>
            <h1 className="mt-3 text-4xl font-semibold leading-[1.08] tracking-tight text-stone-900 sm:text-5xl lg:text-6xl">
              Table orders, straight to your kitchen
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-stone-600 sm:text-lg">
              Guests scan, order and track on their own phone, with no app. Your staff accept each
              table, manage orders on one live board, and confirm payments directly.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href={primaryDemoHref}
                className="inline-flex min-h-12 items-center rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
              >
                Book a demo
              </a>
              <a
                href="#how-it-works"
                className="inline-flex min-h-12 items-center rounded-lg border border-stone-300 bg-white px-5 text-sm font-medium text-stone-900 hover:bg-stone-50"
              >
                See how it works
              </a>
            </div>
          </div>

          <div className="mt-10 rounded-xl border border-stone-200 bg-stone-50 p-3 sm:mt-12 sm:p-5">
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[minmax(0,0.29fr)_minmax(0,1fr)] md:gap-5">
              <div>
                <PhoneShot
                  src="/screenshots/menu.png"
                  alt={`Guest phone menu in ${BRAND.name} with categories, search, Veg only filter, and Add buttons`}
                  width={780}
                  height={1688}
                  priority
                  className="mx-auto max-w-[260px] md:max-w-none"
                />
                <p className="mt-2.5 text-xs text-stone-500">Guest phone menu</p>
              </div>
              <div>
                <DesktopShot
                  src="/screenshots/kitchen.png"
                  alt={`Live kitchen board in ${BRAND.name} showing Table Patio 1 awaiting acceptance and active orders for Table T1 and Table T2`}
                  width={2880}
                  height={1800}
                  priority
                />
                <p className="mt-2.5 text-xs text-stone-500">Kitchen board</p>
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section
          id="how-it-works"
          className="border-t border-stone-200 bg-white py-16 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="max-w-xl">
              <p className="text-sm font-medium text-[var(--accent)]">How it works</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                Five clear steps from table scan to paid bill
              </h2>
            </div>

            <ol className="mt-12 divide-y divide-stone-200 border-y border-stone-200">
              {WORKFLOW_STEPS.map((step) => {
                if ('shots' in step) {
                  return (
                    <li
                      key={step.number}
                      className="grid grid-cols-1 gap-8 py-10 sm:py-14 lg:grid-cols-[minmax(0,0.42fr)_minmax(0,1fr)] lg:items-start lg:gap-12"
                    >
                      <div className="max-w-md">
                        <span className="font-mono text-sm text-[var(--accent)]">
                          {step.number}
                        </span>
                        <h3 className="mt-2 text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                          {step.title}
                        </h3>
                        <p className="mt-3 text-base leading-relaxed text-stone-600">
                          {step.body}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-4 rounded-xl border border-stone-200 bg-stone-50 p-3 sm:gap-6 sm:p-6">
                        {step.shots.map((shot) => (
                          <figure key={shot.src}>
                            <PhoneShot
                              src={shot.src}
                              alt={shot.alt}
                              width={shot.width}
                              height={shot.height}
                            />
                            <figcaption className="mt-2 text-xs text-stone-500">
                              {shot.caption}
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </li>
                  );
                }

                if ('shot' in step && step.number === '03') {
                  return (
                    <li
                      key={step.number}
                      className="grid grid-cols-1 gap-8 py-10 sm:py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.38fr)] lg:items-center lg:gap-12"
                    >
                      <figure className="order-2 rounded-xl border border-stone-200 bg-stone-50 p-3 sm:p-5 lg:order-1">
                        <DesktopShot
                          src={step.shot.src}
                          alt={step.shot.alt}
                          width={step.shot.width}
                          height={step.shot.height}
                        />
                        <figcaption className="mt-2 text-xs text-stone-500">
                          {step.shot.caption}
                        </figcaption>
                      </figure>

                      <div className="order-1 max-w-md lg:order-2">
                        <span className="font-mono text-sm text-[var(--accent)]">
                          {step.number}
                        </span>
                        <h3 className="mt-2 text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                          {step.title}
                        </h3>
                        <p className="mt-3 text-base leading-relaxed text-stone-600">
                          {step.body}
                        </p>
                      </div>
                    </li>
                  );
                }

                if ('shot' in step && step.number === '04') {
                  return (
                    <li
                      key={step.number}
                      className="grid grid-cols-1 gap-8 py-10 sm:py-14 lg:grid-cols-[minmax(0,0.52fr)_minmax(0,0.48fr)] lg:items-center lg:gap-12"
                    >
                      <div className="max-w-md">
                        <span className="font-mono text-sm text-[var(--accent)]">
                          {step.number}
                        </span>
                        <h3 className="mt-2 text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                          {step.title}
                        </h3>
                        <p className="mt-3 text-base leading-relaxed text-stone-600">
                          {step.body}
                        </p>
                      </div>

                      <figure className="rounded-xl border border-stone-200 bg-stone-50 p-4 sm:p-6">
                        <PhoneShot
                          src={step.shot.src}
                          alt={step.shot.alt}
                          width={step.shot.width}
                          height={step.shot.height}
                          className="mx-auto max-w-[290px]"
                        />
                        <figcaption className="mt-2.5 text-center text-xs text-stone-500">
                          {step.shot.caption}
                        </figcaption>
                      </figure>
                    </li>
                  );
                }

                return (
                  <li
                    key={step.number}
                    className="grid grid-cols-1 gap-4 py-10 sm:py-12 lg:grid-cols-[minmax(0,0.18fr)_minmax(0,0.82fr)] lg:items-baseline"
                  >
                    <span className="font-mono text-sm text-[var(--accent)]">
                      {step.number}
                    </span>
                    <div className="max-w-2xl">
                      <h3 className="text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                        {step.title}
                      </h3>
                      <p className="mt-2.5 text-base leading-relaxed text-stone-600">
                        {step.body}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        {/* For owners */}
        <section className="border-t border-stone-200 bg-stone-50 py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="max-w-xl">
              <p className="text-sm font-medium text-[var(--accent)]">For owners</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                Run the menu, floor, and sales from one dashboard
              </h2>
            </div>

            {/* Menu sync band */}
            <div className="mt-12 grid grid-cols-1 gap-8 border-t border-stone-200 pt-10 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,1fr)] lg:items-start lg:gap-12">
              <div>
                <h3 className="text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                  Menu from a Google Sheet
                </h3>
                <p className="mt-3 text-base leading-relaxed text-stone-600">
                  Update dish names, prices, categories, or availability in a view-only sheet.
                  Sync pushes valid rows to the database and Redis cache, reports bad rows by row
                  number, and keeps your last good menu live if a sync fails.
                </p>
              </div>
              <figure>
                <DesktopShot
                  src="/screenshots/menu-sync.png"
                  alt={`Manager menu sync screen in ${BRAND.name} showing Upstash Redis cache status, partial sync summary, and skipped bad rows`}
                  width={2880}
                  height={1800}
                />
                <figcaption className="mt-2 text-xs text-stone-500">
                  Menu sync with bad-row reporting and Redis cache status
                </figcaption>
              </figure>
            </div>

            {/* Sales band */}
            <div className="mt-14 grid grid-cols-1 gap-8 border-t border-stone-200 pt-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.34fr)] lg:items-start lg:gap-12">
              <figure className="order-2 lg:order-1">
                <DesktopShot
                  src="/screenshots/sales.png"
                  alt={`Manager sales screen in ${BRAND.name} showing daily and monthly billed orders, GST totals, and confirmed payments`}
                  width={2880}
                  height={1800}
                />
                <figcaption className="mt-2 text-xs text-stone-500">
                  Daily and monthly sales breakdown with GST and confirmed payments
                </figcaption>
              </figure>
              <div className="order-1 lg:order-2">
                <h3 className="text-xl font-semibold tracking-tight text-stone-900 sm:text-2xl">
                  Daily and monthly sales
                </h3>
                <p className="mt-3 text-base leading-relaxed text-stone-600">
                  Review billed orders, cancelled orders, subtotal, GST, and staff-confirmed
                  payments by day or month without exporting spreadsheets manually.
                </p>
              </div>
            </div>

            {/* Remaining owner capabilities as clean typographic rows */}
            <dl className="mt-14 grid grid-cols-1 gap-x-12 gap-y-8 border-t border-stone-200 pt-10 sm:grid-cols-2">
              {OWNER_LIST.map((item) => (
                <div key={item.title} className="border-l-2 border-stone-300 pl-5">
                  <dt className="text-lg font-semibold tracking-tight text-stone-900">
                    {item.title}
                  </dt>
                  <dd className="mt-1.5 text-sm leading-relaxed text-stone-600 sm:text-base">
                    {item.body}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-stone-200 bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.46fr)_minmax(0,0.54fr)] lg:items-start lg:gap-16">
              <div>
                <p className="text-sm font-medium text-[var(--accent)]">Pricing</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                  Simple pricing per restaurant
                </h2>
                <div className="mt-8 border-t border-stone-200 pt-6">
                  <p className="text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">
                    From ₹1,000
                    <span className="text-lg font-normal text-stone-500"> / month</span>
                  </p>
                  <p className="mt-2 text-base text-stone-600">
                    Plus ₹1,500 one-time setup per restaurant.
                  </p>
                </div>
                <div className="mt-8">
                  <a
                    href={primaryDemoHref}
                    className="inline-flex min-h-12 items-center rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Book a demo
                  </a>
                </div>
              </div>

              <div className="border-t border-stone-200 pt-6 lg:border-t-0 lg:pt-10">
                <p className="text-sm font-medium text-stone-900">What is included</p>
                <ul className="mt-4 divide-y divide-stone-200 border-y border-stone-200">
                  {INCLUDED_ITEMS.map((item) => (
                    <li key={item} className="py-3.5 text-sm text-stone-700 sm:text-base">
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-stone-200 bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.34fr)_minmax(0,0.66fr)] lg:gap-16">
              <div>
                <p className="text-sm font-medium text-[var(--accent)]">FAQ</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                  Common questions
                </h2>
              </div>

              <div className="divide-y divide-stone-200 border-y border-stone-200">
                {FAQ_ITEMS.map((faq) => (
                  <details key={faq.question} className="group py-5">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-base font-medium text-stone-900 sm:text-lg">
                      <span>{faq.question}</span>
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-xl leading-none text-stone-500 group-open:hidden"
                      >
                        +
                      </span>
                      <span
                        aria-hidden="true"
                        className="hidden shrink-0 text-xl leading-none text-stone-500 group-open:inline"
                      >
                        −
                      </span>
                    </summary>
                    <p className="mt-3 max-w-2xl text-sm leading-relaxed text-stone-600 sm:text-base">
                      {faq.answer}
                    </p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section
          id="book-demo"
          className="border-t border-stone-200 bg-stone-50 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-medium text-[var(--accent)]">Book a demo</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
                See {BRAND.name} running on a real menu
              </h2>
              <p className="mt-3 text-base leading-relaxed text-stone-600">
                Message us to walk through table QR ordering, kitchen alerts, and Google Sheet
                menu sync for your restaurant.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                {whatsappHref ? (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-12 items-center rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Book a demo on WhatsApp
                  </a>
                ) : (
                  <a
                    href={mailtoHref}
                    className="inline-flex min-h-12 items-center rounded-lg bg-[var(--accent)] px-6 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
                  >
                    Book a demo
                  </a>
                )}

                <a
                  href={mailtoHref}
                  className="inline-flex min-h-12 items-center rounded-lg border border-stone-300 bg-white px-5 text-sm font-medium text-stone-900 hover:bg-stone-50"
                >
                  {CONTACT.email}
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 text-sm text-stone-500 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-medium text-stone-900">{BRAND.name}</span>
            <Link href="/login" className="hover:text-stone-900">
              Staff login
            </Link>
            <a href={mailtoHref} className="hover:text-stone-900">
              {CONTACT.email}
            </a>
          </div>
          <p className="text-xs text-stone-500">Created by SHENRONIX</p>
        </div>
      </footer>
    </div>
  );
}
