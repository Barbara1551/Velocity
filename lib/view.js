// What the browser may see. No Stripe ids, no settings it does not need.
export function publicView(d) {
  const s = d.settings, v = d.verification;
  const paidAvailable = !!(s.paid_checkout_enabled && s.fee_cents > 0);
  const waiting = !!(v && v.waitlisted_at && !v.spot_reserved_at && v.payment_status !== 'paid');
  return {
    offer: {
      unlimited_free: s.free_spots_total == null,
      free_spots_left: s.free_spots_total == null ? null : Math.max(0, s.free_spots_total - d.spots_taken),
      paid_enabled: paidAvailable,
      amount_cents: paidAvailable ? s.fee_cents : 0,
      currency: s.currency,
    },
    verification: v ? {
      path: v.access_path,
      payment: v.payment_status,
      identity: v.identity_status,
      waitlisted: waiting,
      waitlist_position: waiting ? d.waitlist_position : null,
      paid_amount_cents: v.amount_cents,
    } : null,
  };
}
