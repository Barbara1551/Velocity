import { route, send } from '../lib/http.js';
import { authenticate, rpc } from '../lib/auth.js';
import { publicView } from '../lib/view.js';

// Read-only. Reports what Stripe's signed webhooks have already recorded in Supabase.
export default route(['GET'], async (req, res) => {
  const { user, admin } = await authenticate(req, { rider: false });
  const d = await rpc(admin, 'dv_get', { p_applicant: user.id });
  send(res, 200, publicView(d));
});
