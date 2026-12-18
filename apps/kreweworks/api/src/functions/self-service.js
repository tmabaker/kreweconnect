'use strict';
// Employee self-service through KreweConnect. Employees do not sign in to KreweWorks: it is for admins, HR and
// hiring managers. KreweConnect signs the employee in with their own Microsoft account, checks the token, and
// calls this route with the shared service key and the identity it verified:
//
//   /api/service/self/{path}   X-KreweWorks-Service-Key, X-KreweWorks-Self-Upn, X-KreweWorks-Self-Tid
//
// This route trusts that identity only as far as it goes: the tenant must be this portal's client tenant, and
// the UPN must match the work email of a current employee here. It then runs the matching employee route (the
// same handlers, the same rules) as that person with the role "employee", which sees only their own records.
// Anything not built for employees is refused, so HR, manager and IT routes stay out of reach.
const { app } = require('@azure/functions');
const { route, HttpError, SELF_CALLER } = require('../lib/http');
const { requireServiceKey } = require('../lib/servicekey');
const { makeCaller, SELF_STATUSES } = require('../lib/access');
const registry = require('../lib/registry');
const config = require('../lib/config');
const data = require('../lib/profile');
const { getStore } = require('../lib/store');

const UPN = /^[^\s@]{1,200}@[^\s@]{1,200}$/;
// Only the modules employees use. The relay never exposes the hire, change and terminate workflow.
const ALLOWED = /^(my|calendar|config|performance\/(goals|reviews)(\/.*)?|evaluations\/(mine|item\/[A-Za-z0-9_-]+(\/answers)?)|training\/(courses|sessions|assignments)(\/.*)?)$/;

async function findPerson(upn) {
  const rows = await getStore().list('people', 'people');
  return rows.find(x => SELF_STATUSES.includes(x.status) && [x.workEmail, x.upn].some(v => v && String(v).toLowerCase() === upn)) || null;
}

async function relay(request, context) {
  try {
    requireServiceKey(request);
    if (!data.features.performance && !data.features.training) throw new HttpError(404, 'Training and performance are not turned on for this portal.');
    const upn = String(request.headers.get('x-kreweworks-self-upn') || '').trim().toLowerCase();
    const tid = String(request.headers.get('x-kreweworks-self-tid') || '').trim().toLowerCase();
    if (!UPN.test(upn)) throw new HttpError(400, 'The employee identity is missing.');
    if (!config.tenantId) throw new HttpError(503, 'This portal has no client tenant configured.');
    // The client's own staff only: never the MSP's tenant or a guest's home tenant.
    if (tid !== config.tenantId) throw new HttpError(403, 'This account does not belong to this company.');
    const path = String(request.params.path || '').replace(/^\/+|\/+$/g, '');
    if (!ALLOWED.test(path)) throw new HttpError(404, 'Not found.');
    const m = registry.matchEmployee(request.method, path);
    if (!m) throw new HttpError(404, 'Not found.');
    const person = await findPerson(upn);
    if (!person) throw new HttpError(404, 'We could not find a current employee record for your account. Ask HR to check the work email on your record.');
    const name = person.displayName || [person.preferredName || person.firstName, person.lastName].filter(Boolean).join(' ');
    const caller = makeCaller({ upn, name, tid }, null, false, person);
    const inner = {
      method: request.method, url: request.url, params: m.params, query: request.query, headers: request.headers,
      text: () => request.text(), json: () => request.json(), arrayBuffer: () => request.arrayBuffer(),
      [SELF_CALLER]: caller
    };
    return await m.route.handler(inner, context);
  } catch (err) {
    if (err instanceof HttpError) return { status: err.status, jsonBody: { error: err.message } };
    context.error('self-service relay failed', err);
    return { status: 500, jsonBody: { error: 'Unexpected server error.' } };
  }
}

app.http('service-self', { methods: ['GET', 'POST', 'PATCH'], authLevel: 'anonymous', route: 'service/self/{*path}', handler: route(relay, { anonymous: true }) });
