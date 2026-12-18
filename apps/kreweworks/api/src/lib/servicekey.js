'use strict';
// Service routes are called by NOIT systems rather than a signed-in person. SWA lets /api/service/* through
// without a portal sign in, so every call must present PORTAL_SERVICE_KEY. With no key set the route answers
// 503 and nothing is read or written.
const crypto = require('crypto');
const config = require('./config');
const { HttpError } = require('./http');

function requireServiceKey(request) {
  if (!config.serviceKey) throw new HttpError(503, 'PORTAL_SERVICE_KEY is not set on this portal.');
  const given = Buffer.from(String(request.headers.get('x-kreweworks-service-key') || ''));
  const want = Buffer.from(config.serviceKey);
  // 403, not 401: the portal's SWA rules turn a 401 into a sign-in redirect, which a caller could mistake for success.
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) throw new HttpError(403, 'Service key required.');
}

module.exports = { requireServiceKey };
