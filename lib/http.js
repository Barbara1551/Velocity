import { HttpError } from './deps.js';

export function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

// Wraps a handler: method check, uniform JSON errors, and no internal details in responses.
export function route(methods, fn) {
  return async function handler(req, res) {
    try {
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', methods.join(', '));
        return send(res, 405, { error: 'method_not_allowed' });
      }
      await fn(req, res);
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...e.extra });
      console.error('verification api error', e);
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. Try again.' });
    }
  };
}
