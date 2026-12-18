'use strict';
// Small helpers shared by every HTTP function.
class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
const json = (status, body, headers) => ({ status, jsonBody: body, headers: Object.assign({ 'Cache-Control': 'no-store' }, headers || {}) });
const ok = (body) => json(200, body);
const created = (body) => json(201, body);

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch (e) { throw new HttpError(400, 'Body must be valid JSON.'); }
}

// A caller resolved by the KreweConnect self-service relay (functions/self-service.js). A Symbol key
// cannot arrive over HTTP, so only server code can set it.
const SELF_CALLER = Symbol('kreweworks.selfCaller');

// Wrap a handler: auth resolution, error mapping, consistent logging.
function route(handler, options) {
  const opts = options || {};
  const wrapped = async (request, context) => {
    try {
      const { resolveCaller } = require('./access');
      let caller = null;
      if (request && request[SELF_CALLER]) {
        caller = request[SELF_CALLER];
        if (!opts.employee) throw new HttpError(403, 'This part of the portal is for HR, IT and managers.');
      } else if (!opts.anonymous) {
        caller = await resolveCaller(request);
        if (!caller) throw new HttpError(401, 'Sign in required.');
        if (!caller.role) throw new HttpError(403, 'Your account is signed in but has not been granted access to this portal. Ask HR or IT to add you.');
        // Self-service employees reach only routes built for them.
        if (caller.role === 'employee' && !opts.employee) throw new HttpError(403, 'This part of the portal is for HR, IT and managers.');
        if (opts.roles && !caller.can(opts.roles)) throw new HttpError(403, 'Your role does not allow this action.');
      }
      return await handler(request, context, caller);
    } catch (err) {
      if (err instanceof HttpError) {
        return json(err.status, { error: err.message, details: err.details });
      }
      context.error('Unhandled error', err);
      return json(500, { error: 'Unexpected server error.', message: err && err.message });
    }
  };
  // The self-service relay reaches only handlers built for employees.
  wrapped.employee = !!opts.employee;
  return wrapped;
}
module.exports = { HttpError, json, ok, created, readJson, route, SELF_CALLER };
