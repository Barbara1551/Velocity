import { route, send } from '../lib/http.js';
import { assertStripeModeAllowed } from '../lib/deps.js';
import { authenticate, requirePendingApplication, rpc } from '../lib/auth.js';

// Decides the path (free spot, paid checkout, or waitlist) and reserves a free spot atomically in Supabase.
export default route(['POST'], async (req, res) => {
  assertStripeModeAllowed();
  const { user, admin } = await authenticate(req);
  await requirePendingApplication(admin, user.id);
  const r = await rpc(admin, 'dv_start', { p_applicant: user.id });
  send(res, 200, r);   // { next: 'identity' | 'payment' | 'waitlist', ... }
});
