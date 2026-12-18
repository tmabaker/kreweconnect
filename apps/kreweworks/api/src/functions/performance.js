'use strict';
// Performance routes: metric library, goals and check-ins, review scheduling and the review itself.
// Every route answers 404 unless the profile turns features.performance on.
const { app } = require('@azure/functions');
const { route, ok, created, readJson, HttpError } = require('../lib/http');
const perf = require('../lib/performance');
const people = require('../lib/people');
const notify = require('../lib/notify');
const S = require('../lib/scope');
const data = require('../lib/profile');

const gate = (handler, opts) => route(async (request, context, caller) => { S.requireFeature('performance'); return handler(request, context, caller); }, opts);
const SELF = { employee: true };

async function peopleById() { return Object.fromEntries((await people.list()).map(p => [p.id, p])); }

// ---------- metrics (HR keeps the library; managers read it to set goals) ----------
app.http('perf-metrics-list', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/metrics', handler: gate(async () => ok({ value: await perf.listMetrics() }), { roles: ['manager'] }) });
app.http('perf-metrics-create', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/metrics', handler: gate(async (request, context, caller) => created({ metric: await perf.saveMetric(await readJson(request), caller) }), { roles: ['hr'] }) });
app.http('perf-metrics-update', { methods: ['PUT'], authLevel: 'anonymous', route: 'performance/metrics/{id}', handler: gate(async (request, context, caller) => ok({ metric: await perf.saveMetric(await readJson(request), caller, request.params.id) }), { roles: ['hr'] }) });
// { useAudience: true } applies the metric to everyone its audience covers; otherwise { filter: {...} }.
app.http('perf-metrics-assign', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/metrics/{id}/assign', handler: gate(async (request, context, caller) => {
  const body = await readJson(request);
  const r = await perf.assignMetric(Object.assign({}, body, { metricId: request.params.id }), caller);
  return ok({ created: r.created, skipped: r.skipped });
}, { roles: ['hr'] }) });

// ---------- goals ----------
app.http('perf-goals-list', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/goals', handler: gate(async (request, context, caller) => {
  const byId = await peopleById();
  const personId = request.query.get('personId') || '';
  const status = request.query.get('status') || '';
  let rows = (await perf.listGoals()).filter(g => perf.canSeePerson(caller, byId[g.personId]));
  if (personId) rows = rows.filter(g => g.personId === personId);
  if (status) rows = rows.filter(g => g.status === status);
  rows.sort((a, b) => (a.periodEnd || '9').localeCompare(b.periodEnd || '9') || a.name.localeCompare(b.name));
  return ok({ value: rows.map(g => Object.assign({}, g, { person: S.personSummary(byId[g.personId]) })) });
}, SELF) });

app.http('perf-goals-create', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/goals', handler: gate(async (request, context, caller) => created({ goal: await perf.createGoal(await readJson(request), caller) }), { roles: ['manager'] }) });

// { checkin: { value, note } } from the employee or the manager; { status } or { fields } from HR or the manager.
app.http('perf-goals-update', { methods: ['PATCH'], authLevel: 'anonymous', route: 'performance/goals/{id}', handler: gate(async (request, context, caller) => {
  const g = await perf.getGoal(request.params.id);
  if (!g) throw new HttpError(404, 'Goal not found.');
  return ok({ goal: await perf.updateGoal(g, await readJson(request), caller) });
}, SELF) });

// ---------- reviews ----------
app.http('perf-reviews-list', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/reviews', handler: gate(async (request, context, caller) => {
  const byId = await peopleById();
  const scope = request.query.get('scope') || 'all';
  const state = request.query.get('state') || 'open';
  let rows = (await perf.listReviews()).filter(r => perf.canSeeReview(caller, r, byId[r.personId]));
  if (scope === 'mine') rows = rows.filter(r => r.personId === caller.personId);
  if (scope === 'reviewing') rows = rows.filter(r => r.reviewerUpn === caller.upn);
  if (state === 'open') rows = rows.filter(r => !perf.REVIEW_TERMINAL.includes(r.status));
  if (state === 'closed') rows = rows.filter(r => perf.REVIEW_TERMINAL.includes(r.status));
  if (request.query.get('personId')) rows = rows.filter(r => r.personId === request.query.get('personId'));
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const today = S.today();
  return ok({ value: rows.map(r => Object.assign(perf.summarizeReview(r), { overdue: ['scheduled', 'in_progress'].includes(r.status) && r.dueDate < today })) });
}, SELF) });

app.http('perf-reviews-suggestions', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/suggestions', handler: gate(async (request, context, caller) => ok({ value: await perf.suggestions(caller), windowDays: data.performance.suggestWindowDays }), { roles: ['manager'] }) });

async function tellReviewer(r, caller, context) {
  if (r.reviewerUpn === caller.upn) return null;
  return notify.simple({ to: [r.reviewerUpn], subject: `${r.typeLabel} scheduled: ${r.personName}, due ${r.dueDate}`, title: `${r.typeLabel} scheduled`,
    body: `<p>${notify.esc(caller.name)} scheduled a ${notify.esc(r.typeLabel.toLowerCase())} for <b>${notify.esc(r.personName)}</b> with you as the reviewer. It is due <b>${notify.esc(r.dueDate)}</b>.</p>`,
    path: `#/performance/reviews/${r.id}`, linkLabel: 'Open the review' }, context);
}

app.http('perf-reviews-create', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/reviews', handler: gate(async (request, context, caller) => {
  const r = await perf.createReview(await readJson(request), caller);
  await tellReviewer(r, caller, context);
  return created({ review: perf.summarizeReview(r) });
}, { roles: ['manager'] }) });

// { type, dueDate, meetingAt?, reviewer: 'manager' | 'specific', reviewerUpn?, periodStart?, periodEnd?, filter: {storeId, department, title, managerUpn, personIds} | everyone: true }
app.http('perf-reviews-bulk', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/reviews/bulk', handler: gate(async (request, context, caller) => {
  const res = await perf.bulkSchedule(await readJson(request), caller);
  for (const r of res.reviews) await tellReviewer(r, caller, context);
  return ok({ created: res.created, skipped: res.skipped });
}, { roles: ['manager'] }) });

app.http('perf-reviews-get', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/reviews/{id}', handler: gate(async (request, context, caller) => {
  const r = await perf.getReview(request.params.id);
  const person = r ? await people.get(r.personId) : null;
  if (!r || !perf.canSeeReview(caller, r, person)) throw new HttpError(404, 'Review not found.');
  return ok({ review: perf.viewReview(r, caller, person), person: S.personSummary(person), actions: perf.allowedActions(r, caller, person), scale: data.performance.ratingScale, acknowledgmentText: data.performance.acknowledgmentText, isSelf: !!caller.personId && caller.personId === r.personId });
}, SELF) });

app.http('perf-reviews-action', { methods: ['POST'], authLevel: 'anonymous', route: 'performance/reviews/{id}/actions/{action}', handler: gate(async (request, context, caller) => {
  const r = await perf.getReview(request.params.id);
  const person = r ? await people.get(r.personId) : null;
  if (!r || !perf.canSeeReview(caller, r, person)) throw new HttpError(404, 'Review not found.');
  const saved = await perf.applyAction(r, request.params.action, await readJson(request), caller);
  let notification = null;
  if (request.params.action === 'share' && person && person.workEmail) {
    notification = await notify.simple({ to: [person.workEmail], subject: `Your ${saved.typeLabel.toLowerCase()} is ready`, title: `Your ${saved.typeLabel.toLowerCase()} is ready`,
      body: `<p>${notify.esc(saved.reviewerName)} shared your ${notify.esc(saved.typeLabel.toLowerCase())}. Please read it and acknowledge it in the portal.</p>`, path: `#/performance/reviews/${saved.id}`, linkLabel: 'Read your review' }, context);
  }
  if (request.params.action === 'reassign') await tellReviewer(saved, caller, context);
  return ok({ review: perf.viewReview(saved, caller, person), actions: perf.allowedActions(saved, caller, person), notification });
}, SELF) });

app.http('export-reviews', { methods: ['GET'], authLevel: 'anonymous', route: 'export/reviews.csv', handler: gate(async () => {
  const scale = Object.fromEntries(data.performance.ratingScale.map(x => [x.value, x.label]));
  const rows = (await perf.listReviews()).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map(r => ({
    id: r.id, person: r.personName, type: r.typeLabel, reviewer: r.reviewerName, location: (people.storeById(r.storeId) || {}).name || '', department: r.department,
    dueDate: r.dueDate, status: perf.STATUS_LABEL[r.status] || r.status, overall: r.overall == null ? '' : `${r.overall} ${scale[r.overall] || ''}`.trim(),
    selfAssessment: r.selfAssessment ? 'yes' : 'no', sharedAt: r.sharedAt || '', acknowledgedAt: r.acknowledgment ? r.acknowledgment.at : ''
  }));
  return csvResponse(rows, ['id', 'person', 'type', 'reviewer', 'location', 'department', 'dueDate', 'status', 'overall', 'selfAssessment', 'sharedAt', 'acknowledgedAt'], `${data.client.slug}-reviews.csv`);
}, { roles: ['hr'] }) });

// Finished reviews in the layout payroll systems import: one row per review with the employee number, the review
// date, the next review date, the reason and the rating label. Pay columns stay blank: the portal holds no pay.
// ?from=YYYY-MM-DD&to=YYYY-MM-DD filter on the review's due date.
app.http('export-payroll-reviews', { methods: ['GET'], authLevel: 'anonymous', route: 'export/payroll-reviews.csv', handler: gate(async (request) => {
  const pe = data.performance.payrollExport;
  const from = request.query.get('from') || '', to = request.query.get('to') || '';
  const byId = await peopleById();
  const fmt = (ymd) => (ymd ? `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}/${ymd.slice(0, 4)}` : '');
  const rows = (await perf.listReviews())
    .filter(r => ['shared', 'acknowledged', 'closed'].includes(r.status) && r.overall != null && (!S.isDate(from) || r.dueDate >= from) && (!S.isDate(to) || r.dueDate <= to))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map(r => ({ 'Employee ID': (byId[r.personId] || {}).employeeNumber || '', 'Current Review Date': fmt(r.dueDate), 'Next Review Date': fmt(S.addMonths(r.dueDate, pe.nextReviewMonths)),
      Reason: pe.reason, Rating: pe.ratingLabels[r.overall] || '', 'New Hourly Amount/Annual Salary Amount': '', 'Last Pay Change Date': '', Notes: '' }));
  return csvResponse(rows, ['Employee ID', 'Current Review Date', 'Next Review Date', 'Reason', 'Rating', 'New Hourly Amount/Annual Salary Amount', 'Last Pay Change Date', 'Notes'], `${data.client.slug}-payroll-reviews.csv`);
}, { roles: ['hr'] }) });

function csvResponse(rows, columns, filename) {
  const q = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const body = [columns.join(',')].concat(rows.map(r => columns.map(c => q(r[c])).join(','))).join('\r\n');
  return { status: 200, body, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } };
}

module.exports = { csvResponse };
