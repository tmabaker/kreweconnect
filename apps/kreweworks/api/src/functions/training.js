'use strict';
// Training routes (catalog, calendar sessions, assignments, completions) and the shared calendar feed.
// Training routes answer 404 unless the profile turns features.training on.
const { app } = require('@azure/functions');
const { route, ok, created, readJson, HttpError } = require('../lib/http');
const training = require('../lib/training');
const perf = require('../lib/performance');
const people = require('../lib/people');
const notify = require('../lib/notify');
const ics = require('../lib/ics');
const config = require('../lib/config');
const data = require('../lib/profile');
const S = require('../lib/scope');
const { getStore } = require('../lib/store');
const { csvResponse } = require('./performance');

const gate = (handler, opts) => route(async (request, context, caller) => { S.requireFeature('training'); return handler(request, context, caller); }, opts);
const SELF = { employee: true };

async function peopleById() { return Object.fromEntries((await people.list()).map(p => [p.id, p])); }

// ---------- catalog ----------
app.http('training-courses-list', { methods: ['GET'], authLevel: 'anonymous', route: 'training/courses', handler: gate(async (request, context, caller) => {
  let rows = await training.listCourses();
  if (!caller.can('hr')) rows = rows.filter(c => c.active);
  return ok({ value: rows });
}, SELF) });
app.http('training-courses-create', { methods: ['POST'], authLevel: 'anonymous', route: 'training/courses', handler: gate(async (request, context, caller) => created({ course: await training.saveCourse(await readJson(request), caller) }), { roles: ['hr'] }) });
app.http('training-courses-update', { methods: ['PUT'], authLevel: 'anonymous', route: 'training/courses/{id}', handler: gate(async (request, context, caller) => ok({ course: await training.saveCourse(await readJson(request), caller, request.params.id) }), { roles: ['hr'] }) });

// ---------- sessions ----------
app.http('training-sessions-list', { methods: ['GET'], authLevel: 'anonymous', route: 'training/sessions', handler: gate(async (request) => {
  const from = request.query.get('from') || '', to = request.query.get('to') || '';
  let rows = await training.listSessions();
  if (from) rows = rows.filter(s => s.end.slice(0, 10) >= from);
  if (to) rows = rows.filter(s => s.start.slice(0, 10) <= to);
  return ok({ value: rows });
}, SELF) });
app.http('training-sessions-create', { methods: ['POST'], authLevel: 'anonymous', route: 'training/sessions', handler: gate(async (request, context, caller) => created({ session: await training.saveSession(await readJson(request), caller) }), { roles: ['hr'] }) });
app.http('training-sessions-update', { methods: ['PUT'], authLevel: 'anonymous', route: 'training/sessions/{id}', handler: gate(async (request, context, caller) => ok({ session: await training.saveSession(await readJson(request), caller, request.params.id) }), { roles: ['hr'] }) });

app.http('training-sessions-ics', { methods: ['GET'], authLevel: 'anonymous', route: 'training/sessions/{id}/ics', handler: gate(async (request) => {
  const s = await training.getSession(request.params.id);
  if (!s) throw new HttpError(404, 'Session not found.');
  const c = await training.getCourse(s.courseId) || {};
  const body = ics.event({ uid: `${s.id}@${data.client.slug}.kreweworks`, start: s.start, end: s.end, title: s.title, location: s.location || (s.joinUrl ? 'Online' : ''), url: s.joinUrl || '',
    description: [c.description, s.instructor ? `Instructor: ${s.instructor}` : '', s.joinUrl ? `Join: ${s.joinUrl}` : '', s.notes].filter(Boolean).join('\n\n') });
  return { status: 200, body, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${s.id}.ics"`, 'Cache-Control': 'no-store' } };
}, SELF) });

// ---------- assignments ----------
app.http('training-assignments-list', { methods: ['GET'], authLevel: 'anonymous', route: 'training/assignments', handler: gate(async (request, context, caller) => {
  const byId = await peopleById();
  const scope = request.query.get('scope') || 'all';
  const status = request.query.get('status') || '';
  let rows = (await training.listAssignments()).filter(a => training.canSeeAssignment(caller, a, byId[a.personId]));
  if (scope === 'mine') rows = rows.filter(a => a.personId === caller.personId);
  if (scope === 'team') rows = rows.filter(a => a.personId !== caller.personId);
  for (const k of ['personId', 'courseId', 'sessionId', 'storeId', 'department']) { const v = request.query.get(k); if (v) rows = rows.filter(a => a[k] === v); }
  if (status === 'open') rows = rows.filter(a => training.OPEN.includes(a.status));
  else if (status === 'overdue') rows = rows.filter(a => training.overdue(a));
  else if (status) rows = rows.filter(a => a.status === status);
  rows.sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.personName.localeCompare(b.personName));
  return ok({ count: rows.length, value: rows.map(training.viewAssignment) });
}, SELF) });

// { courseId, sessionId?, dueDate?, note?, filter: {...} | required: true | everyone: true }
app.http('training-assign', { methods: ['POST'], authLevel: 'anonymous', route: 'training/assign', handler: gate(async (request, context, caller) => {
  const res = await training.assign(await readJson(request), caller);
  if (data.training.notifyOnAssign) {
    const byId = await peopleById();
    for (const a of res.assignments) {
      const p = byId[a.personId];
      if (p && p.workEmail) await notify.simple({ to: [p.workEmail], subject: `Training assigned: ${a.courseTitle}${a.dueDate ? `, due ${a.dueDate}` : ''}`, title: 'Training assigned',
        body: `<p>${notify.esc(caller.name)} assigned you <b>${notify.esc(a.courseTitle)}</b>${a.dueDate ? `, due <b>${notify.esc(a.dueDate)}</b>` : ''}. When you finish, mark it complete in the portal and attach your certificate if you have one.</p>`,
        path: '#/my', linkLabel: 'Open my training' }, context);
    }
  }
  return ok({ created: res.created, skipped: res.skipped });
}, { roles: ['manager'] }) });

async function loadAssignment(id, caller) {
  const a = await training.getAssignment(id);
  const person = a ? await people.get(a.personId) : null;
  if (!a || !training.canSeeAssignment(caller, a, person)) throw new HttpError(404, 'Assignment not found.');
  return { a, person };
}

app.http('training-assignment-get', { methods: ['GET'], authLevel: 'anonymous', route: 'training/assignments/{id}', handler: gate(async (request, context, caller) => {
  const { a, person } = await loadAssignment(request.params.id, caller);
  const course = await training.getCourse(a.courseId);
  const session = a.sessionId ? await training.getSession(a.sessionId) : null;
  return ok({ assignment: training.viewAssignment(a), course, session, person: S.personSummary(person), canManage: training.canManageAssignment(caller, a, person), isSelf: caller.personId === a.personId, requireVerification: data.training.requireVerification });
}, SELF) });

// { completedOn?, note?, credits? (manager), evidence?: { name, contentType, dataBase64 } }
app.http('training-assignment-complete', { methods: ['POST'], authLevel: 'anonymous', route: 'training/assignments/{id}/complete', handler: gate(async (request, context, caller) => {
  const { a } = await loadAssignment(request.params.id, caller);
  const res = await training.complete(a, await readJson(request), caller);
  return ok({ assignment: training.viewAssignment(res.assignment), next: res.next ? training.viewAssignment(res.next) : null });
}, SELF) });

// verify | reject | waive | cancel | reopen | due
app.http('training-assignment-action', { methods: ['POST'], authLevel: 'anonymous', route: 'training/assignments/{id}/actions/{action}', handler: gate(async (request, context, caller) => {
  const { a } = await loadAssignment(request.params.id, caller);
  const res = await training.manage(a, request.params.action, await readJson(request), caller);
  return ok({ assignment: training.viewAssignment(res.assignment), next: res.next ? training.viewAssignment(res.next) : null });
}, { roles: ['manager'] }) });

app.http('training-assignment-evidence', { methods: ['GET'], authLevel: 'anonymous', route: 'training/assignments/{id}/evidence', handler: gate(async (request, context, caller) => {
  const { a } = await loadAssignment(request.params.id, caller);
  if (!a.evidence) throw new HttpError(404, 'No proof of completion is attached.');
  const blob = await getStore().getBlob(a.evidence.blob);
  if (!blob) throw new HttpError(404, 'The file is missing.');
  return { status: 200, body: blob.data, headers: { 'Content-Type': a.evidence.contentType, 'Content-Disposition': `attachment; filename="${a.evidence.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } };
}, SELF) });

app.http('export-training', { methods: ['GET'], authLevel: 'anonymous', route: 'export/training.csv', handler: gate(async () => {
  const byId = await peopleById();
  const rows = (await training.listAssignments()).sort((a, b) => a.personName.localeCompare(b.personName) || (a.dueDate || '').localeCompare(b.dueDate || '')).map(a => ({
    id: a.id, person: a.personName, workEmail: (byId[a.personId] || {}).workEmail || '', location: (people.storeById(a.storeId) || {}).name || '', department: a.department,
    course: a.courseTitle, dueDate: a.dueDate, status: training.viewAssignment(a).statusLabel, completedOn: a.completedOn, credits: a.status === 'completed' ? a.credits : '',
    proof: a.evidence ? 'yes' : 'no', verifiedBy: a.verifiedBy, verifiedAt: a.verifiedAt
  }));
  return csvResponse(rows, ['id', 'person', 'workEmail', 'location', 'department', 'course', 'dueDate', 'status', 'completedOn', 'credits', 'proof', 'verifiedBy', 'verifiedAt'], `${data.client.slug}-training.csv`);
}, { roles: ['hr'] }) });

// ---------- calendar: sessions, training due dates and review dates the caller may see ----------
app.http('calendar', { methods: ['GET'], authLevel: 'anonymous', route: 'calendar', handler: route(async (request, context, caller) => {
  if (!data.features.training && !data.features.performance) throw new HttpError(404, 'This module is not turned on for this portal.');
  const from = S.isDate(request.query.get('from')) ? request.query.get('from') : S.addDays(S.today(), -7);
  const to = S.isDate(request.query.get('to')) ? request.query.get('to') : S.addDays(from, 42);
  const byId = await peopleById();
  const items = [];
  if (data.features.training) {
    for (const s of await training.listSessions()) {
      if (s.end.slice(0, 10) < from || s.start.slice(0, 10) > to) continue;
      items.push({ kind: 'session', id: s.id, title: s.title, start: s.start, end: s.end, location: s.location, joinUrl: s.joinUrl, cancelled: !!s.cancelled, courseId: s.courseId, storeId: s.storeId });
    }
    for (const a of await training.listAssignments()) {
      if (!training.OPEN.includes(a.status) || !a.dueDate || a.dueDate < from || a.dueDate > to) continue;
      if (!training.canSeeAssignment(caller, a, byId[a.personId])) continue;
      items.push({ kind: 'training_due', id: a.id, courseId: a.courseId, title: `${a.courseTitle} due`, date: a.dueDate, personName: a.personName, mine: a.personId === caller.personId, overdue: training.overdue(a) });
    }
  }
  if (data.features.performance) {
    for (const r of await perf.listReviews()) {
      if (perf.REVIEW_TERMINAL.includes(r.status) || !perf.canSeeReview(caller, r, byId[r.personId])) continue;
      if (r.meetingAt && r.meetingAt.slice(0, 10) >= from && r.meetingAt.slice(0, 10) <= to) items.push({ kind: 'review_meeting', id: r.id, title: `${r.typeLabel}: ${r.personName}`, start: r.meetingAt, location: r.meetingLocation, mine: r.personId === caller.personId });
      if (r.dueDate >= from && r.dueDate <= to && ['scheduled', 'in_progress'].includes(r.status)) items.push({ kind: 'review_due', id: r.id, title: `${r.typeLabel} due: ${r.personName}`, date: r.dueDate, mine: r.personId === caller.personId });
    }
  }
  items.sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
  return ok({ from, to, value: items });
}, SELF) });

// A review meeting as a calendar file, for the reviewer and the employee.
app.http('review-ics', { methods: ['GET'], authLevel: 'anonymous', route: 'performance/reviews/{id}/ics', handler: route(async (request, context, caller) => {
  S.requireFeature('performance');
  const r = await perf.getReview(request.params.id);
  const person = r ? await people.get(r.personId) : null;
  if (!r || !perf.canSeeReview(caller, r, person) || !r.meetingAt) throw new HttpError(404, 'No meeting is scheduled for this review.');
  const end = new Date(Date.parse(r.meetingAt) + 60 * 60000).toISOString();
  const body = ics.event({ uid: `${r.id}@${data.client.slug}.kreweworks`, start: r.meetingAt, end, title: `${r.typeLabel}: ${r.personName}`, location: r.meetingLocation, url: config.baseUrl ? `${config.baseUrl}/#/performance/reviews/${r.id}` : '' });
  return { status: 200, body, headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${r.id}.ics"`, 'Cache-Control': 'no-store' } };
}, SELF) });
