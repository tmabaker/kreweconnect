'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.KREWEWORKS_PROFILE_PATH = require('path').join(__dirname, '../src/profiles/demo.json');
process.env.PORTAL_MAIL_ENABLED = 'false';
process.env.PORTAL_BOOTSTRAP_ADMINS = 'tammy@noitgroup.com';
process.env.PORTAL_SERVICE_KEY = 'test-service-key';
const { app } = require('@azure/functions');
const { collect } = require('./harness');
const { resetStore, MemoryStore } = require('../src/lib/store');
const routes = collect(app, () => require('../src/index'));
const people = require('../src/lib/people');
const workflow = require('../src/lib/workflow');

async function post(path, body, key) {
  const headers = { 'content-type': 'application/json' };
  if (key !== undefined) headers['x-kreweworks-service-key'] = key;
  const res = await routes.dispatch('POST', new URL(`http://x/api/${path}`), Buffer.from(JSON.stringify(body)), headers);
  return { status: res.status, body: JSON.parse(res.body) };
}

async function termination() {
  const actor = { upn: 'hr@bayoudemo.example', name: 'HR', role: 'hr' };
  const p = await people.create({ firstName: 'Frank', lastName: 'Parkin', storeId: 'north', status: 'active', workEmail: 'fparkin@bayoudemo.example' }, actor);
  return workflow.createTermination({ personId: p.id, separation: 'voluntary', noticeGiven: 'no', rehireEligible: 'yes', reasonNotes: 'Moving out of state.', lastDay: '2026-11-07', terminationType: 'resignation', deviceEndpointName: 'BD-NORTH-PC1' }, actor);
}

test.beforeEach(() => resetStore(new MemoryStore('')));

test('Tech Tools updates need the service key', async () => {
  const r = await termination();
  const body = { actor: { upn: 'tech@noitgroup.com' }, items: [{ text: 'Block sign-in', ok: true }] };
  assert.equal((await post(`service/requests/${r.id}/techtools`, body)).status, 403);
  assert.equal((await post(`service/requests/${r.id}/techtools`, body, 'wrong-key-of-same-len')).status, 403);
  assert.equal((await post('service/requests/T-missing/techtools', body, 'test-service-key')).status, 404);
  assert.equal((await workflow.events(r.id)).filter(e => e.action === 'techtools_update').length, 0);
});

test('Tech Tools work lands on the termination timeline, ticks checks and starts IT, never completes', async () => {
  const r = await termination();
  assert.equal(r.stage, 'submitted');
  const res = await post(`service/requests/${r.id}/techtools`, {
    actor: { upn: 'Tech@NOITgroup.com', name: 'Tech One' },
    items: [{ text: 'Block sign-in', ok: true }, { text: 'Wipe BD-NORTH-PC1: Intune shows pending', ok: true }, { text: 'Remove licenses', ok: false }],
    itChecks: ['signInBlocked', 'deviceRecovered', 'notACheck'],
  }, 'test-service-key');
  assert.equal(res.status, 200);
  assert.equal(res.body.stage, 'it_in_progress');
  assert.deepEqual(res.body.checksSet.sort(), ['deviceRecovered', 'signInBlocked']);
  const saved = await workflow.get(r.id);
  assert.equal(saved.termination.it.signInBlocked, true);
  assert.equal(saved.termination.it.licenseReclaimed, false);
  assert.equal(saved.termination.it.assignedTo, 'tech@noitgroup.com');
  const ev = (await workflow.events(r.id)).find(e => e.action === 'techtools_update');
  assert.equal(ev.byName, 'Tech One (Tech Tools)');
  assert.match(ev.note, /Done: Block sign-in/);
  assert.match(ev.note, /Failed: Remove licenses/);
  const person = await people.get(saved.personId);
  assert.equal(person.status, 'terminating');
  // A later update keeps the stage and does not untick earlier checks.
  const again = await post(`service/requests/${r.id}/techtools`, { actor: { upn: 'tech@noitgroup.com' }, items: [{ text: 'Phone vendor notice sent', ok: true }], itChecks: [] }, 'test-service-key');
  assert.equal(again.body.stage, 'it_in_progress');
  assert.equal((await workflow.get(r.id)).termination.it.signInBlocked, true);
});

test('the termination link to Tech Tools carries the tenant and endpoint', async () => {
  const r = await termination();
  const res = await routes.dispatch('GET', new URL(`http://x/api/requests/${r.id}`), null, {
    'x-ms-client-principal': Buffer.from(JSON.stringify({ userDetails: 'tammy@noitgroup.com', claims: [{ typ: 'preferred_username', val: 'tammy@noitgroup.com' }, { typ: 'tid', val: '00000000-0000-4000-8000-0000000a0017' }] })).toString('base64'),
  });
  const links = JSON.parse(res.body).links;
  assert.ok(links.removeUser, 'demo profile links Tech Tools')
  const q = new URL(links.removeUser).searchParams;
  assert.equal(q.get('ref'), r.id);
  assert.equal(q.get('endpoint'), 'BD-NORTH-PC1');
  assert.ok(q.get('tenant'));
});

async function get(path, key) {
  const headers = {};
  if (key !== undefined) headers['x-kreweworks-service-key'] = key;
  const res = await routes.dispatch('GET', new URL(`http://x/api/${path}`), null, headers);
  return { status: res.status, body: JSON.parse(res.body) };
}

test('the service read route needs the service key and returns nothing without it', async () => {
  const r = await termination();
  assert.equal((await get(`service/requests/${r.id}`)).status, 403);
  assert.equal((await get(`service/requests/${r.id}`, 'wrong-key-of-same-len')).status, 403);
  assert.equal((await get('service/requests/T-missing', 'test-service-key')).status, 404);
});

test('the service read route returns the IT view: no HR-only termination fields, a person allow-list and the timeline', async () => {
  const r = await termination();
  const res = await get(`service/requests/${r.id}`, 'test-service-key');
  assert.equal(res.status, 200);
  assert.equal(res.body.request.id, r.id);
  assert.equal(res.body.request.termination.deviceEndpointName, 'BD-NORTH-PC1');
  assert.equal(res.body.request.termination.reasonNotes, undefined);
  assert.equal(res.body.request.termination.rehireEligible, undefined);
  assert.equal(res.body.person.workEmail, 'fparkin@bayoudemo.example');
  assert.deepEqual(Object.keys(res.body.person).filter(k => !['id', 'firstName', 'lastName', 'preferredName', 'displayName', 'workEmail', 'upn', 'storeId', 'title', 'department', 'managerUpn', 'status', 'extension'].includes(k)), []);
  assert.ok(Array.isArray(res.body.events) && res.body.events.length >= 1);
  // Reading changes nothing.
  assert.deepEqual(await workflow.get(r.id), (await workflow.get(r.id)));
  assert.equal((await workflow.events(r.id)).length, res.body.events.length);
});

test('the scheduled directory sync needs the service key and answers counts only', async () => {
  const graph = require('../src/lib/graph');
  const orig = { configured: graph.configured, directory: graph.directory };
  graph.configured = () => true;
  graph.directory = async () => [{ id: 'e9', displayName: 'Boudreaux, Lou', givenName: 'Lou', surname: 'Boudreaux', upn: 'lou@bayoudemo.example', mail: 'lou@bayoudemo.example', licensed: true, mobilePhone: '+12255550150' }];
  try {
    assert.equal((await post('service/people/sync', {})).status, 403);
    assert.equal((await post('service/people/sync', {}, 'wrong-key-of-same-len')).status, 403);
    const res = await post('service/people/sync', {}, 'test-service-key');
    assert.equal(res.status, 200);
    assert.equal(res.body.created, 1); assert.equal(res.body.directoryUsers, 1); assert.equal(res.body.missing, 0);
    assert.doesNotMatch(JSON.stringify(res.body), /lou@|Boudreaux|555/);
    assert.equal((await people.list()).find(p => p.workEmail === 'lou@bayoudemo.example').mobile, '+12255550150');
  } finally { Object.assign(graph, orig); }
});
