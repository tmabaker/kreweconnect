'use strict';
// The client profile: everything that differs between one KreweWorks client and the next
// (locations, departments, titles, applications, packet and screening items, HR system, wording).
//
// Client profiles hold client data and NEVER live in this public repository. A deployment
// supplies one in this order:
//   1. KREWEWORKS_PROFILE_PATH   absolute path to a profile JSON file
//   2. src/profiles/active.json  written into the package by the private deploy workflow (gitignored)
//   3. src/profiles/demo.json    the fictional demo client used for local development and tests
const fs = require('fs');
const path = require('path');

const DEMO = path.join(__dirname, '..', 'profiles', 'demo.json');
const ACTIVE = path.join(__dirname, '..', 'profiles', 'active.json');

const DEFAULT_TERMINATION = {
  hrChecks: [
    { key: 'finalPayroll', label: 'Final paycheck and any commission settlement' },
    { key: 'benefitsPaperwork', label: 'Benefits continuation paperwork' },
    { key: 'hrSystemInactive', label: 'Marked inactive in the HR and payroll system' }
  ],
  itChecks: [
    { key: 'signInBlocked', label: 'Sign-in blocked' },
    { key: 'sessionsRevoked', label: 'Sessions and MFA methods revoked' },
    { key: 'groupsRemoved', label: 'Removed from groups and distribution lists' },
    { key: 'mailForwarded', label: 'Mailbox delegated or forwarded' },
    { key: 'vendorsDisabled', label: 'Line-of-business and vendor accounts disabled' },
    { key: 'deviceRecovered', label: 'Device recovered' },
    { key: 'licenseReclaimed', label: 'License reclaimed' }
  ]
};

const DEFAULT_PAY_STRUCTURES = ['Hourly', 'Salary', 'Commission', 'Salary plus commission', 'Hourly plus commission', 'Draw against commission', 'Flat rate', 'Other'];

function resolvePath() {
  if (process.env.KREWEWORKS_PROFILE_PATH) return process.env.KREWEWORKS_PROFILE_PATH;
  if (fs.existsSync(ACTIVE)) return ACTIVE;
  return DEMO;
}

const REQUIRED = ['client', 'stores', 'departments', 'jobTitles', 'applications', 'equipment', 'packetItems', 'screeningItems', 'dayOneItems', 'terminationTypes', 'changeTypes', 'noticeStandards'];

function normalize(raw, source) {
  for (const k of REQUIRED) if (raw[k] === undefined) throw new Error(`KreweWorks profile ${source} is missing "${k}".`);
  const p = Object.assign({}, raw);
  p.source = source;
  p.vocab = Object.assign({ location: 'Location', locations: 'Locations', hrSystem: 'the HR system', portalName: 'Employee Portal' }, raw.vocab || {});
  p.branding = Object.assign({ logo: '/assets/kreweworks-logo.svg', primary: '#0b2a4a', accent: '#c9a227', subtitle: '' }, raw.branding || {});
  p.mail = Object.assign({ itCc: [] }, raw.mail || {});
  p.deploy = Object.assign({}, raw.deploy || {});
  p.tenants = Object.assign({ allowed: [] }, raw.tenants || {});
  p.termination = Object.assign({ uniformsQuestion: '' }, DEFAULT_TERMINATION, raw.termination || {});
  p.payStructures = Array.isArray(raw.payStructures) && raw.payStructures.length ? raw.payStructures.map(String) : DEFAULT_PAY_STRUCTURES;
  // People copied on notifications by rule: { name, email, types: [hire|change|termination], departments: [...] }.
  // No departments means every department.
  p.mail.watchers = (Array.isArray(p.mail.watchers) ? p.mail.watchers : []).filter(w => w && /@/.test(String(w.email || '')));
  // Optional modules, off unless the profile turns them on: performance (metrics, goals, reviews),
  // training (courses, calendar, assignments, completions), careers (public resume intake) and
  // selfService (any active employee in the client tenant may sign in to see and complete their own items).
  p.features = Object.assign({ confidentialHires: true, performance: false, training: false, careers: false, selfService: false }, raw.features || {});
  p.performance = require('./modules-config').performance(raw.performance);
  p.training = require('./modules-config').training(raw.training);
  p.careers = require('./modules-config').careers(raw.careers);
  p.workflowHelp = raw.workflowHelp || {};
  p.titleDepartments = titleDepartments(raw, source);
  p.accessProfiles = raw.accessProfiles || { groups: {} };
  p.itPartner = raw.itPartner || null;
  p.techtools = raw.techtools || null;
  // Every client can request a mobile number change; IT applies it to Microsoft 365 through Tech Tools.
  if (Array.isArray(p.changeTypes) && !p.changeTypes.some(c => c.key === 'contact')) p.changeTypes = p.changeTypes.concat({ key: 'contact', label: 'Mobile phone number change' });
  p.initialAccess = Array.isArray(raw.initialAccess) ? raw.initialAccess : [];
  p.help = require('./help').normalize(raw.help);
  return p;
}

// Optional: the departments each job title may sit in. When present it must cover every title, so a
// title cannot silently drop off the form, and may only name listed departments.
function titleDepartments(raw, source) {
  const map = raw.titleDepartments;
  if (!map) return null;
  for (const t of raw.jobTitles) if (!Array.isArray(map[t]) || !map[t].length) throw new Error(`KreweWorks profile ${source}: titleDepartments has no department for "${t}".`);
  for (const [t, depts] of Object.entries(map)) {
    if (!raw.jobTitles.includes(t)) throw new Error(`KreweWorks profile ${source}: titleDepartments names "${t}", which is not in jobTitles.`);
    for (const d of depts) if (!raw.departments.includes(d)) throw new Error(`KreweWorks profile ${source}: titleDepartments puts "${t}" in "${d}", which is not in departments.`);
  }
  return map;
}

let cached = null;
function load() {
  if (cached) return cached;
  const file = resolvePath();
  cached = normalize(JSON.parse(fs.readFileSync(file, 'utf8')), path.basename(file));
  return cached;
}

// Tests swap profiles in place; everything requires this module and reads through the getter.
function use(raw) { cached = raw ? normalize(raw, 'inline') : null; return load(); }

module.exports = new Proxy({}, {
  get(_, key) {
    if (key === 'use') return use;
    if (key === 'load') return load;
    if (key === 'DEFAULT_TERMINATION') return DEFAULT_TERMINATION;
    return load()[key];
  }
});
