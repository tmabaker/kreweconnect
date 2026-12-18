'use strict';
// Optional modules: performance, training, careers, and self-service sign-in for employees.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
process.env.KREWEWORKS_PROFILE_PATH = path.join(__dirname, '../src/profiles/demo.json');
process.env.PORTAL_MAIL_ENABLED = 'false';
process.env.PORTAL_BOOTSTRAP_ADMINS = 'tammy@noitgroup.com';
process.env.PORTAL_DEV_PRINCIPAL = '';
process.env.PORTAL_SERVICE_KEY = 'test-service-key-0123456789';
const { app } = require('@azure/functions');
const { collect } = require('./harness');
const { resetStore, MemoryStore } = require('../src/lib/store');
const profile = require('../src/lib/profile');
const people = require('../src/lib/people');
const routes = collect(app, () => require('../src/index'));

const CLIENT = '00000000-0000-4000-8000-00000000d3e0';
const MSP = '00000000-0000-4000-8000-0000000a0017';
const SYS = { upn: 'test', name: 'Test' };

function principal(upn, tid) {
  return Buffer.from(JSON.stringify({ identityProvider: 'aad', userId: 'u', userDetails: upn, userRoles: ['authenticated'], claims: [{ typ: 'preferred_username', val: upn }, { typ: 'tid', val: tid || CLIENT }, { typ: 'name', val: upn }] })).toString('base64');
}
async function raw(method, p, body, upn, tid, headers) {
  const h = Object.assign({ 'content-type': 'application/json' }, headers || {});
  if (upn) h['x-ms-client-principal'] = principal(upn, tid);
  return routes.dispatch(method, new URL(`http://x/api/${p}`), body ? Buffer.from(JSON.stringify(body)) : null, h);
}
async function call(method, p, body, upn, tid, headers) {
  const res = await raw(method, p, body, upn, tid, headers);
  let json = null; try { json = JSON.parse(res.body); } catch (e) { json = res.body; }
  return { status: res.status, body: json, headers: res.headers };
}
const ADMIN = ['tammy@noitgroup.com', MSP];

// A small firm: HR, two managers, three employees. Dana reports to Mia; Eli reports to Max.
async function seed() {
  resetStore(new MemoryStore(''));
  await call('PUT', 'access', { upn: 'hr@bayoudemo.example', role: 'hr', displayName: 'Pat HR' }, ...ADMIN);
  await call('PUT', 'access', { upn: 'mia@bayoudemo.example', role: 'manager', displayName: 'Mia Manager' }, ...ADMIN);
  await call('PUT', 'access', { upn: 'max@bayoudemo.example', role: 'manager', displayName: 'Max Manager', stores: ['south'] }, ...ADMIN);
  const mk = (first, last, email, mgr, extra) => people.create(Object.assign({ firstName: first, lastName: last, workEmail: email, managerUpn: mgr, managerName: mgr, storeId: 'north', department: 'Sales', title: 'Sales Associate', status: 'active' }, extra || {}), SYS);
  const dana = await mk('Dana', 'Doucet', 'dana@bayoudemo.example', 'mia@bayoudemo.example', { hireDate: new Date(Date.now() - 80 * 86400000).toISOString().slice(0, 10) });
  const eli = await mk('Eli', 'Esteve', 'eli@bayoudemo.example', 'max@bayoudemo.example', { storeId: 'south', department: 'Finance', title: 'Accountant' });
  const gone = await mk('Gus', 'Gone', 'gus@bayoudemo.example', 'mia@bayoudemo.example', { status: 'terminated' });
  const mia = await mk('Mia', 'Manager', 'mia@bayoudemo.example', 'hr@bayoudemo.example', { department: 'Administration', title: 'Office Manager' });
  return { dana, eli, gone, mia };
}

test('self-service: current employees in the client tenant sign in as employee and reach only their own routes', async () => {
  const { dana } = await seed();
  let r = await call('POST', 'roles', { userDetails: 'dana@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'dana@bayoudemo.example' }, { typ: 'tid', val: CLIENT }] });
  assert.deepEqual(r.body.roles, ['portal', 'employee']);
  // the same address from another allowed tenant is not the employee
  r = await call('POST', 'roles', { userDetails: 'dana@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'dana@bayoudemo.example' }, { typ: 'tid', val: MSP }] });
  assert.deepEqual(r.body.roles, []);
  // a former employee gets nothing
  r = await call('POST', 'roles', { userDetails: 'gus@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'gus@bayoudemo.example' }, { typ: 'tid', val: CLIENT }] });
  assert.deepEqual(r.body.roles, []);
  r = await call('GET', 'me', null, 'dana@bayoudemo.example');
  assert.equal(r.body.role, 'employee'); assert.equal(r.body.personId, dana.id);
  for (const p of ['dashboard', 'requests', 'people', `people/${dana.id}`, 'access', 'export/people.csv', 'performance/metrics', 'applicants', 'performance/suggestions']) {
    assert.equal((await call('GET', p, null, 'dana@bayoudemo.example')).status, 403, p);
  }
  assert.equal((await call('POST', 'requests', { type: 'hire', firstName: 'X', lastName: 'Y' }, 'dana@bayoudemo.example')).status, 403);
  r = await call('GET', 'config', null, 'dana@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.applications, undefined); assert.equal(r.body.features.training, true);
  r = await call('GET', 'my', null, 'dana@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.person.id, dana.id);
  // with self-service off, the same person is turned away
  const demo = require(process.env.KREWEWORKS_PROFILE_PATH);
  profile.use(Object.assign({}, demo, { features: Object.assign({}, demo.features, { selfService: false }) }));
  try {
    r = await call('POST', 'roles', { userDetails: 'dana@bayoudemo.example', claims: [{ typ: 'preferred_username', val: 'dana@bayoudemo.example' }, { typ: 'tid', val: CLIENT }] });
    assert.deepEqual(r.body.roles, []);
  } finally { profile.use(null); }
});

test('KreweConnect self-service relay: an employee reaches only their own records, through employee routes only', async () => {
  const { dana, eli } = await seed();
  const KEY = { 'x-kreweworks-service-key': 'test-service-key-0123456789' };
  const as = (upn, tid) => Object.assign({}, KEY, { 'x-kreweworks-self-upn': upn, 'x-kreweworks-self-tid': tid || CLIENT });
  const self = (method, p, body, headers) => call(method, `service/self/${p}`, body, null, null, headers);

  // HR sets up a review for Dana and a course for everyone.
  let r = await call('POST', 'performance/reviews', { personId: dana.id, type: 'annual', dueDate: '2026-12-31', periodStart: '2026-01-01', periodEnd: '2026-12-31' }, 'hr@bayoudemo.example');
  const reviewId = r.body.review.id;
  r = await call('POST', 'performance/reviews', { personId: eli.id, type: 'annual', dueDate: '2026-12-31', reviewerUpn: 'max@bayoudemo.example' }, 'hr@bayoudemo.example');
  const eliReview = r.body.review.id;
  r = await call('POST', 'training/courses', { title: 'Ethics', credits: 2, requiredFor: { all: true } }, 'hr@bayoudemo.example');
  r = await call('POST', 'training/assign', { courseId: r.body.course.id, required: true, dueDate: '2027-01-20' }, 'hr@bayoudemo.example');

  // The key is required, and the identity must be a current employee in this client's tenant.
  assert.equal((await self('GET', 'my', null, { 'x-kreweworks-self-upn': 'dana@bayoudemo.example', 'x-kreweworks-self-tid': CLIENT })).status, 403);
  assert.equal((await self('GET', 'my', null, Object.assign(as('dana@bayoudemo.example'), { 'x-kreweworks-service-key': 'wrong-key-wrong-key-wrong-k' }))).status, 403);
  assert.equal((await self('GET', 'my', null, as('dana@bayoudemo.example', MSP))).status, 403, 'another tenant');
  assert.equal((await self('GET', 'my', null, as('gus@bayoudemo.example'))).status, 404, 'a former employee');
  assert.equal((await self('GET', 'my', null, as('nobody@bayoudemo.example'))).status, 404);

  r = await self('GET', 'my', null, as('DANA@bayoudemo.example'));
  assert.equal(r.status, 200); assert.equal(r.body.person.id, dana.id);
  assert.equal(r.body.reviews.length, 1); assert.equal(r.body.assignments.length, 1);
  // Her review before it is shared: no ratings, and only the self-review action.
  r = await self('GET', `performance/reviews/${reviewId}`, null, as('dana@bayoudemo.example'));
  assert.equal(r.status, 200); assert.equal(r.body.review.hrNotes, undefined); assert.deepEqual(r.body.actions, ['self_assess']);
  r = await self('POST', `performance/reviews/${reviewId}/actions/self_assess`, { text: 'A good year.' }, as('dana@bayoudemo.example'));
  assert.equal(r.status, 200);
  // Someone else's review, and manager actions, are out of reach.
  assert.equal((await self('GET', `performance/reviews/${eliReview}`, null, as('dana@bayoudemo.example'))).status, 404);
  assert.equal((await self('POST', `performance/reviews/${reviewId}/actions/share`, {}, as('dana@bayoudemo.example'))).status, 403);
  // The relay refuses everything that is not an employee route, whatever the path.
  for (const p of ['requests', 'people', `people/${dana.id}`, 'access', 'dashboard', 'applicants', 'screening', 'performance/metrics', 'performance/suggestions', 'export/people.csv', 'service/self/my', 'training/assign']) {
    assert.equal((await self('GET', p, null, as('dana@bayoudemo.example'))).status, 404, p);
  }
  assert.equal((await self('POST', 'performance/reviews', { personId: dana.id, type: 'annual', dueDate: '2027-01-01' }, as('dana@bayoudemo.example'))).status, 404);
  assert.equal((await self('POST', 'training/assign', {}, as('dana@bayoudemo.example'))).status, 404);

  // She completes her training with proof; it waits for verification.
  r = await self('GET', 'training/assignments?scope=mine', null, as('dana@bayoudemo.example'));
  const aid = r.body.value[0].id;
  r = await self('POST', `training/assignments/${aid}/complete`, { completedOn: '2026-12-10', evidence: { name: 'certificate.pdf', contentType: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4 cert').toString('base64') } }, as('dana@bayoudemo.example'));
  assert.equal(r.status, 200); assert.equal(r.body.assignment.status, 'pending_verification');
  const eliAssignment = (await call('GET', 'training/assignments?personId=' + eli.id, null, 'hr@bayoudemo.example')).body.value[0].id;
  assert.equal((await self('POST', `training/assignments/${eliAssignment}/complete`, {}, as('dana@bayoudemo.example'))).status, 404, 'not someone else\'s');
  assert.equal((await self('POST', `training/assignments/${aid}/actions/verify`, {}, as('dana@bayoudemo.example'))).status, 404);

  // The calendar file comes through as a file.
  r = await self('GET', 'calendar?from=2026-12-01&to=2027-02-28', null, as('dana@bayoudemo.example'));
  assert.equal(r.status, 200);
  // With training and performance both off, there is nothing to relay.
  const demo = require(process.env.KREWEWORKS_PROFILE_PATH);
  profile.use(Object.assign({}, demo, { features: { confidentialHires: true } }));
  try { assert.equal((await self('GET', 'my', null, as('dana@bayoudemo.example'))).status, 404); } finally { profile.use(null); }
});

test('modules are off unless the profile turns them on', async () => {
  await seed();
  const demo = require(process.env.KREWEWORKS_PROFILE_PATH);
  profile.use(Object.assign({}, demo, { features: { confidentialHires: true } }));
  try {
    for (const p of ['performance/reviews', 'training/courses', 'applicants', 'calendar']) assert.equal((await call('GET', p, null, 'hr@bayoudemo.example')).status, 404, p);
    assert.equal((await call('GET', 'careers/info')).status, 404);
  } finally { profile.use(null); }
});

test('performance: metrics, goals, a review from scheduling to acknowledgment, and who sees what', async () => {
  const { dana, eli } = await seed();
  let r = await call('POST', 'performance/metrics', { name: 'Customer satisfaction', unit: '%', target: '95', direction: 'higher', category: 'Customer service', appliesTo: { departments: ['Sales'] } }, 'mia@bayoudemo.example');
  assert.equal(r.status, 403, 'managers do not edit the library');
  r = await call('POST', 'performance/metrics', { name: 'Customer satisfaction', unit: '%', target: '95', direction: 'higher', category: 'Customer service', appliesTo: { departments: ['Sales'] } }, 'hr@bayoudemo.example');
  assert.equal(r.status, 201);
  const metricId = r.body.metric.id;
  r = await call('POST', `performance/metrics/${metricId}/assign`, { useAudience: true, periodStart: '2026-01-01', periodEnd: '2026-12-31' }, 'hr@bayoudemo.example');
  assert.equal(r.body.created, 1, 'Sales only: Dana (Gus is gone, Eli is Finance, Mia is Administration)');
  r = await call('POST', `performance/metrics/${metricId}/assign`, { useAudience: true, periodStart: '2026-01-01' }, 'hr@bayoudemo.example');
  assert.equal(r.body.created, 0); assert.equal(r.body.skipped.length, 1);

  // Mia sets a custom goal for her report; Max cannot
  r = await call('POST', 'performance/goals', { personId: dana.id, name: 'Close 20 new accounts', unit: 'count', target: '20', direction: 'higher' }, 'max@bayoudemo.example');
  assert.equal(r.status, 403);
  r = await call('POST', 'performance/goals', { personId: dana.id, name: 'Close 20 new accounts', unit: 'count', target: '20', direction: 'higher' }, 'mia@bayoudemo.example');
  assert.equal(r.status, 201);
  const goalId = r.body.goal.id;
  // the employee checks in on their own goal, but cannot change its status
  r = await call('PATCH', `performance/goals/${goalId}`, { checkin: { value: '12', note: 'Q3' } }, 'dana@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.goal.checkins.length, 1);
  r = await call('PATCH', `performance/goals/${goalId}`, { status: 'met' }, 'dana@bayoudemo.example');
  assert.equal(r.status, 403);
  r = await call('GET', 'performance/goals', null, 'max@bayoudemo.example');
  assert.equal(r.body.value.length, 0, 'Max sees none of Dana\'s goals');
  r = await call('GET', 'performance/goals', null, 'dana@bayoudemo.example');
  assert.equal(r.body.value.length, 2);

  // the 90-day review is suggested from Dana's hire date
  r = await call('GET', 'performance/suggestions', null, 'mia@bayoudemo.example');
  assert.ok(r.body.value.some(s => s.person.id === dana.id && s.type === 'ninety_day'));

  // schedule an annual review (self-review on) with Mia as reviewer
  r = await call('POST', 'performance/reviews', { personId: dana.id, type: 'annual', dueDate: '2026-12-31', meetingAt: '2026-12-30T15:00:00Z', meetingLocation: 'Conference room', periodStart: '2026-01-01', periodEnd: '2026-12-31' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 201);
  const id = r.body.review.id;
  assert.equal(r.body.review.reviewerUpn, 'mia@bayoudemo.example');
  r = await call('GET', `performance/reviews/${id}`, null, 'max@bayoudemo.example');
  assert.equal(r.status, 404);
  r = await call('GET', `performance/reviews/${id}`, null, 'mia@bayoudemo.example');
  assert.equal(r.body.review.ratings.length, 2, 'prefilled from the goals in the period');
  assert.deepEqual(r.body.actions.sort(), ['reschedule', 'save_draft', 'share']);
  // a review meeting downloads as a calendar file
  const icsRes = await raw('GET', `performance/reviews/${id}/ics`, null, 'dana@bayoudemo.example');
  assert.equal(icsRes.status, 200); assert.match(icsRes.body, /BEGIN:VEVENT/);

  r = await call('POST', `performance/reviews/${id}/actions/self_assess`, { text: 'A strong year.' }, 'dana@bayoudemo.example');
  assert.equal(r.status, 200);
  r = await call('POST', `performance/reviews/${id}/actions/save_draft`, { ratings: [{ key: 'a', label: 'Customer satisfaction', rating: 4 }], overall: 4, strengths: 'Clients trust her.' }, 'mia@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.review.status, 'in_progress');
  // the employee cannot read a draft
  r = await call('GET', `performance/reviews/${id}`, null, 'dana@bayoudemo.example');
  assert.equal(r.body.review.overall, null); assert.equal(r.body.review.strengths, ''); assert.equal(r.body.review.selfAssessment.text, 'A strong year.');
  r = await call('POST', `performance/reviews/${id}/actions/save_draft`, { overall: 9 }, 'mia@bayoudemo.example');
  assert.equal(r.status, 400, 'ratings stay on the scale');
  r = await call('POST', `performance/reviews/${id}/actions/hr_note`, { note: 'Compensation discussion pending.' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 200);
  r = await call('POST', `performance/reviews/${id}/actions/share`, {}, 'mia@bayoudemo.example');
  assert.equal(r.body.review.status, 'shared'); assert.equal(r.body.review.hrNotes, undefined);
  r = await call('GET', `performance/reviews/${id}`, null, 'dana@bayoudemo.example');
  assert.equal(r.body.review.overall, 4); assert.equal(r.body.review.hrNotes, undefined); assert.deepEqual(r.body.actions, ['acknowledge']);
  r = await call('POST', `performance/reviews/${id}/actions/acknowledge`, { comment: 'Thank you.' }, 'dana@bayoudemo.example');
  assert.equal(r.body.review.status, 'acknowledged');
  r = await call('POST', `performance/reviews/${id}/actions/close`, {}, 'mia@bayoudemo.example');
  assert.equal(r.status, 403);
  r = await call('POST', `performance/reviews/${id}/actions/close`, {}, 'hr@bayoudemo.example');
  assert.equal(r.body.review.status, 'closed'); assert.equal(r.body.review.hrNotes.length, 1);

  // bulk scheduling: everyone, each with their own manager; skips duplicates
  r = await call('POST', 'performance/reviews/bulk', { type: 'mid_year', dueDate: '2027-06-30', everyone: true }, 'hr@bayoudemo.example');
  assert.equal(r.body.created, 3);
  r = await call('POST', 'performance/reviews/bulk', { type: 'mid_year', dueDate: '2027-06-30', everyone: true }, 'hr@bayoudemo.example');
  assert.equal(r.body.created, 0); assert.equal(r.body.skipped.length, 3);
  r = await call('GET', 'performance/reviews', null, 'max@bayoudemo.example');
  assert.deepEqual(r.body.value.map(x => x.personId), [eli.id]);
  r = await call('GET', 'export/reviews.csv', null, 'hr@bayoudemo.example');
  assert.equal(r.status, 200); assert.match(String(r.body), /Annual review/);
});

test('training: catalog, calendar, assignment, self-reported completion with proof, verification and renewal', async () => {
  const { dana, eli } = await seed();
  let r = await call('POST', 'training/courses', { title: 'Harassment prevention', credits: 1.5, recurrenceMonths: 12, durationMinutes: 90, requiredFor: { all: true }, url: 'http://not-https.example' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 400);
  r = await call('POST', 'training/courses', { title: 'Harassment prevention', credits: 1.5, recurrenceMonths: 12, durationMinutes: 90, requiredFor: { all: true }, category: 'Compliance' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 201);
  const courseId = r.body.course.id;
  r = await call('POST', 'training/sessions', { courseId, start: '2027-01-15T15:00:00Z', location: 'Main office', instructor: 'Pat' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 201); assert.equal(r.body.session.end, '2027-01-15T16:30:00.000Z', 'ends after the course duration');
  const sessionId = r.body.session.id;
  const ics = await raw('GET', `training/sessions/${sessionId}/ics`, null, 'dana@bayoudemo.example');
  assert.equal(ics.status, 200); assert.match(ics.body, /DTSTART:20270115T150000Z/);

  // Max manages only his location; assigning "everyone required" reaches just Eli
  r = await call('POST', 'training/assign', { courseId, required: true, dueDate: '2027-01-20' }, 'max@bayoudemo.example');
  assert.equal(r.body.created, 1);
  r = await call('POST', 'training/assign', { courseId, sessionId, required: true }, 'hr@bayoudemo.example');
  assert.equal(r.body.created, 2, 'Dana and Mia; Eli is already assigned; Gus is gone'); assert.equal(r.body.skipped.length, 1);

  r = await call('GET', 'training/assignments?scope=mine', null, 'dana@bayoudemo.example');
  assert.equal(r.body.count, 1);
  const aid = r.body.value[0].id;
  assert.equal(r.body.value[0].dueDate, '2027-01-15', 'due on the session date');
  r = await call('GET', `training/assignments/${aid}`, null, 'eli@bayoudemo.example');
  assert.equal(r.status, 404, 'one employee cannot see another\'s assignment');

  // proof must be a real document type
  r = await call('POST', `training/assignments/${aid}/complete`, { evidence: { name: 'cert.exe', contentType: 'application/x-msdownload', dataBase64: Buffer.from('MZ').toString('base64') } }, 'dana@bayoudemo.example');
  assert.equal(r.status, 415);
  r = await call('POST', `training/assignments/${aid}/complete`, { completedOn: '2026-12-01', evidence: { name: 'certificate.pdf', contentType: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4 cert').toString('base64') } }, 'dana@bayoudemo.example');
  assert.equal(r.status, 200); assert.equal(r.body.assignment.status, 'pending_verification'); assert.equal(r.body.next, null);
  assert.equal((await call('POST', `training/assignments/${aid}/actions/verify`, {}, 'dana@bayoudemo.example')).status, 403);
  const ev = await raw('GET', `training/assignments/${aid}/evidence`, null, 'mia@bayoudemo.example');
  assert.equal(ev.status, 200); assert.equal(ev.body.toString(), '%PDF-1.4 cert');
  r = await call('POST', `training/assignments/${aid}/actions/verify`, {}, 'mia@bayoudemo.example');
  assert.equal(r.body.assignment.status, 'completed');
  assert.equal(r.body.next.dueDate, '2027-12-01', 'renewal is due a year after completion');

  r = await call('GET', 'my', null, 'dana@bayoudemo.example');
  assert.equal(r.body.assignments.length, 2); assert.equal(r.body.assignments[0].status, 'assigned', 'open work first');
  r = await call('GET', 'calendar?from=2027-01-01&to=2027-01-31', null, 'dana@bayoudemo.example');
  assert.ok(r.body.value.some(i => i.kind === 'session' && i.id === sessionId));
  r = await call('GET', 'calendar?from=2027-01-01&to=2027-01-31', null, 'max@bayoudemo.example');
  assert.ok(r.body.value.some(i => i.kind === 'training_due' && i.personName.startsWith('Eli')));
  assert.ok(!r.body.value.some(i => i.kind === 'training_due' && i.personName.startsWith('Dana')));
  r = await call('GET', 'export/training.csv', null, 'hr@bayoudemo.example');
  assert.match(String(r.body), /Harassment prevention/); assert.match(String(r.body), /1\.5/);
  assert.equal((await call('GET', 'export/training.csv', null, 'mia@bayoudemo.example')).status, 403);
  void eli;
});

// A minimal zip writer (stored entries) for building test .docx files.
const zlib = require('zlib');
function crc32(buf) { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function zip(files) {
  const locals = [], centrals = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), n = Buffer.from(name), crc = crc32(data);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locals.push(l, n, data); centrals.push(c, n); off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(centrals.length / 2, 8); e.writeUInt16LE(centrals.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, e]);
}
const DOCX = {
  '[Content_Types].xml': '<Types><Default Extension="xml" ContentType="application/xml"/></Types>',
  '_rels/.rels': '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Riley Robichaux, CPA. Experience with DDE reporting.</w:t></w:r></w:p></w:body></w:document>',
  'word/_rels/document.xml.rels': '<Relationships><Relationship Id="h1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>'
};

test('resume checks: only clean PDF, .docx and text get through', () => {
  const check = require('../src/lib/resume-check');
  const pdf = (body) => Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Catalog ${body} >>\nendobj\n%%EOF`);
  assert.equal(check.inspect(pdf('/Pages 2 0 R'), 'a.pdf').ok, true);
  assert.equal(check.inspect(pdf('/OpenAction << /S /JavaScript /JS (app.alert(1)) >>'), 'a.pdf').ok, false);
  assert.equal(check.inspect(pdf('/OpenAction << /S /J#61vaScript >>'), 'a.pdf').ok, false, 'hex-escaped names are decoded');
  assert.equal(check.inspect(pdf('/Names << /EmbeddedFiles 3 0 R >>'), 'a.pdf').ok, false);
  assert.equal(check.inspect(pdf('/Encrypt 4 0 R'), 'a.pdf').ok, false);
  // a script hidden inside a compressed object stream
  const hidden = zlib.deflateSync(Buffer.from('<< /S /Launch /F (cmd.exe) >>'));
  const objstm = Buffer.concat([Buffer.from('%PDF-1.7\n5 0 obj\n<< /Type /ObjStm /Filter /FlateDecode /Length ' + hidden.length + ' >>\nstream\n'), hidden, Buffer.from('\nendstream\nendobj\n%%EOF')]);
  assert.deepEqual(check.inspect(objstm, 'a.pdf').problems, ['The PDF tries to open other programs or files.']);

  assert.equal(check.inspect(zip(DOCX), 'resume.docx').ok, true, 'ordinary hyperlinks and the word DDE in text are fine');
  assert.equal(check.inspect(zip(Object.assign({}, DOCX, { 'word/vbaProject.bin': 'x' })), 'r.docx').ok, false);
  assert.equal(check.inspect(zip(Object.assign({}, DOCX, { 'word/embeddings/oleObject1.bin': 'x' })), 'r.docx').ok, false);
  assert.equal(check.inspect(zip(Object.assign({}, DOCX, { 'word/_rels/settings.xml.rels': '<Relationships><Relationship Id="t" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="https://evil.example/t.dotm" TargetMode="External"/></Relationships>' })), 'r.docx').ok, false, 'remote template');
  assert.equal(check.inspect(zip(Object.assign({}, DOCX, { 'word/document.xml': '<w:document><w:r><w:instrText> DDEAUTO c:\\\\windows\\\\cmd.exe </w:instrText></w:r></w:document>' })), 'r.docx').ok, false, 'DDE field');
  assert.equal(check.inspect(zip(DOCX), 'resume.pdf').ok, false, 'name must match the bytes');

  assert.equal(check.inspect(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2]), 'old.doc').ok, false, 'legacy .doc refused');
  assert.equal(check.inspect(Buffer.from('{\\rtf1 hi}'), 'r.rtf').ok, false, 'RTF refused');
  assert.equal(check.inspect(Buffer.from('Plain resume text'), 'r.txt').ok, true);
});

test('careers: public resumes land in a walled-off intake and reach HR only after both checks', async () => {
  await seed();
  const { resetIntakeStore, getIntakeStore, INTAKE_TABLES } = require('../src/lib/store');
  resetIntakeStore(new MemoryStore('', { tables: INTAKE_TABLES }));
  const intake = getIntakeStore();
  const scan = async (id, result) => { const it = await intake.get('intake', 'intake', id); await intake.setBlobTags(it.resume.blob, { 'Malware Scanning scan result': result, 'Malware Scanning scan time UTC': '2026-12-17 12:00:00Z' }); };

  let r = await call('GET', 'careers/info');
  assert.equal(r.status, 200); assert.equal(r.body.postings.length, 0); assert.equal(r.body.locations.length, 2);
  r = await call('POST', 'postings', { title: 'Staff Accountant', department: 'Finance', storeId: 'south', description: 'Join our finance team.' }, 'hr@bayoudemo.example');
  assert.equal(r.status, 201);
  const postingId = r.body.posting.id;

  const base = { firstName: 'Riley', lastName: 'Robichaux', email: 'riley@example.com', phone: '504-555-0101', postingId, consent: true, resume: { name: 'Riley Resume.docx', dataBase64: zip(DOCX).toString('base64') } };
  const apply = (body, ip) => call('POST', 'careers/apply', body, null, null, { 'x-forwarded-for': ip || '203.0.113.5' });
  assert.equal((await apply(Object.assign({}, base, { consent: false }))).status, 400);
  assert.equal((await apply(Object.assign({}, base, { resume: { name: 'resume.pdf', dataBase64: Buffer.from('MZ not a pdf').toString('base64') } }))).status, 415, 'a renamed program is refused');
  r = await apply(Object.assign({}, base, { resume: { name: 'r.docx', dataBase64: zip(Object.assign({}, DOCX, { 'word/vbaProject.bin': 'x' })).toString('base64') } }));
  assert.equal(r.status, 415); assert.match(r.body.error || r.body.message || JSON.stringify(r.body), /active content/);
  assert.equal((await apply(base)).status, 201);
  assert.equal((await apply(Object.assign({}, base, { firstName: 'Sam', email: 'sam@example.com', postingId: 'general', positionInterest: 'Paralegal', resume: { name: 'sam.pdf', dataBase64: Buffer.from('%PDF-1.7\n<< /Type /Catalog >>\n%%EOF').toString('base64') } }), '203.0.113.6')).status, 201);
  assert.equal((await apply(Object.assign({}, base, { firstName: 'Max', email: 'max@example.com' }), '203.0.113.8')).status, 201);
  assert.equal((await apply(Object.assign({}, base, { website: 'spam' }), '203.0.113.7')).status, 201, 'honeypot looks accepted');
  for (let i = 0; i < 5; i++) await apply(Object.assign({}, base, { email: `x${i}@example.com` }), '198.51.100.9');
  assert.equal((await apply(base, '198.51.100.9')).status, 429, 'per-source hourly cap');

  // Nothing anonymous reached the portal's own data.
  assert.equal((await call('GET', 'applicants', null, 'hr@bayoudemo.example')).body.count, 0);
  assert.equal((await call('GET', 'screening')).status, 401);
  assert.equal((await call('GET', 'screening', null, 'mia@bayoudemo.example')).status, 403);
  r = await call('GET', 'screening', null, 'hr@bayoudemo.example');
  assert.equal(r.body.count, 8);
  assert.ok(r.body.value.every(x => x.state === 'scanning' && !x.releasable));
  const id = (who) => r.body.value.find(x => x.email === who).id;
  const riley = id('riley@example.com'), sam = id('sam@example.com'), max = id('max@example.com');

  assert.equal((await call('POST', `screening/${riley}/release`, {}, 'hr@bayoudemo.example')).status, 409, 'not before the scan');
  await scan(riley, 'No threats found');
  await scan(sam, 'No threats found');
  await scan(max, 'Malicious');
  r = await call('GET', 'screening', null, 'hr@bayoudemo.example');
  const state = (x) => r.body.value.find(v => v.id === x);
  assert.equal(state(riley).state, 'clean'); assert.equal(state(riley).releasable, true);
  assert.equal(state(max).state, 'blocked'); assert.equal(state(max).file.removed, true);
  assert.equal(await intake.getBlob(`intake/${max}/Riley Resume.docx`), null, 'a malicious file is deleted at once');
  assert.equal((await call('POST', `screening/${max}/release`, {}, 'hr@bayoudemo.example')).status, 409);

  // A file altered after it was checked is not released.
  const samItem = await intake.get('intake', 'intake', sam);
  await intake.putBlob(samItem.resume.blob, Buffer.from('%PDF-1.7 changed'), 'application/pdf');
  await intake.setBlobTags(samItem.resume.blob, { 'Malware Scanning scan result': 'No threats found' });
  assert.equal((await call('POST', `screening/${sam}/release`, {}, 'hr@bayoudemo.example')).status, 409);

  r = await call('POST', `screening/${riley}/release`, {}, 'hr@bayoudemo.example');
  assert.equal(r.status, 200);
  assert.equal(await intake.get('intake', 'intake', riley), null, 'gone from the intake');
  r = await call('GET', 'applicants', null, 'hr@bayoudemo.example');
  assert.equal(r.body.count, 1);
  const applicant = r.body.value[0];
  r = await call('GET', `applicants/${applicant.id}`, null, 'hr@bayoudemo.example');
  assert.equal(r.body.applicant.sourceHash, undefined);
  assert.ok(r.body.applicant.history.some(h => h.action === 'released'));
  const file = await raw('GET', `applicants/${applicant.id}/resume`, null, 'hr@bayoudemo.example');
  assert.equal(file.status, 200); assert.match(file.headers['Content-Disposition'], /^attachment/);
  r = await call('PATCH', `applicants/${applicant.id}`, { status: 'interview', note: 'Strong audit background.', rating: 4 }, 'hr@bayoudemo.example');
  assert.equal(r.body.applicant.status, 'interview');
  r = await call('POST', `applicants/${applicant.id}/hire`, {}, 'hr@bayoudemo.example');
  assert.match(r.body.next, /^#\/hire\/new\?person=P-/);
  const person = await people.get(r.body.personId);
  assert.equal(person.status, 'applicant'); assert.equal(person.title, 'Staff Accountant');

  assert.equal((await call('DELETE', `screening/${max}`, null, 'hr@bayoudemo.example')).status, 200);
  assert.equal(await intake.get('intake', 'intake', max), null);

  // Production with no intake storage account: the public form refuses uploads.
  resetIntakeStore(null);
  assert.equal((await apply(Object.assign({}, base, { email: 'late@example.com' }), '192.0.2.44')).status, 503);
  assert.equal((await call('GET', 'screening', null, 'hr@bayoudemo.example')).body.available, false);
  resetIntakeStore();
});
