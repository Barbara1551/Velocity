import { route, send } from '../lib/http.js';
import { HttpError, env, getStripe, assertStripeModeAllowed } from '../lib/deps.js';
import { authenticate, requirePendingApplication, rpc } from '../lib/auth.js';

async function resumeUrl(stripe, id) {
  const s = await stripe.identity.verificationSessions.retrieve(id);   // gives a fresh, valid URL while requires_input
  return s.status === 'requires_input' && s.url ? { url: s.url, resumed: true }
    : s.status === 'processing' ? { state: 'processing' } : { state: 'confirming' };
}

// Creates (or resumes) the applicant's Stripe Identity session. Only someone who already has a reserved free
// spot or a webhook-confirmed payment gets this far. Nothing here marks anything verified.
export default route(['POST'], async (req, res) => {
  assertStripeModeAllowed();
  const { user, admin } = await authenticate(req);
  await requirePendingApplication(admin, user.id);

  const d = await rpc(admin, 'dv_get', { p_applicant: user.id });
  const v = d.verification;
  if (!v || !(v.payment_status === 'paid' || v.spot_reserved_at)) {
    throw new HttpError(409, 'not_ready', 'Finish the earlier step first.');
  }
  if (v.identity_status === 'verified') return send(res, 200, { state: 'verified' });

  const stripe = await getStripe();
  if (v.identity_session_id) {
    const existing = await stripe.identity.verificationSessions.retrieve(v.identity_session_id);
    if (existing.status === 'verified') return send(res, 200, { state: 'confirming' });
    if (existing.status === 'processing') return send(res, 200, { state: 'processing' });
    if (existing.status === 'requires_input' && existing.url) return send(res, 200, { url: existing.url, resumed: true });
    // canceled: start a fresh session. No new spot and no new payment is involved.
  }

  const app = env('APP_URL').replace(/\/$/, '');
  const session = await stripe.identity.verificationSessions.create({
    type: 'document',
    options: { document: { allowed_types: ['driving_license'], require_live_capture: true, require_matching_selfie: true } },
    client_reference_id: user.id,
    metadata: { purpose: 'driver_verification', applicant_id: user.id },
    return_url: `${app}/?verification=return`,
  }, { idempotencyKey: `dv-identity-${user.id}-${v.identity_attempts}` });

  const stored = await rpc(admin, 'dv_set_identity_session', {
    p_applicant: user.id, p_expected_old: v.identity_session_id || null, p_new: session.id,
  });
  if (!stored) {   // a parallel request saved a session first
    const d2 = await rpc(admin, 'dv_get', { p_applicant: user.id });
    const sid = d2.verification && d2.verification.identity_session_id;
    if (sid === session.id) return send(res, 200, { url: session.url });
    await stripe.identity.verificationSessions.cancel(session.id).catch(() => {});
    if (!sid) throw new HttpError(409, 'try_again', 'Try again in a moment.');
    return send(res, 200, await resumeUrl(stripe, sid));
  }
  send(res, 200, { url: session.url });
});
