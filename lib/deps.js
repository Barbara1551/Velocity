// Shared server setup. Secrets come only from environment variables and never reach the browser.
export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra || {};
  }
}

export const deps = { overrides: null };   // tests swap in fakes here

export function env(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing environment variable ${name}`);
    throw new HttpError(500, 'server_not_configured', 'Verification is not set up on the server yet.');
  }
  return v;
}

// Live Stripe keys are refused unless you explicitly turn live mode on.
export function assertStripeModeAllowed() {
  const live = /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || '');
  if (live && process.env.STRIPE_LIVE_MODE_ENABLED !== 'true') {
    throw new HttpError(503, 'live_mode_disabled', 'Live Stripe mode is turned off for Velocity.');
  }
}

let admin, stripe;
export async function getAdmin() {
  if (deps.overrides) return deps.overrides.admin();
  if (!admin) {
    const { createClient } = await import('@supabase/supabase-js');
    admin = createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'),
      { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return admin;
}
export async function getUserClient(token) {
  if (deps.overrides) return deps.overrides.userClient(token);
  const { createClient } = await import('@supabase/supabase-js');
  return createClient(env('SUPABASE_URL'), env('SUPABASE_PUBLISHABLE_KEY'), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
export async function getStripe() {
  if (deps.overrides) return deps.overrides.stripe();
  if (!stripe) {
    const { default: Stripe } = await import('stripe');
    stripe = new Stripe(env('STRIPE_SECRET_KEY'), { maxNetworkRetries: 2 });
  }
  return stripe;
}
