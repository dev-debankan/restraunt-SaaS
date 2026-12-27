import { getCustomerSession } from '@/lib/server/auth';
import { deriveSessionChannel } from '@/lib/server/crypto';
import { getMenuFromCache, isRedisConfigured } from '@/lib/server/redis';
import { refreshMenuCacheFromDb } from '@/lib/server/menu-sync';
import { CustomerOrderClient } from '@/components/CustomerOrderClient';

export const dynamic = 'force-dynamic';

export default async function OrderPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const sp = await searchParams;
  const { session, reason } = await getCustomerSession();

  if (!session) {
    const state = sp.state || reason || 'missing';
    const message =
      state === 'closed'
        ? 'This table session has ended. Scan the QR code on the table to start a new order.'
        : state === 'rejected'
          ? 'This table request was declined by staff. Please speak with your server.'
          : state === 'rotated' || state === 'invalid'
            ? 'This QR link is not valid anymore. Please scan the latest QR code on your table.'
            : state === 'paused'
              ? 'Ordering is temporarily paused for this restaurant.'
              : state === 'error'
                ? 'Something went wrong opening your table. Please scan the QR code again.'
                : 'Scan the QR code on your restaurant table to open the menu.';

    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="text-xl font-semibold text-stone-900">Scan table QR</h1>
        <p className="mt-2 text-sm text-stone-600">{message}</p>
      </main>
    );
  }

  // Customers read menu strictly from Redis cache. In local dev without Redis, warm the shared in-memory cache from the last synced DB menu if cold.
  let cachedMenu = await getMenuFromCache(session.restaurantId);
  if (!cachedMenu && !isRedisConfigured()) {
    const warmed = await refreshMenuCacheFromDb(session.restaurantId);
    if (warmed) cachedMenu = await getMenuFromCache(session.restaurantId);
  }
  const channel = deriveSessionChannel(session.sessionId);

  return (
    <CustomerOrderClient
      restaurantName={session.restaurantName}
      tableLabel={session.tableLabel}
      gstRate={session.restaurantGstRate}
      upiId={session.restaurantUpiId}
      paymentQrUrl={session.restaurantPaymentQrUrl}
      initialSessionStatus={session.status}
      initialMenu={cachedMenu}
      initialChannel={channel}
    />
  );
}
