import { HttpError, env, getAdmin, getStripe } from '../lib/deps.js';

// Stripe signs the exact bytes it sends, so the body must not be parsed before verification.
export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks);
}

const PAID_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
const CLOSE_EVENTS = { 'checkout.session.expired': 'expired', 'checkout.session.async_payment_failed': 'failed' };

async function call(admin, name, args) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

async function processEvent(event, admin, stripe) {
  const obj = event.data.object;
  const t = event.type;
  if (t.startsWith('checkout.session.')) {
    if (!obj.metadata || obj.metadata.purpose !== 'driver_verification') return 'ignored_not_ours';
    if (PAID_EVENTS.has(t)) {
      if (obj.payment_status !== 'paid') return 'awaiting_payment';      // async methods confirm later
      const r = await call(admin, 'dv_record_payment', {
        p_session_id: obj.id, p_applicant: obj.metadata.applicant_id, p_payment_intent: obj.payment_intent || null,
        p_amount_cents: obj.amount_total, p_currency: obj.currency,
      });
      if (r === 'unknown_session') throw new Error('checkout session not recorded yet');   // 500 so Stripe retries
      return r;
    }
    if (CLOSE_EVENTS[t]) {
      await call(admin, 'dv_close_checkout', { p_session_id: obj.id, p_status: CLOSE_EVENTS[t] });
      return 'closed';
    }
    return 'ignored';
  }
  if (t.startsWith('identity.verification_session.')) {
    if (!obj.metadata || obj.metadata.purpose !== 'driver_verification') return 'ignored_not_ours';
    // Events can arrive out of order, so act on the session's current state at Stripe, not the event's snapshot.
    const current = await stripe.identity.verificationSessions.retrieve(obj.id);
    return call(admin, 'dv_record_identity', {
      p_session_id: current.id, p_applicant: obj.metadata.applicant_id, p_status: current.status,
    });
  }
  return 'ignored';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  let event, stripe;
  try {
    const raw = await rawBody(req);
    stripe = await getStripe();
    event = stripe.webhooks.constructEvent(raw, req.headers['stripe-signature'], env('STRIPE_WEBHOOK_SECRET'));
  } catch (e) {
    if (e instanceof HttpError) return res.status(500).json({ error: 'server_not_configured' });
    return res.status(400).json({ error: 'bad_signature' });
  }
  try {
    const admin = await getAdmin();
    if ((await call(admin, 'dv_event_begin', { p_event_id: event.id, p_type: event.type })) === 'done') {
      return res.status(200).json({ received: true, duplicate: true });
    }
    const outcome = await processEvent(event, admin, stripe);
    await call(admin, 'dv_event_done', { p_event_id: event.id, p_outcome: String(outcome) });
    return res.status(200).json({ received: true });
  } catch (e) {
    console.error('webhook processing failed', event.id, event.type, e.message);
    return res.status(500).json({ error: 'processing_failed' });   // non-2xx makes Stripe retry
  }
}
