'use strict';
const test = require('node:test');
const assert = require('node:assert');
// Tests always run against the fictional demo profile, even inside a client package.
process.env.KREWEWORKS_PROFILE_PATH = require('path').join(__dirname, '../src/profiles/demo.json');
process.env.PORTAL_MAIL_ENABLED = 'false';
process.env.PORTAL_BOOTSTRAP_ADMINS = 'tammy@noitgroup.com';
process.env.PORTAL_DEV_PRINCIPAL = '';
const { app } = require('@azure/functions');
const { collect } = require('./harness');
const { resetStore, MemoryStore } = require('../src/lib/store');
const routes = collect(app, () => require('../src/index'));

function principal(upn, tid, name) {
  return Buffer.from(JSON.stringify({ identityProvider: 'aad', userId: 'u', userDetails: upn, userRoles: ['authenticated'], claims: [{ typ: 'preferred_username', val: upn }, { typ: 'tid', val: tid || '00000000-0000-4000-8000-00000000d3e0' }, { typ: 'name', val: name || upn }] })).toString('base64');
}
async function call(method, path, body, upn, tid) {
  const headers = { 'content-type': 'application/json' };
  if (upn) headers['x-ms-client-principal'] = principal(upn, tid);
  const res = await routes.dispatch(method, new URL(`http://x/api/${path}`), body ? Buffer.from(JSON.stringify(body)) : null, headers);
  let json = null; try { json = JSON.parse(res.body); } catch (e) { json = res.body; }
  return { status: res.status, body: json };
}

test.beforeEach(() => resetStore(new MemoryStore('')));

test('roles: unknown users get nothing, bootstrap admin gets portal+admin, foreign tenant is refused', async () => {
  let r = await call('POST', 'roles', { userDetails: 'nobody@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'nobody@bayoudemo.example' }, { typ: 'tid', val: '00000000-0000-4000-8000-00000000d3e0' }] });
  assert.deepEqual(r.body.roles, []);
  r = await call('POST', 'roles', { userDetails: 'tammy@noitgroup.com', claims: [{ typ: 'preferred_username', val: 'tammy@noitgroup.com' }, { typ: 'tid', val: '00000000-0000-4000-8000-0000000a0017' }] });
  assert.deepEqual(r.body.roles, ['portal', 'admin']);
  r = await call('POST', 'roles', { userDetails: 'tammy@noitgroup.com', claims: [{ typ: 'preferred_username', val: 'tammy@noitgroup.com' }, { typ: 'tid', val: '00000000-0000-0000-0000-000000000000' }] });
  assert.deepEqual(r.body.roles, []);
});

test('access management and scoped request flow over HTTP', async () => {
  assert.equal((await call('GET', 'dashboard')).status, 401);
  assert.equal((await call('GET', 'dashboard', null, 'nobody@bayoudemo.example')).status, 403);
  // admin grants HR and a manager scoped to the North Shore office
  let r = await call('PUT', 'access', { upn: 'hrlead@bayoudemo.example', role: 'hr', displayName: 'Pat Hebert' }, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
  assert.equal(r.status, 200);
  r = await call('PUT', 'access', { upn: 'mgr1@bayoudemo.example', role: 'manager', stores: ['north'] }, 'hrlead@bayoudemo.example');
  assert.equal(r.status, 200);
  r = await call('PUT', 'access', { upn: 'x@bayoudemo.example', role: 'it' }, 'hrlead@bayoudemo.example');
  assert.equal(r.status, 403);
  // manager out of scope cannot create for another store
  r = await call('POST', 'requests', { type: 'hire', firstName: 'New', lastName: 'Hire', mobile: '2255550199', payRate: '$18.00 per hour', payStructure: 'Hourly', storeId: 'south', department: 'Sales', title: 'Sales Associate', managerUpn: 'mgr1@bayoudemo.example' }, 'mgr1@bayoudemo.example');
  assert.equal(r.status, 403);
  r = await call('POST', 'requests', { type: 'hire', firstName: 'New', lastName: 'Hire', mobile: '2255550199', payRate: '$18.00 per hour', payStructure: 'Hourly', storeId: 'north', department: 'Sales', title: 'Sales Associate', managerUpn: 'mgr1@bayoudemo.example' }, 'mgr1@bayoudemo.example');
  assert.equal(r.status, 201);
  const id = r.body.request.id;
  r = await call('GET', `requests/${id}`, null, 'mgr1@bayoudemo.example');
  assert.equal(r.status, 200); assert.ok(r.body.links.addUser.includes('usersetup.html?'));
  assert.deepEqual(r.body.actions.map(a => a.key).sort(), ['manager_section', 'packet_invite', 'packet_sent', 'withdraw']);
  r = await call('POST', `requests/${id}/actions/packet_sent`, {}, 'mgr1@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.request.stage, 'packet_sent'); assert.equal(r.body.notification.sent, false);
  r = await call('GET', 'dashboard', null, 'hrlead@bayoudemo.example');
  assert.equal(r.body.counts.queue, 1);
  r = await call('GET', 'people?q=hire', null, 'hrlead@bayoudemo.example');
  assert.equal(r.body.count, 1);
  r = await call('POST', `requests/${id}/comments`, { text: 'hello', hrOnly: true }, 'hrlead@bayoudemo.example');
  assert.equal(r.status, 201);
  r = await call('GET', `requests/${id}`, null, 'mgr1@bayoudemo.example');
  assert.equal(r.body.events.filter(e => e.action === 'comment').length, 0);
  r = await call('GET', `requests/${id}`, null, 'hrlead@bayoudemo.example');
  assert.equal(r.body.events.filter(e => e.action === 'comment').length, 1);
  r = await call('GET', 'export/requests.csv', null, 'hrlead@bayoudemo.example');
  assert.equal(r.status, 200); assert.ok(String(r.body).includes(id));
  r = await call('GET', 'export/people.csv', null, 'mgr1@bayoudemo.example');
  assert.equal(r.status, 403);
});

test('attachments round-trip through the store', async () => {
  await call('PUT', 'access', { upn: 'hrlead@bayoudemo.example', role: 'hr' }, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
  let r = await call('POST', 'requests', { type: 'hire', firstName: 'Att', lastName: 'Ach', mobile: '2255550198', payRate: '$18.00 per hour', payStructure: 'Hourly', storeId: 'north', department: 'Sales', title: 'Sales Associate', managerUpn: 'hrlead@bayoudemo.example' }, 'hrlead@bayoudemo.example');
  const id = r.body.request.id;
  r = await call('POST', `requests/${id}/attachments`, { name: 'packet.pdf', contentType: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4 test').toString('base64') }, 'hrlead@bayoudemo.example');
  assert.equal(r.status, 201);
  const res = await routes.dispatch('GET', new URL(`http://x/api/requests/${id}/attachments/0`), null, { 'x-ms-client-principal': principal('hrlead@bayoudemo.example') });
  assert.equal(res.status, 200); assert.equal(res.body.toString(), '%PDF-1.4 test');
});

test('initialAccess in the profile seeds an empty access table once, then the portal owns the list', async () => {
  const profile = require('../src/lib/profile');
  const saved = profile.load();
  const raw = JSON.parse(JSON.stringify(saved));
  raw.initialAccess = [
    { upn: 'HRLead@bayoudemo.example', displayName: 'Pat Hebert', role: 'hr' },
    { upn: 'helpdesk@bayoudemo.example', displayName: 'Help Desk', role: 'it' }
  ];
  try {
    profile.use(raw);
    let r = await call('POST', 'roles', { userDetails: 'hrlead@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'hrlead@bayoudemo.example' }, { typ: 'tid', val: '00000000-0000-4000-8000-00000000d3e0' }] });
    assert.deepEqual(r.body.roles, ['portal', 'hr']);
    r = await call('GET', 'access', null, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
    assert.deepEqual(r.body.value.map(e => [e.upn, e.role]), [['helpdesk@bayoudemo.example', 'it'], ['hrlead@bayoudemo.example', 'hr']]);
    // a removal in the portal sticks: the table is no longer empty, so nothing is re-seeded
    assert.equal((await call('DELETE', 'access/helpdesk%40bayoudemo.example', null, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017')).status, 200);
    r = await call('GET', 'access', null, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
    assert.deepEqual(r.body.value.map(e => e.upn), ['hrlead@bayoudemo.example']);
  } finally {
    profile.use(JSON.parse(JSON.stringify(saved)));
  }
});

test('directory can be switched off and mail can send from another tenant', () => {
  const saved = { ...process.env };
  const mods = ['../src/lib/config', '../src/lib/graph'].map(m => require.resolve(m));
  const cached = mods.map(m => require.cache[m]);
  try {
    process.env.PORTAL_GRAPH_CLIENT_ID = 'client'; process.env.PORTAL_GRAPH_CLIENT_SECRET = 'secret';
    process.env.PORTAL_GRAPH_TENANT_ID = '00000000-0000-4000-8000-00000000c11e';
    process.env.PORTAL_DIRECTORY_ENABLED = 'false'; process.env.PORTAL_MAIL_TENANT_ID = '00000000-0000-4000-8000-0000000a0017';
    for (const m of ['../src/lib/config', '../src/lib/graph']) delete require.cache[require.resolve(m)];
    const graph = require('../src/lib/graph');
    assert.equal(graph.configured(), false);
    assert.equal(graph.credentialed(), true);
    assert.equal(graph.mailTenant(), '00000000-0000-4000-8000-0000000a0017');
    delete process.env.PORTAL_DIRECTORY_ENABLED; delete process.env.PORTAL_MAIL_TENANT_ID;
    for (const m of ['../src/lib/config', '../src/lib/graph']) delete require.cache[require.resolve(m)];
    const g2 = require('../src/lib/graph');
    assert.equal(g2.configured(), true);
    assert.equal(g2.mailTenant(), '00000000-0000-4000-8000-00000000c11e');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    // put back the instances the rest of the app already holds
    mods.forEach((m, i) => { require.cache[m] = cached[i]; });
  }
});

test('directory sync adds licensed staff, refreshes them, flags leavers and never terminates', async () => {
  const graph = require('../src/lib/graph');
  const sync = require('../src/lib/sync');
  const orig = { configured: graph.configured, directory: graph.directory };
  let dir = [
    { id: 'e1', displayName: 'Guidry, Ann', givenName: 'Ann', surname: 'Guidry', upn: 'ann@bayoudemo.example', mail: 'ann@bayoudemo.example', jobTitle: 'Sales Associate', department: 'Sales', companyName: 'North Shore', licensed: true, managerUpn: 'gm@bayoudemo.example', managerName: 'GM' },
    { id: 'e2', displayName: 'Shared Inbox', givenName: '', surname: '', upn: 'inbox@bayoudemo.example', mail: 'inbox@bayoudemo.example', licensed: false }
  ];
  graph.configured = () => true; graph.directory = async () => dir;
  try {
    let r = await sync.sync(true);
    assert.equal(r.created, 1); assert.equal(r.directoryUsers, 1);
    const ann = (await require('../src/lib/people').list()).find(p => p.workEmail === 'ann@bayoudemo.example');
    assert.equal(ann.status, 'active'); assert.equal(ann.managerUpn, 'gm@bayoudemo.example'); assert.equal(ann.lastName, 'Guidry');
    r = await sync.sync(true); assert.equal(r.created, 0); assert.equal(r.updated, 0);
    dir[0].jobTitle = 'Sales Manager';
    r = await sync.sync(true); assert.equal(r.updated, 1);
    // A mobile added in Microsoft 365 after the person was on file reaches the portal; junk does not.
    dir[0].mobilePhone = '0';
    r = await sync.sync(true); assert.equal(r.updated, 0);
    dir[0].mobilePhone = '(225) 555-0142';
    r = await sync.sync(true); assert.equal(r.updated, 1);
    assert.equal((await require('../src/lib/people').get(ann.id)).mobile, '+12255550142');
    dir = [];
    r = await sync.sync(true);
    assert.deepEqual(r.missing.map(m => m.workEmail), ['ann@bayoudemo.example']);
    assert.equal((await require('../src/lib/people').get(ann.id)).status, 'active');
    // HR route
    await call('PUT', 'access', { upn: 'hrlead@bayoudemo.example', role: 'hr', displayName: 'Pat' }, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
    const res = await call('GET', 'people/sync', null, 'hrlead@bayoudemo.example');
    assert.equal(res.status, 200); assert.equal(res.body.connected, true); assert.equal(res.body.last.missing.length, 1);
  } finally { Object.assign(graph, orig); }
});

test('the Tech Tools Modify link carries the tenant and only the values the change states', async () => {
  const workflow = require('../src/lib/workflow');
  const people = require('../src/lib/people');
  const actor = { upn: 'tammy@noitgroup.com', name: 'Tammy' };
  const p = await people.create({ firstName: 'Link', lastName: 'Check', storeId: 'north', department: 'Sales', title: 'Sales Associate', workEmail: 'lcheck@bayoudemo.example', status: 'active' }, actor);
  const r = await workflow.createChange({ personId: p.id, changeTypes: ['contact', 'title'], effectiveDate: '2026-12-01', to: { mobile: '225-555-0188', title: 'Sales Manager', department: 'Service' } }, actor);
  const res = await call('GET', `requests/${r.id}`, null, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
  assert.equal(res.status, 200);
  const link = new URL(res.body.links.modifyUser);
  assert.equal(link.searchParams.get('upn'), 'lcheck@bayoudemo.example');
  assert.equal(link.searchParams.get('ref'), r.id);
  assert.equal(link.searchParams.get('mobile'), '+12255550188');
  assert.equal(link.searchParams.get('title'), 'Sales Manager');
  assert.equal(link.searchParams.get('dept'), null, 'department was not a stated change');
  assert.ok(link.searchParams.get('tenant'));
});

test('help: profile videos are validated, filtered by role and served from /help/', async () => {
  const help = require('../src/lib/help');
  const h = help.normalize({ intro: 'Training', videos: [
    { title: 'Hiring', file: 'new-hire.mp4', poster: 'new-hire.jpg', duration: '5 min', roles: ['manager', 'hr'] },
    { title: 'For everyone', file: 'welcome.mp4' },
    { title: 'Bad path', file: '../secret.mp4' },
    { title: 'Bad poster', file: 'ok.mp4', poster: '/etc/passwd' }
  ] });
  assert.deepEqual(h.videos.map(v => v.id), ['new-hire', 'welcome']);
  assert.deepEqual(help.forCaller(h, 'manager').videos.map(v => v.src), ['/help/new-hire.mp4', '/help/welcome.mp4']);
  assert.equal(help.forCaller(h, 'manager').videos[0].poster, '/help/new-hire.jpg');
  assert.deepEqual(help.forCaller(h, 'it').videos.map(v => v.id), ['welcome']);
  assert.equal(help.forCaller(h, 'admin').videos.length, 2);
  assert.deepEqual(help.normalize(undefined), { intro: '', videos: [] });
  const r = await call('GET', 'config', null, 'tammy@noitgroup.com', '00000000-0000-4000-8000-0000000a0017');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.help, { intro: '', videos: [] });
});
