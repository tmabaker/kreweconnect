'use strict';
// Evaluations: questionnaires reviewers fill about colleagues, collected by HR in a cycle.
//
// This is how many firms already run reviews on paper or in spreadsheets: HR opens a cycle (for example the
// annual one), gives each reviewer the list of people they evaluate and, per person, the long or short form.
// Reviewers answer and submit. HR reads every answer about a person side by side (the roll-up) and uses it to
// write the review the employee actually sees.
//
// Who sees what. HR and admins: every cycle, evaluation and roll-up. A reviewer: only the evaluations assigned
// to them. The person being evaluated never sees evaluations about them: what they see is the review HR or
// their manager writes from them. Managers see no one else's evaluations unless they wrote them.
const { getStore } = require('./store');
const { newId } = require('./ids');
const { HttpError } = require('./http');
const data = require('./profile');
const people = require('./people');
const S = require('./scope');

const PK = { cycles: 'cycle', evaluations: 'evaluation' };
const STATUS_LABEL = { assigned: 'Not started', draft: 'In progress', submitted: 'Submitted', withdrawn: 'Withdrawn' };
const UPN = /^[^\s@]{1,200}@[^\s@]{1,200}$/;

const cfg = () => data.performance;
const formByKey = (key) => cfg().evaluationForms.find(f => f.key === key) || null;

// ---------- cycles ----------
async function listCycles() { return (await getStore().list('evalcycles', PK.cycles)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)); }
async function getCycle(id) { return getStore().get('evalcycles', PK.cycles, id); }

async function saveCycle(body, caller, id) {
  const existing = id ? await getCycle(id) : null;
  if (id && !existing) throw new HttpError(404, 'Cycle not found.');
  const now = new Date().toISOString();
  const c = Object.assign({}, existing || { id: newId('EC'), status: 'open', createdAt: now, createdBy: caller.upn, createdByName: caller.name }, { updatedAt: now });
  if (!existing || body.name !== undefined) { c.name = S.text(body.name, 120); if (!c.name) throw new HttpError(400, 'A cycle needs a name.'); }
  if (!existing || body.dueDate !== undefined) { if (!S.isDate(body.dueDate)) throw new HttpError(400, 'A cycle needs a due date.'); c.dueDate = body.dueDate; }
  if (body.instructions !== undefined || !existing) c.instructions = S.text(body.instructions, 4000);
  if (body.status !== undefined) {
    if (!['open', 'closed'].includes(body.status)) throw new HttpError(400, 'A cycle is open or closed.');
    c.status = body.status; if (body.status === 'closed') c.closedAt = now;
  }
  await getStore().upsert('evalcycles', PK.cycles, c.id, c);
  return c;
}

// ---------- evaluations ----------
async function listEvaluations(cycleId) {
  const rows = await getStore().list('evaluations', PK.evaluations);
  return cycleId ? rows.filter(e => e.cycleId === cycleId) : rows;
}
async function getEvaluation(id) { return getStore().get('evaluations', PK.evaluations, id); }

const canSee = (caller, e) => caller.can('hr') || e.reviewerUpn === caller.upn;

// items: [{ reviewerUpn, reviewerName?, personId, formKey }]. Or the shortcut
// { reviewerUpns: [...], personIds: [...] | filter: {...}, formKey } that gives every reviewer every person.
async function assign(cycleId, body, caller) {
  const cycle = await getCycle(cycleId);
  if (!cycle) throw new HttpError(404, 'Cycle not found.');
  if (cycle.status !== 'open') throw new HttpError(400, 'This cycle is closed. Reopen it to add evaluations.');
  let items = Array.isArray(body.items) ? body.items : [];
  if (!items.length && Array.isArray(body.reviewerUpns)) {
    const targets = Array.isArray(body.personIds) && body.personIds.length
      ? body.personIds.map(String)
      : (body.filter && Object.values(body.filter).some(v => (Array.isArray(v) ? v.length : v)) ? (await S.currentPeople()).filter(p => S.matches(p, body.filter)).map(p => p.id) : []);
    if (!targets.length) throw new HttpError(400, 'Choose who is evaluated.');
    for (const r of body.reviewerUpns) for (const pid of targets) items.push({ reviewerUpn: r, personId: pid, formKey: body.formKey });
  }
  if (!items.length) throw new HttpError(400, 'Choose reviewers and the people they evaluate.');
  if (items.length > 2000) throw new HttpError(400, 'Assign at most 2,000 evaluations at a time.');
  const everyone = Object.fromEntries((await people.list()).map(p => [p.id, p]));
  const byEmail = {};
  for (const p of Object.values(everyone)) if (p.workEmail) byEmail[p.workEmail.toLowerCase()] = p;
  const existing = (await listEvaluations(cycle.id)).filter(e => e.status !== 'withdrawn');
  const now = new Date().toISOString();
  const created = [], skipped = [];
  for (const it of items) {
    const reviewerUpn = String(it.reviewerUpn || '').trim().toLowerCase();
    const person = everyone[String(it.personId || '')];
    const form = formByKey(String(it.formKey || '')) || formByKey(String(body.formKey || ''));
    const who = person ? people.fullName(person) : String(it.personId || '');
    if (!UPN.test(reviewerUpn)) { skipped.push({ name: who, reason: 'no reviewer address' }); continue; }
    if (!person || !S.CURRENT.includes(person.status)) { skipped.push({ name: who, reason: 'not a current employee' }); continue; }
    if (!form) { skipped.push({ name: who, reason: 'choose a form' }); continue; }
    if (person.workEmail && person.workEmail.toLowerCase() === reviewerUpn) { skipped.push({ name: who, reason: 'cannot evaluate themselves' }); continue; }
    if (existing.concat(created).some(e => e.personId === person.id && e.reviewerUpn === reviewerUpn)) { skipped.push({ name: who, reason: `already assigned to ${reviewerUpn}` }); continue; }
    const rp = byEmail[reviewerUpn];
    const e = {
      id: newId('EV'), cycleId: cycle.id, cycleName: cycle.name, dueDate: cycle.dueDate,
      personId: person.id, personName: who, personTitle: person.title || '', department: person.department || '', storeId: person.storeId || '',
      hireDate: person.hireDate || '',
      reviewerUpn, reviewerName: S.text(it.reviewerName, 120) || (rp ? people.fullName(rp) : reviewerUpn),
      formKey: form.key, formLabel: form.label, answers: {}, status: 'assigned', submittedAt: '',
      history: [{ at: now, by: caller.upn, byName: caller.name, action: 'assigned', note: form.label }],
      createdAt: now, updatedAt: now
    };
    await getStore().upsert('evaluations', PK.evaluations, e.id, e);
    created.push(e);
  }
  return { created: created.length, skipped, evaluations: created };
}

function cleanAnswers(form, input, existing) {
  const src = input && typeof input === 'object' ? input : {};
  const out = Object.assign({}, existing || {});
  for (const q of form.questions) {
    if (!(q.key in src)) continue;
    const a = src[q.key] && typeof src[q.key] === 'object' ? src[q.key] : { value: src[q.key] };
    let value = S.text(a.value, q.kind === 'text' ? 6000 : 80);
    if (q.kind === 'choice' && value && !q.options.includes(value)) throw new HttpError(400, `"${value}" is not an answer to "${q.text}".`);
    out[q.key] = { value, comment: q.comment || q.kind === 'choice' ? S.text(a.comment, 4000) : '' };
    if (!out[q.key].value && !out[q.key].comment) delete out[q.key];
  }
  return out;
}

async function save(e, body, caller) {
  if (!canSee(caller, e)) throw new HttpError(404, 'Evaluation not found.');
  if (e.reviewerUpn !== caller.upn) throw new HttpError(403, 'Only the reviewer can answer this evaluation.');
  if (e.status === 'submitted') throw new HttpError(400, 'This evaluation is submitted. Ask HR to reopen it to change an answer.');
  if (e.status === 'withdrawn') throw new HttpError(400, 'HR withdrew this evaluation.');
  const cycle = await getCycle(e.cycleId);
  if (!cycle || cycle.status !== 'open') throw new HttpError(400, 'This cycle is closed.');
  const form = formByKey(e.formKey);
  if (!form) throw new HttpError(400, 'This evaluation\'s form is no longer in the portal settings. Ask HR.');
  e.answers = cleanAnswers(form, body.answers, e.answers);
  const now = new Date().toISOString();
  if (body.submit) {
    const missing = form.questions.filter(q => q.required && !(e.answers[q.key] && e.answers[q.key].value));
    if (missing.length) throw new HttpError(400, `Answer before submitting: ${missing.map(q => q.text).join('; ')}`);
    if (!Object.keys(e.answers).length) throw new HttpError(400, 'Answer at least one question before submitting.');
    e.status = 'submitted'; e.submittedAt = now;
    e.history = (e.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action: 'submitted' });
  } else e.status = 'draft';
  e.updatedAt = now;
  await getStore().upsert('evaluations', PK.evaluations, e.id, e);
  return e;
}

async function hrAction(e, action, body, caller) {
  const now = new Date().toISOString();
  if (action === 'reopen') { if (e.status !== 'submitted') throw new HttpError(400, 'Only a submitted evaluation can be reopened.'); e.status = 'draft'; e.submittedAt = ''; }
  else if (action === 'withdraw') { if (e.status === 'withdrawn') throw new HttpError(400, 'Already withdrawn.'); e.status = 'withdrawn'; }
  else if (action === 'reassign') {
    const upn = String(body.reviewerUpn || '').trim().toLowerCase();
    if (!UPN.test(upn)) throw new HttpError(400, 'Choose a reviewer.');
    if (e.status === 'submitted') throw new HttpError(400, 'A submitted evaluation cannot change reviewer.');
    const dup = (await listEvaluations(e.cycleId)).some(x => x.id !== e.id && x.personId === e.personId && x.reviewerUpn === upn && x.status !== 'withdrawn');
    if (dup) throw new HttpError(400, 'That reviewer already has an evaluation of this person in this cycle.');
    e.reviewerUpn = upn; e.reviewerName = S.text(body.reviewerName, 120) || upn; e.answers = {}; e.status = 'assigned';
  } else throw new HttpError(400, 'Unknown action.');
  e.history = (e.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action, note: S.text(body.note, 1000) });
  e.updatedAt = now;
  await getStore().upsert('evaluations', PK.evaluations, e.id, e);
  return e;
}

function view(e) {
  const v = JSON.parse(JSON.stringify(e));
  v.statusLabel = STATUS_LABEL[e.status] || e.status;
  v.form = formByKey(e.formKey);
  v.overdue = ['assigned', 'draft'].includes(e.status) && e.dueDate < S.today();
  return v;
}
function summary(e) {
  return { id: e.id, cycleId: e.cycleId, cycleName: e.cycleName, personId: e.personId, personName: e.personName, personTitle: e.personTitle, department: e.department,
    reviewerUpn: e.reviewerUpn, reviewerName: e.reviewerName, formKey: e.formKey, formLabel: e.formLabel, dueDate: e.dueDate, status: e.status,
    statusLabel: STATUS_LABEL[e.status] || e.status, submittedAt: e.submittedAt, overdue: ['assigned', 'draft'].includes(e.status) && e.dueDate < S.today() };
}

// Progress per reviewer: how many assigned, how many submitted.
function progress(rows) {
  const by = {};
  for (const e of rows.filter(x => x.status !== 'withdrawn')) {
    const r = by[e.reviewerUpn] = by[e.reviewerUpn] || { reviewerUpn: e.reviewerUpn, reviewerName: e.reviewerName, assigned: 0, submitted: 0 };
    r.assigned++; if (e.status === 'submitted') r.submitted++;
  }
  return Object.values(by).sort((a, b) => (a.submitted / a.assigned) - (b.submitted / b.assigned) || a.reviewerName.localeCompare(b.reviewerName));
}

// Everything reviewers said about one person in one cycle, question by question. HR only.
function rollup(rows, personId) {
  const mine = rows.filter(e => e.personId === personId && e.status === 'submitted');
  const questions = [];
  const index = {};
  for (const e of mine) {
    const form = formByKey(e.formKey);
    if (!form) continue;
    for (const q of form.questions) {
      const k = `${q.kind}:${q.key}:${q.text}`;
      if (!index[k]) { index[k] = { key: q.key, text: q.text, section: q.section, kind: q.kind, options: q.options, counts: {}, responses: [] }; questions.push(index[k]); }
      const a = e.answers[q.key];
      if (!a) continue;
      if (q.kind === 'choice' && a.value) index[k].counts[a.value] = (index[k].counts[a.value] || 0) + 1;
      if (a.value || a.comment) index[k].responses.push({ reviewerName: e.reviewerName, form: e.formLabel, value: a.value, comment: a.comment });
    }
  }
  return { personId, submitted: mine.length, pending: rows.filter(e => e.personId === personId && ['assigned', 'draft'].includes(e.status)).length, questions };
}

module.exports = { PK, STATUS_LABEL, formByKey, listCycles, getCycle, saveCycle, listEvaluations, getEvaluation, canSee, assign, save, hrAction, view, summary, progress, rollup };
