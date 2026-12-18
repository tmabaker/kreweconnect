'use strict';
// Evaluation cycles, reviewer questionnaires, the HR roll-up, firm-wide review dates and the payroll export.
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


const HR = ['hr@bayoudemo.example'];
const MIA = ['mia@bayoudemo.example'];
const MAX = ['max@bayoudemo.example'];

test('evaluations: HR assigns a reviewer a list with a form per person; duplicates, self and former staff are skipped', async () => {
  const { dana, eli, gone, mia } = await seed();
  let r = await call('POST', 'evaluations/cycles', { name: 'Annual', dueDate: '2027-02-15', instructions: 'Return by mid February.' }, ...HR);
  assert.equal(r.status, 201);
  const cycle = r.body.cycle;
  assert.equal((await call('POST', 'evaluations/cycles', { name: 'x', dueDate: '2027-02-15' }, ...MIA)).status, 403, 'managers do not run cycles');
  r = await call('POST', `evaluations/cycles/${cycle.id}/assign`, { items: [
    { reviewerUpn: 'mia@bayoudemo.example', personId: dana.id, formKey: 'standard' },
    { reviewerUpn: 'mia@bayoudemo.example', personId: eli.id, formKey: 'short' },
    { reviewerUpn: 'mia@bayoudemo.example', personId: dana.id, formKey: 'short' },
    { reviewerUpn: 'mia@bayoudemo.example', personId: mia.id, formKey: 'short' },
    { reviewerUpn: 'mia@bayoudemo.example', personId: gone.id, formKey: 'short' },
    { reviewerUpn: 'mia@bayoudemo.example', personId: eli.id, formKey: 'nope' }
  ] }, ...HR);
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 2);
  assert.deepEqual(r.body.skipped.map(s => s.reason).sort(), ['already assigned to mia@bayoudemo.example', 'cannot evaluate themselves', 'choose a form', 'not a current employee'].sort());
  // the shortcut: two reviewers, everyone in a department
  r = await call('POST', `evaluations/cycles/${cycle.id}/assign`, { reviewerUpns: ['max@bayoudemo.example', 'hr@bayoudemo.example'], filter: { department: 'Sales' }, formKey: 'short' }, ...HR);
  assert.equal(r.body.created, 2);
  r = await call('GET', `evaluations/cycles/${cycle.id}`, null, ...HR);
  assert.equal(r.body.evaluations.length, 4);
  assert.equal(r.body.progress.length, 3);
});

test('evaluations: only the reviewer answers; answers are checked against the form; submit locks until HR reopens', async () => {
  const { dana, eli } = await seed();
  const cycle = (await call('POST', 'evaluations/cycles', { name: 'Annual', dueDate: '2027-02-15' }, ...HR)).body.cycle;
  await call('POST', `evaluations/cycles/${cycle.id}/assign`, { items: [{ reviewerUpn: 'mia@bayoudemo.example', personId: dana.id, formKey: 'standard' }, { reviewerUpn: 'max@bayoudemo.example', personId: dana.id, formKey: 'short' }] }, ...HR);
  let r = await call('GET', 'evaluations/mine', null, ...MIA);
  assert.equal(r.body.value.length, 1);
  const id = r.body.value[0].id;
  const other = (await call('GET', 'evaluations/mine', null, ...MAX)).body.value[0].id;
  assert.equal((await call('GET', `evaluations/item/${other}`, null, ...MIA)).status, 404, 'a reviewer never sees another reviewer\'s evaluation');
  assert.equal((await call('GET', `evaluations/cycles/${cycle.id}/rollup/${dana.id}`, null, ...MIA)).status, 403, 'the roll-up is HR only');
  r = await call('GET', `evaluations/item/${id}`, null, ...MIA);
  assert.equal(r.body.canAnswer, true);
  assert.ok(r.body.evaluation.form.questions.length >= 2);
  assert.equal((await call('POST', `evaluations/item/${id}/answers`, { answers: { overall: { value: 'Superb' } } }, ...MIA)).status, 400);
  assert.equal((await call('POST', `evaluations/item/${id}/answers`, { answers: { overall: { value: 'Good' } } }, ...HR)).status, 403, 'HR reads but does not answer for the reviewer');
  r = await call('POST', `evaluations/item/${id}/answers`, { answers: { worked_with: 'Extensively', overall: { value: 'Excellent', comment: 'Careful drafter.' }, strengths: { value: 'Research' } } }, ...MIA);
  assert.equal(r.body.evaluation.status, 'draft');
  r = await call('POST', `evaluations/item/${id}/answers`, { answers: { develop: { value: 'Delegation' } }, submit: true }, ...MIA);
  assert.equal(r.body.evaluation.status, 'submitted');
  assert.equal(r.body.evaluation.answers.overall.value, 'Excellent', 'a later save keeps earlier answers');
  assert.equal((await call('POST', `evaluations/item/${id}/answers`, { answers: { overall: 'Fair' } }, ...MIA)).status, 400);
  await call('POST', `evaluations/item/${other}/answers`, { answers: { overall: { value: 'Good', comment: 'Solid.' } }, submit: true }, ...MAX);
  r = await call('GET', `evaluations/cycles/${cycle.id}/rollup/${dana.id}`, null, ...HR);
  assert.equal(r.body.submitted, 2);
  const overall = r.body.questions.find(q => q.key === 'overall');
  assert.deepEqual(overall.counts, { Excellent: 1, Good: 1 });
  assert.equal(overall.responses.length, 2);
  r = await call('GET', `evaluations/cycles/${cycle.id}/export`, null, ...HR);
  assert.match(r.body, /person,title,reviewer,form,status,section,question,answer,comment/);
  assert.match(r.body, /Careful drafter\./);
  assert.equal((await call('POST', `evaluations/item/${id}/actions/reopen`, {}, ...HR)).body.evaluation.status, 'draft');
  await call('PATCH', `evaluations/cycles/${cycle.id}`, { status: 'closed' }, ...HR);
  assert.equal((await call('POST', `evaluations/item/${id}/answers`, { answers: { overall: 'Good' } }, ...MIA)).status, 400, 'a closed cycle takes no answers');
  assert.equal((await call('GET', 'evaluations/mine', null, ...MIA)).body.value.length, 0);
  assert.equal(eli.status, 'active');
});

test('evaluations through KreweConnect: a reviewer reaches their own list and answers; HR routes stay out of reach', async () => {
  const { dana } = await seed();
  const cycle = (await call('POST', 'evaluations/cycles', { name: 'Annual', dueDate: '2027-02-15' }, ...HR)).body.cycle;
  await call('POST', `evaluations/cycles/${cycle.id}/assign`, { items: [{ reviewerUpn: 'mia@bayoudemo.example', personId: dana.id, formKey: 'short' }] }, ...HR);
  const KEY = { 'x-kreweworks-service-key': 'test-service-key-0123456789' };
  const as = (upn) => Object.assign({}, KEY, { 'x-kreweworks-self-upn': upn, 'x-kreweworks-self-tid': CLIENT });
  const self = (method, p, body, upn) => call(method, `service/self/${p}`, body, null, null, as(upn));
  let r = await self('GET', 'evaluations/mine', null, 'mia@bayoudemo.example');
  assert.equal(r.status, 200);
  assert.equal(r.body.value.length, 1);
  const id = r.body.value[0].id;
  assert.equal((await self('GET', 'evaluations/mine', null, 'dana@bayoudemo.example')).body.value.length, 0, 'the person evaluated sees nothing');
  assert.equal((await self('GET', `evaluations/item/${id}`, null, 'dana@bayoudemo.example')).status, 404);
  r = await self('POST', `evaluations/item/${id}/answers`, { answers: { overall: { value: 'Good' } }, submit: true }, 'mia@bayoudemo.example');
  assert.equal(r.body.evaluation.status, 'submitted');
  for (const p of ['evaluations/cycles', `evaluations/cycles/${cycle.id}`, `evaluations/cycles/${cycle.id}/rollup/${dana.id}`, 'evaluations/forms', `evaluations/cycles/${cycle.id}/export`]) {
    assert.equal((await self('GET', p, null, 'mia@bayoudemo.example')).status, 404, p);
  }
  assert.equal((await self('POST', `evaluations/item/${id}/actions/reopen`, {}, 'mia@bayoudemo.example')).status, 404);
});

test('payroll export: finished reviews in the import layout, with no pay figures', async () => {
  const { dana } = await seed();
  const rv = (await call('POST', 'performance/reviews', { personId: dana.id, type: 'annual', dueDate: '2027-01-01', reviewer: 'manager' }, ...HR)).body.review;
  await call('PATCH', `people/${dana.id}`, { employeeNumber: 'E-17' }, ...HR);
  let r = await call('POST', `performance/reviews/${rv.id}/actions/share`, { overall: 4 }, ...MIA);
  assert.equal(r.status, 200);
  r = await call('GET', 'export/payroll-reviews.csv?from=2027-01-01&to=2027-12-31', null, ...HR);
  const lines = r.body.split('\r\n');
  assert.equal(lines[0], 'Employee ID,Current Review Date,Next Review Date,Reason,Rating,New Hourly Amount/Annual Salary Amount,Last Pay Change Date,Notes');
  assert.match(lines[1], /,01\/01\/2027,01\/01\/2028,PERFORMANCE REVIEW,EXCEEDS EXPECTATIONS,,,$/);
  assert.equal((await call('GET', 'export/payroll-reviews.csv', null, ...MIA)).status, 403);
});

test('profile: firm-wide review dates, firm values and custom forms', async () => {
  const mc = require('../src/lib/modules-config');
  const p = mc.performance({
    reviewTypes: [{ key: 'annual', label: 'Annual', fixedDate: '01-01' }],
    firmValues: [{ name: 'Integrity', description: 'Honest work' }, { name: 'Excellence' }],
    answerScales: { quality4: ['Excellent', 'Good', 'Adequate', 'Poor'] },
    evaluationForms: [{ key: 'long', label: 'Long', questions: [{ key: 'v', text: 'Firm values', kind: 'values', scale: 'quality4' }, { key: 'note', text: 'Anything else?' }] }],
    payrollExport: { reason: 'PERFORMANCE REVIEW - MERIT', ratingLabels: { 4: 'EXCEEDS EXPECTATIONS' } }
  });
  assert.equal(p.reviewTypes[0].fixedDate, '01-01');
  assert.deepEqual(p.evaluationForms[0].questions.map(q => q.key), ['v_integrity', 'v_excellence', 'note']);
  assert.equal(p.evaluationForms[0].questions[0].options[2], 'Adequate');
  assert.equal(p.payrollExport.reason, 'PERFORMANCE REVIEW - MERIT');
  assert.throws(() => mc.performance({ evaluationForms: [{ key: 'x', questions: [{ key: 'a', text: 'A', kind: 'choice', scale: 'missing' }] }] }), /unknown answer scale/);
});
