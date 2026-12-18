'use strict';
// Evaluation routes: HR runs cycles and assigns reviewers; reviewers answer their own evaluations, here or in
// KreweConnect (the "mine" and single-evaluation routes are built for employees too). Off unless the profile
// turns features.performance on.
const { app } = require('@azure/functions');
const { route, ok, created, readJson, HttpError } = require('../lib/http');
const ev = require('../lib/evaluations');
const notify = require('../lib/notify');
const S = require('../lib/scope');
const data = require('../lib/profile');
const { csvResponse } = require('./performance');

const gate = (handler, opts) => route(async (request, context, caller) => { S.requireFeature('performance'); return handler(request, context, caller); }, opts);
const SELF = { employee: true };
const HR = { roles: ['hr'] };

async function tellReviewers(cycle, list, context) {
  const by = {};
  for (const e of list) (by[e.reviewerUpn] = by[e.reviewerUpn] || []).push(e);
  const link = data.performance.evaluationLinkUrl;
  const sent = [];
  for (const [upn, rows] of Object.entries(by)) {
    const n = rows.length;
    const body = `<p>${n === 1 ? 'You have one evaluation' : `You have ${n} evaluations`} to complete for <b>${notify.esc(cycle.name)}</b>, due <b>${notify.esc(cycle.dueDate)}</b>.</p>` +
      (cycle.instructions ? `<p>${notify.esc(cycle.instructions)}</p>` : '') +
      (link ? `<p><a href="${notify.esc(link)}">Open My Work</a> to answer them.</p>` : '');
    sent.push(await notify.simple({ to: [upn], subject: `Evaluations due ${cycle.dueDate}: ${cycle.name}`, title: 'Evaluations to complete', body, path: link ? '' : '#/evaluations', linkLabel: 'Open your evaluations' }, context));
  }
  return sent;
}

// ---------- reviewer ----------
app.http('eval-mine', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/mine', handler: gate(async (request, context, caller) => {
  const state = request.query.get('state') || 'open';
  const cycles = Object.fromEntries((await ev.listCycles()).map(c => [c.id, c]));
  let rows = (await ev.listEvaluations()).filter(e => e.reviewerUpn === caller.upn && e.status !== 'withdrawn' && cycles[e.cycleId]);
  if (state === 'open') rows = rows.filter(e => e.status !== 'submitted' && cycles[e.cycleId].status === 'open');
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.personName.localeCompare(b.personName));
  return ok({ value: rows.map(e => Object.assign(ev.summary(e), { cycleOpen: cycles[e.cycleId].status === 'open', instructions: cycles[e.cycleId].instructions || '' })) });
}, SELF) });

app.http('eval-get', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/item/{id}', handler: gate(async (request, context, caller) => {
  const e = await ev.getEvaluation(request.params.id);
  if (!e || !ev.canSee(caller, e) || (e.status === 'withdrawn' && !caller.can('hr'))) throw new HttpError(404, 'Evaluation not found.');
  const cycle = await ev.getCycle(e.cycleId);
  return ok({ evaluation: ev.view(e), cycle: cycle ? { id: cycle.id, name: cycle.name, dueDate: cycle.dueDate, status: cycle.status, instructions: cycle.instructions } : null, canAnswer: e.reviewerUpn === caller.upn && ['assigned', 'draft'].includes(e.status) && !!cycle && cycle.status === 'open' });
}, SELF) });

// { answers: { questionKey: { value, comment } }, submit?: true }
app.http('eval-save', { methods: ['POST'], authLevel: 'anonymous', route: 'evaluations/item/{id}/answers', handler: gate(async (request, context, caller) => {
  const e = await ev.getEvaluation(request.params.id);
  if (!e || !ev.canSee(caller, e)) throw new HttpError(404, 'Evaluation not found.');
  return ok({ evaluation: ev.view(await ev.save(e, await readJson(request), caller)) });
}, SELF) });

// ---------- HR ----------
app.http('eval-forms', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/forms', handler: gate(async () => ok({ value: data.performance.evaluationForms, firmValues: data.performance.firmValues }), HR) });

app.http('eval-cycles-list', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/cycles', handler: gate(async () => {
  const all = await ev.listEvaluations();
  return ok({ value: (await ev.listCycles()).map(c => {
    const rows = all.filter(e => e.cycleId === c.id && e.status !== 'withdrawn');
    return Object.assign({}, c, { assigned: rows.length, submitted: rows.filter(e => e.status === 'submitted').length, reviewers: new Set(rows.map(e => e.reviewerUpn)).size, people: new Set(rows.map(e => e.personId)).size });
  }) });
}, HR) });

app.http('eval-cycles-create', { methods: ['POST'], authLevel: 'anonymous', route: 'evaluations/cycles', handler: gate(async (request, context, caller) => created({ cycle: await ev.saveCycle(await readJson(request), caller) }), HR) });
app.http('eval-cycles-update', { methods: ['PATCH'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}', handler: gate(async (request, context, caller) => ok({ cycle: await ev.saveCycle(await readJson(request), caller, request.params.id) }), HR) });

app.http('eval-cycles-get', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}', handler: gate(async (request) => {
  const c = await ev.getCycle(request.params.id);
  if (!c) throw new HttpError(404, 'Cycle not found.');
  const rows = await ev.listEvaluations(c.id);
  return ok({ cycle: c, evaluations: rows.sort((a, b) => a.personName.localeCompare(b.personName) || a.reviewerName.localeCompare(b.reviewerName)).map(ev.summary), progress: ev.progress(rows) });
}, HR) });

// { items: [{ reviewerUpn, reviewerName?, personId, formKey }] } or { reviewerUpns, personIds | filter, formKey }; notify?: true
app.http('eval-cycles-assign', { methods: ['POST'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}/assign', handler: gate(async (request, context, caller) => {
  const body = await readJson(request);
  const res = await ev.assign(request.params.id, body, caller);
  const notifications = body.notify && res.evaluations.length ? await tellReviewers(await ev.getCycle(request.params.id), res.evaluations, context) : [];
  return ok({ created: res.created, skipped: res.skipped, notified: notifications.filter(n => n.sent).length });
}, HR) });

// A reminder to every reviewer with evaluations still open in the cycle.
app.http('eval-cycles-remind', { methods: ['POST'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}/remind', handler: gate(async (request, context) => {
  const c = await ev.getCycle(request.params.id);
  if (!c || c.status !== 'open') throw new HttpError(400, 'Only an open cycle sends reminders.');
  const open = (await ev.listEvaluations(c.id)).filter(e => ['assigned', 'draft'].includes(e.status));
  const sent = await tellReviewers(c, open, context);
  return ok({ reviewers: sent.length, sent: sent.filter(n => n.sent).length });
}, HR) });

app.http('eval-cycles-rollup', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}/rollup/{personId}', handler: gate(async (request) => {
  const c = await ev.getCycle(request.params.id);
  if (!c) throw new HttpError(404, 'Cycle not found.');
  const rows = await ev.listEvaluations(c.id);
  const one = rows.find(e => e.personId === request.params.personId);
  if (!one) throw new HttpError(404, 'Nobody evaluates this person in this cycle.');
  return ok(Object.assign({ cycle: { id: c.id, name: c.name, dueDate: c.dueDate }, personName: one.personName, personTitle: one.personTitle }, ev.rollup(rows, request.params.personId)));
}, HR) });

// reopen | withdraw | reassign { reviewerUpn, reviewerName }
app.http('eval-hr-action', { methods: ['POST'], authLevel: 'anonymous', route: 'evaluations/item/{id}/actions/{action}', handler: gate(async (request, context, caller) => {
  const e = await ev.getEvaluation(request.params.id);
  if (!e) throw new HttpError(404, 'Evaluation not found.');
  return ok({ evaluation: ev.summary(await ev.hrAction(e, request.params.action, await readJson(request), caller)) });
}, HR) });

// Every answer in a cycle, one row per question per evaluation. HR only.
app.http('eval-export', { methods: ['GET'], authLevel: 'anonymous', route: 'evaluations/cycles/{id}/export', handler: gate(async (request) => {
  const c = await ev.getCycle(request.params.id);
  if (!c) throw new HttpError(404, 'Cycle not found.');
  const rows = [];
  for (const e of (await ev.listEvaluations(c.id)).filter(x => x.status !== 'withdrawn')) {
    const form = ev.formByKey(e.formKey);
    for (const q of (form ? form.questions : [])) {
      const a = e.answers[q.key] || {};
      rows.push({ person: e.personName, title: e.personTitle, reviewer: e.reviewerName, form: e.formLabel, status: ev.STATUS_LABEL[e.status], section: q.section, question: q.text, answer: a.value || '', comment: a.comment || '' });
    }
  }
  return csvResponse(rows, ['person', 'title', 'reviewer', 'form', 'status', 'section', 'question', 'answer', 'comment'], `${data.client.slug}-evaluations-${c.id}.csv`);
}, HR) });
