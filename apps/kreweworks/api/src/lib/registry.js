'use strict';
// Remembers every HTTP route as it is registered, so the self-service relay can find the employee handlers
// by path without a second copy of the route table. install() must run before any functions/* module loads.
const registered = [];
let installed = false;

function install(app) {
  if (installed) return;
  installed = true;
  const original = app.http.bind(app);
  app.http = (name, opts) => {
    registered.push({ name, route: opts.route, methods: opts.methods || [], handler: opts.handler });
    return original(name, opts);
  };
}

// Match a path against the employee handlers. Literal segments beat parameters, as in the Functions host.
function matchEmployee(method, path) {
  const segs = String(path || '').split('/').filter(Boolean);
  let best = null;
  for (const r of registered) {
    if (!r.handler || !r.handler.employee || !r.methods.includes(method)) continue;
    const parts = String(r.route).split('/');
    if (parts.length !== segs.length) continue;
    const params = {};
    let score = 0, okMatch = true;
    for (let i = 0; i < parts.length; i++) {
      if (/^\{[^*}]+\}$/.test(parts[i])) params[parts[i].slice(1, -1)] = decodeURIComponent(segs[i]);
      else if (parts[i] === segs[i]) score++;
      else { okMatch = false; break; }
    }
    if (okMatch && (!best || score > best.score)) best = { route: r, params, score };
  }
  return best;
}

function reset() { registered.length = 0; installed = false; }

module.exports = { install, matchEmployee, reset, registered };
