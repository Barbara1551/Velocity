import { HttpError, getAdmin, getUserClient } from './deps.js';

// 1) validate the Supabase session, 2) let the database confirm verified Dickinson access and the role.
export async function authenticate(req, { rider = true } = {}) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers['authorization'] || '');
  if (!m) throw new HttpError(401, 'not_signed_in', 'Sign in to continue.');
  const token = m[1];
  const admin = await getAdmin();
  const { data, error } = await admin.auth.getUser(token);
  const user = data && data.user;
  if (error || !user) throw new HttpError(401, 'invalid_session', 'Your session expired. Sign in again.');

  const uc = await getUserClient(token);
  const { data: rows, error: e2 } = await uc.rpc('my_access');
  if (e2) throw new HttpError(502, 'access_check_failed', 'Could not check your account. Try again.');
  const access = rows && rows[0];
  if (!access) throw new HttpError(403, 'no_access', 'This account does not have access to Velocity.');
  if (rider && access.role !== 'rider') {
    throw new HttpError(409, 'not_an_applicant', 'Only rider accounts can apply to drive.');
  }
  return { user, role: access.role, admin };
}

export async function getApplication(admin, userId) {
  const { data, error } = await admin.from('driver_applications')
    .select('status').eq('applicant_id', userId).maybeSingle();
  if (error) throw new HttpError(502, 'db_error', 'Could not load your application.');
  return data ? data.status : null;
}

// Ownership is the validated user id from the session, never an id sent by the browser.
export async function requirePendingApplication(admin, userId) {
  const status = await getApplication(admin, userId);
  if (!status) throw new HttpError(409, 'no_application', 'Submit your driver application first.');
  if (status !== 'pending') throw new HttpError(409, 'application_closed', 'This application is no longer pending.');
}

export async function rpc(admin, name, args) {
  const { data, error } = await admin.rpc(name, args);
  if (error) {
    if (/no_pending_application/.test(error.message || '')) {
      throw new HttpError(409, 'no_application', 'Submit your driver application first.');
    }
    console.error(`rpc ${name} failed`, error.message);
    throw new HttpError(502, 'db_error', 'Could not update verification. Try again.');
  }
  return data;
}
