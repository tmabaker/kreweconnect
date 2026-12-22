'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.KREWEWORKS_PROFILE_PATH = require('path').join(__dirname, '../src/profiles/demo.json');
process.env.PORTAL_MAIL_ENABLED = 'false';
const { resetStore, MemoryStore } = require('../src/lib/store');
const access = require('../src/lib/access');
const profile = require('../src/lib/profile');
const workflow = require('../src/lib/workflow');
const people = require('../src/lib/people');
const demo = require('../src/profiles/demo.json');

const hr = access.makeCaller({ upn: 'hr@bayoudemo.example', name: 'HR', tid: 't', oid: 'x' }, { upn: 'hr@bayoudemo.example', role: 'hr', stores: ['*'], active: true }, false);
const map = Object.fromEntries(demo.jobTitles.map(t => [t, ['Administration']]));
Object.assign(map, { 'Sales Associate': ['Sales'], 'Field Supervisor': ['Field Operations'], Accountant: ['Finance', 'Administration'] });
const hire = o => workflow.createHire(Object.assign({ firstName: 'Jane', lastName: 'Doe', mobile: '225-555-0100', payRate: '$18', payStructure: 'Hourly', storeId: 'north', department: 'Sales', title: 'Sales Associate', managerUpn: 'gm@bayoudemo.example' }, o), hr);

test.beforeEach(() => { resetStore(new MemoryStore('')); profile.use(Object.assign({}, demo, { titleDepartments: map })); });
test.after(() => profile.use(demo));

test('a hire must use an allowed department and title pair', async () => {
  await hire();
  await assert.rejects(hire({ title: 'Field Supervisor' }), /Field Supervisor belongs in Field Operations, not Sales/);
  await assert.rejects(hire({ title: 'Wizard' }), /not a job title on the approved list/);
  await assert.rejects(hire({ title: 'constructor' }), /not a job title on the approved list/);
  await hire({ title: 'Accountant', department: 'Administration' });
});

test('a change is checked on the position it leaves the person in', async () => {
  const p = await people.create({ firstName: 'Pat', lastName: 'Lee', storeId: 'north', department: 'Sales', title: 'Sales Associate', status: 'active' }, hr);
  const change = (changeTypes, to) => workflow.createChange({ personId: p.id, changeTypes, effectiveDate: '2026-12-23', to }, hr);
  await assert.rejects(change(['title'], { title: 'Field Supervisor' }), /belongs in Field Operations/);
  await assert.rejects(change(['department'], { department: 'Finance' }), /belongs in Sales/);
  const ok = await change(['title', 'department'], { title: 'Field Supervisor', department: 'Field Operations' });
  await assert.rejects(workflow.applyAction(ok, 'edit', { to: { department: 'Sales' } }, hr), /belongs in Field Operations/);
});

test('someone with an older title can still transfer', async () => {
  const p = await people.create({ firstName: 'Old', lastName: 'Title', storeId: 'north', department: 'Sales', title: 'Retired Title', status: 'active' }, hr);
  await workflow.createChange({ personId: p.id, changeTypes: ['transfer'], effectiveDate: '2026-12-23', to: { storeId: 'south' } }, hr);
});

test('a profile with a gap or a typo in the map is refused', () => {
  const missing = Object.assign({}, map); delete missing['Sales Associate'];
  assert.throws(() => profile.use(Object.assign({}, demo, { titleDepartments: missing })), /no department for "Sales Associate"/);
  assert.throws(() => profile.use(Object.assign({}, demo, { titleDepartments: Object.assign({}, map, { 'Sales Associate': ['Sails'] }) })), /not in departments/);
});

test('without a map any listed pair is still accepted', async () => {
  profile.use(demo);
  await hire({ title: 'Field Supervisor' });
});
