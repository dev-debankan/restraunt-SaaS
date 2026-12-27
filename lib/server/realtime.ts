import { deriveSessionChannel } from './crypto';

export async function broadcastSessionUpdate(
  sessionId: string,
  event: 'session_update' | 'order_update' | 'payment_update',
  payload: Record<string, unknown> = {}
): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;

  const topic = deriveSessionChannel(sessionId);
  try {
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          {
            topic,
            event,
            payload: { ...payload, at: new Date().toISOString() },
          },
        ],
      }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Non-fatal: customer view also polls /api/customer/status as a safety net.
  }
}
