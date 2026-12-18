'use strict';
// Shared rules for the optional modules (performance, training, careers): feature gates, who counts as a
// current employee, group filters for bulk scheduling, and who may act for whom.
const { HttpError } = require('./http');
const data = require('./profile');
const people = require('./people');

const CURRENT = ['active', 'changing', 'hired', 'terminating'];

function requireFeature(name) {
  if (!data.features[name]) throw new HttpError(404, 'This module is not turned on for this portal.');
}

async function currentPeople() { return (await people.list()).filter(p => CURRENT.includes(p.status)); }

const norm = (s) => String(s || '').trim().toLowerCase();
// filter: { personIds: [], storeId, department, title, managerUpn }. Empty filter matches everyone.
function matches(p, f) {
  const filter = f || {};
  if (Array.isArray(filter.personIds) && filter.personIds.length) return filter.personIds.includes(p.id);
  if (filter.storeId && p.storeId !== filter.storeId) return false;
  if (filter.department && norm(p.department) !== norm(filter.department)) return false;
  if (filter.title && norm(p.title) !== norm(filter.title)) return false;
  if (filter.managerUpn && norm(p.managerUpn) !== norm(filter.managerUpn)) return false;
  return true;
}

// appliesTo: { all, departments: [], titles: [] } (a course's "required for", a metric's audience).
function appliesTo(p, a) {
  if (!a) return false;
  if (a.all) return true;
  const deps = (a.departments || []).map(norm), titles = (a.titles || []).map(norm);
  if (!deps.length && !titles.length) return false;
  return (!deps.length || deps.includes(norm(p.department))) && (!titles.length || titles.includes(norm(p.title)));
}
function cleanAppliesTo(a) {
  const x = a && typeof a === 'object' ? a : {};
  const list = (v) => (Array.isArray(v) ? v.map(s => String(s).trim()).filter(Boolean).slice(0, 100) : []);
  return { all: !!x.all, departments: list(x.departments), titles: list(x.titles) };
}

// Direct reports only: performance data is the most personal thing the portal holds.
function leadsPerson(caller, p) { return !!(p && caller.upn && norm(p.managerUpn) === caller.upn); }
// Training follows the portal's ordinary scope: HR, direct reports, and the caller's locations.
function managesForTraining(caller, p) {
  if (!p) return false;
  if (caller.can('hr')) return true;
  if (!caller.can('manager')) return false;
  return leadsPerson(caller, p) || caller.inScope(p.storeId);
}

const today = () => new Date().toISOString().slice(0, 10);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
function addDays(ymd, n) { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function addMonths(ymd, n) { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 2000);
const actor = (caller) => ({ upn: caller.upn, name: caller.name });

function personSummary(p) {
  if (!p) return null;
  return { id: p.id, name: people.fullName(p), title: p.title || '', department: p.department || '', storeId: p.storeId || '', managerUpn: p.managerUpn || '', managerName: p.managerName || '', workEmail: p.workEmail || '', hireDate: p.hireDate || '', status: p.status };
}

module.exports = { CURRENT, requireFeature, currentPeople, matches, appliesTo, cleanAppliesTo, leadsPerson, managesForTraining, today, isDate, addDays, addMonths, text, actor, personSummary, norm };
