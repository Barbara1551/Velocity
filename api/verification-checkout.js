import { route, send } from '../lib/http.js';
import { HttpError, env, getStripe, assertStripeModeAllowed } from '../lib/deps.js';
import { authenticate, requirePendingApplication, rpc } from '../lib/auth.js';

// Creates (or resumes) the one Stripe Checkout Session for this application. The amount comes from the
// database, never from the browser; the browser only confirms the amount it was shown.
export default route(['POST'], async (req, res) => {
  assertStripeModeAllowed();
  const { user, admin } = await authenticate(req);
  await requirePendingApplication(admin, user.id);

  const d = await rpc(admin, 'dv_get', { p_applicant: user.id });
  const s = d.settings, v = d.verification;
  if (!v || v.access_path !== 'paid') throw new HttpError(409, 'not_in_paid_path', 'Start verification first.');
  if (v.payment_status === 'paid') throw new HttpError(409, 'already_paid', 'Your verification fee is already paid.');
  if (!s.paid_checkout_enabled || s.fee_cents <= 0) {
    throw new HttpError(409, 'paid_checkout_disabled', 'Paid verification is not available right now.');
  }
  const expected = req.body && req.body.expected_amount_cents;
  if (!Number.isInteger(expected) || expected !== s.fee_cents) {
    throw new HttpError(409, 'amount_changed', 'The verification amount changed. Review it and try again.',
      { amount_cents: s.fee_cents, currency: s.currency });
  }

  const stripe = await getStripe();
  if (d.open_checkout) {
    const existing = await stripe.checkout.sessions.retrieve(d.open_checkout.session_id);
    if (existing.status === 'open' && existing.amount_total === s.fee_cents && existing.url) {
      return send(res, 200, { url: existing.url, resumed: true });
    }
    if (existing.status === 'complete') return send(res, 200, { state: 'confirming' });   // the webhook confirms it
    if (existing.status === 'open') await stripe.checkout.sessions.expire(existing.id);
    await rpc(admin, 'dv_close_checkout', { p_session_id: existing.id, p_status: 'expired' });
  }

  const app = env('APP_URL').replace(/\/$/, '');
  const meta = { purpose: 'driver_verification', applicant_id: user.id };
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    client_reference_id: user.id,
    customer_email: user.email,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: s.currency,
        unit_amount: s.fee_cents,
        product_data: {
          name: 'Velocity driver verification',
          description: 'One-time fee that covers the cost of your driver\u2019s license check, including payment processing.',
        },
      },
    }],
    metadata: meta,
    payment_intent_data: { metadata: meta },
    success_url: `${app}/?checkout=success`,
    cancel_url: `${app}/?checkout=canceled`,
    expires_at: Math.floor(Date.now() / 1000) + 35 * 60,
  });

  const opened = await rpc(admin, 'dv_open_checkout', {
    p_applicant: user.id, p_session_id: session.id, p_amount_cents: s.fee_cents, p_currency: s.currency,
  });
  if (!opened) {   // a parallel request opened a session first: discard ours and use theirs
    await stripe.checkout.sessions.expire(session.id).catch(() => {});
    const d2 = await rpc(admin, 'dv_get', { p_applicant: user.id });
    if (d2.verification && d2.verification.payment_status === 'paid') {
      throw new HttpError(409, 'already_paid', 'Your verification fee is already paid.');
    }
    if (!d2.open_checkout) throw new HttpError(409, 'try_again', 'Try again in a moment.');
    const other = await stripe.checkout.sessions.retrieve(d2.open_checkout.session_id);
    if (other.status === 'open' && other.url) return send(res, 200, { url: other.url, resumed: true });
    return send(res, 200, { state: 'confirming' });
  }
  send(res, 200, { url: session.url });
});
