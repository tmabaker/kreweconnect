'use strict';
// Performance: a metric library HR maintains, goals set per person (from the library or written for them),
// progress check-ins, and scheduled reviews that move from scheduled to shared to acknowledged.
//
// Who sees what. HR and admins: everything. A manager: their direct reports and any review they are the
// reviewer on. An employee: their own goals, their own self-assessment, and a review's ratings once the
// reviewer shares it. IT has no performance access beyond their own items. HR notes stay with HR.
const { getStore } = require('./store');
const { newId } = require('./ids');
const { HttpError } = require('./http');
const data = require('./profile');
const people = require('./people');
const S = require('./scope');

const PK = { metrics: 'metric', goals: 'goal', reviews: 'review' };
const DIRECTIONS = ['higher', 'lower', 'meet'];
const GOAL_STATUS = ['active', 'met', 'partially_met', 'missed', 'dropped'];
const REVIEW_OPEN = ['scheduled', 'in_progress'];
const REVIEW_TERMINAL = ['closed', 'cancelled'];
const STATUS_LABEL = { scheduled: 'Scheduled', in_progress: 'In progress', shared: 'Shared with employee', acknowledged: 'Acknowledged', closed: 'Closed', cancelled: 'Cancelled' };

const cfg = () => data.performance;
const reviewType = (key) => cfg().reviewTypes.find(t => t.key === key) || null;
const scaleValues = () => cfg().ratingScale.map(x => x.value);

// ---------- metrics ----------
async function listMetrics() { return (await getStore().list('metrics', PK.metrics)).sort((a, b) => a.name.localeCompare(b.name)); }
async function getMetric(id) { return getStore().get('metrics', PK.metrics, id); }

async function saveMetric(body, caller, id) {
  const existing = id ? await getMetric(id) : null;
  if (id && !existing) throw new HttpError(404, 'Metric not found.');
  const name = S.text(body.name, 120);
  if (!name) throw new HttpError(400, 'A metric needs a name.');
  const direction = DIRECTIONS.includes(body.direction) ? body.direction : 'meet';
  const now = new Date().toISOString();
  const m = Object.assign({}, existing || { id: newId('M'), createdAt: now, createdBy: caller.upn }, {
    name, description: S.text(body.description, 2000), category: S.text(body.category, 80), unit: S.text(body.unit, 30),
    target: S.text(body.target, 60), direction, appliesTo: S.cleanAppliesTo(body.appliesTo), active: body.active !== false,
    updatedAt: now, updatedBy: caller.upn
  });
  await getStore().upsert('metrics', PK.metrics, m.id, m);
  return m;
}

// ---------- goals ----------
async function listGoals() { return getStore().list('goals', PK.goals); }
async function getGoal(id) { return getStore().get('goals', PK.goals, id); }

function canSeePerson(caller, p) { return caller.can('hr') || S.leadsPerson(caller, p) || (!!caller.personId && caller.personId === (p && p.id)); }
function canLeadPerson(caller, p) { return caller.can('hr') || S.leadsPerson(caller, p); }

function goalFields(body, metric) {
  const m = metric || {};
  const name = S.text(body.name || m.name, 160);
  if (!name) throw new HttpError(400, 'A goal needs a name.');
  const periodStart = S.isDate(body.periodStart) ? body.periodStart : '';
  const periodEnd = S.isDate(body.periodEnd) ? body.periodEnd : '';
  if (periodStart && periodEnd && periodEnd < periodStart) throw new HttpError(400, 'The period ends before it starts.');
  const weight = body.weight === '' || body.weight == null ? null : Number(body.weight);
  if (weight !== null && !(weight >= 0 && weight <= 100)) throw new HttpError(400, 'Weight must be between 0 and 100.');
  return {
    metricId: m.id || '', name, description: S.text(body.description !== undefined ? body.description : m.description, 2000),
    category: S.text(body.category !== undefined ? body.category : m.category, 80), unit: S.text(body.unit !== undefined ? body.unit : m.unit, 30),
    target: S.text(body.target !== undefined && body.target !== '' ? body.target : m.target, 60),
    direction: DIRECTIONS.includes(body.direction) ? body.direction : (m.direction || 'meet'), weight, periodStart, periodEnd
  };
}

async function createGoal(body, caller) {
  const person = await people.get(String(body.personId || ''));
  if (!person) throw new HttpError(404, 'Person not found.');
  if (!canLeadPerson(caller, person)) throw new HttpError(403, 'Only HR or the employee\'s manager can set goals.');
  const metric = body.metricId ? await getMetric(body.metricId) : null;
  if (body.metricId && !metric) throw new HttpError(400, 'Unknown metric.');
  const now = new Date().toISOString();
  const g = Object.assign({ id: newId('G'), personId: person.id, status: 'active', checkins: [], createdAt: now, createdBy: caller.upn, createdByName: caller.name, updatedAt: now }, goalFields(body, metric));
  await getStore().upsert('goals', PK.goals, g.id, g);
  return g;
}

// Apply one library metric as a goal to a group (by location, department, title, or the metric's own audience).
async function assignMetric(body, caller) {
  const metric = await getMetric(String(body.metricId || ''));
  if (!metric) throw new HttpError(404, 'Metric not found.');
  const everyone = await S.currentPeople();
  const useAudience = !!body.useAudience;
  const targets = everyone.filter(p => (useAudience ? S.appliesTo(p, metric.appliesTo) : S.matches(p, body.filter)) && canLeadPerson(caller, p));
  if (!useAudience && !(body.filter && Object.values(body.filter).some(v => (Array.isArray(v) ? v.length : v)))) throw new HttpError(400, 'Choose who the metric applies to.');
  const open = (await listGoals()).filter(g => g.metricId === metric.id && g.status === 'active');
  const created = [], skipped = [];
  for (const p of targets) {
    if (open.some(g => g.personId === p.id && (!body.periodStart || g.periodStart === body.periodStart))) { skipped.push({ personId: p.id, name: people.fullName(p), reason: 'already has this goal' }); continue; }
    created.push(await createGoal(Object.assign({}, body, { personId: p.id, name: '' }), caller));
  }
  return { created: created.length, skipped, goals: created };
}

async function updateGoal(g, body, caller) {
  const person = await people.get(g.personId);
  const lead = canLeadPerson(caller, person);
  const self = caller.personId && caller.personId === g.personId;
  if (!lead && !self) throw new HttpError(404, 'Goal not found.');
  const now = new Date().toISOString();
  if (body.checkin) {
    const value = S.text(body.checkin.value, 60), note = S.text(body.checkin.note, 1000);
    if (!value && !note) throw new HttpError(400, 'A check-in needs a value or a note.');
    g.checkins = (g.checkins || []).concat({ at: now, by: caller.upn, byName: caller.name, value, note, self: !lead });
  }
  if (lead) {
    if (body.status !== undefined) { if (!GOAL_STATUS.includes(body.status)) throw new HttpError(400, 'Unknown goal status.'); g.status = body.status; }
    if (body.fields) Object.assign(g, goalFields(Object.assign({}, g, body.fields), null), { metricId: g.metricId });
  } else if (body.status !== undefined || body.fields) throw new HttpError(403, 'Only HR or the manager can change a goal.');
  g.updatedAt = now;
  await getStore().upsert('goals', PK.goals, g.id, g);
  return g;
}

// ---------- reviews ----------
async function listReviews() { return getStore().list('reviews', PK.reviews); }
async function getReview(id) { return getStore().get('reviews', PK.reviews, id); }

function canSeeReview(caller, r, person) {
  return caller.can('hr') || r.reviewerUpn === caller.upn || S.leadsPerson(caller, person) || (!!caller.personId && caller.personId === r.personId);
}
const isReviewer = (caller, r, person) => caller.can('hr') || r.reviewerUpn === caller.upn || S.leadsPerson(caller, person);
const isSelf = (caller, r) => !!caller.personId && caller.personId === r.personId;

async function goalsForPeriod(personId, start, end) {
  return (await listGoals()).filter(g => g.personId === personId && ['active', 'met', 'partially_met', 'missed'].includes(g.status) &&
    (!start || !g.periodEnd || g.periodEnd >= start) && (!end || !g.periodStart || g.periodStart <= end));
}

function reviewerFor(person, body) {
  if (body.reviewer === 'manager' || (!body.reviewerUpn && body.reviewer !== 'specific')) {
    return person.managerUpn ? { upn: person.managerUpn.toLowerCase(), name: person.managerName || person.managerUpn } : null;
  }
  const upn = String(body.reviewerUpn || '').trim().toLowerCase();
  return upn && upn.includes('@') ? { upn, name: S.text(body.reviewerName, 120) || upn } : null;
}

async function createReview(body, caller, preloaded) {
  const person = preloaded || await people.get(String(body.personId || ''));
  if (!person) throw new HttpError(404, 'Person not found.');
  if (!canLeadPerson(caller, person)) throw new HttpError(403, 'Only HR or the employee\'s manager can schedule a review.');
  const type = reviewType(body.type);
  if (!type) throw new HttpError(400, 'Choose a review type.');
  if (!S.isDate(body.dueDate)) throw new HttpError(400, 'A review needs a due date.');
  const reviewer = reviewerFor(person, body);
  if (!reviewer) throw new HttpError(400, `${people.fullName(person)} has no manager on file. Choose a reviewer.`);
  if (person.workEmail && reviewer.upn === person.workEmail.toLowerCase()) throw new HttpError(400, 'An employee cannot be their own reviewer.');
  const meetingAt = body.meetingAt && !isNaN(Date.parse(body.meetingAt)) ? new Date(body.meetingAt).toISOString() : '';
  const periodStart = S.isDate(body.periodStart) ? body.periodStart : '';
  const periodEnd = S.isDate(body.periodEnd) ? body.periodEnd : '';
  const goals = await goalsForPeriod(person.id, periodStart, periodEnd);
  const now = new Date().toISOString();
  const r = {
    id: newId('R'), personId: person.id, personName: people.fullName(person), type: type.key, typeLabel: type.label, selfReview: type.selfReview,
    reviewerUpn: reviewer.upn, reviewerName: reviewer.name, dueDate: body.dueDate, meetingAt, meetingLocation: S.text(body.meetingLocation, 200),
    periodStart, periodEnd, status: 'scheduled',
    ratings: goals.map(g => ({ key: g.id, label: g.name, target: g.target ? `${g.target}${g.unit && g.unit !== 'yes/no' ? ' ' + g.unit : ''}` : '', actual: (g.checkins || []).length ? g.checkins[g.checkins.length - 1].value : '', rating: null, comment: '' })),
    overall: null, strengths: '', development: '', comments: '', nextSteps: '', selfAssessment: null, acknowledgment: null, hrNotes: [],
    history: [{ at: now, by: caller.upn, byName: caller.name, action: 'scheduled', note: `${type.label} due ${body.dueDate}` }],
    createdAt: now, createdBy: caller.upn, updatedAt: now, storeId: person.storeId || '', department: person.department || ''
  };
  await getStore().upsert('reviews', PK.reviews, r.id, r);
  return r;
}

// Schedule one review type for a group. Each person's manager reviews them unless a reviewer is named.
async function bulkSchedule(body, caller) {
  const type = reviewType(body.type);
  if (!type) throw new HttpError(400, 'Choose a review type.');
  const hasFilter = body.filter && Object.values(body.filter).some(v => (Array.isArray(v) ? v.length : v));
  if (!hasFilter && !body.everyone) throw new HttpError(400, 'Choose who to schedule, or confirm everyone.');
  const open = (await listReviews()).filter(r => r.type === type.key && !REVIEW_TERMINAL.includes(r.status));
  const created = [], skipped = [];
  for (const p of (await S.currentPeople()).filter(x => S.matches(x, body.filter) && canLeadPerson(caller, x))) {
    if (open.some(r => r.personId === p.id)) { skipped.push({ personId: p.id, name: people.fullName(p), reason: `already has an open ${type.label.toLowerCase()}` }); continue; }
    try { created.push(await createReview(Object.assign({}, body, { personId: p.id }), caller, p)); }
    catch (e) { skipped.push({ personId: p.id, name: people.fullName(p), reason: e.message }); }
  }
  return { created: created.length, skipped, reviews: created };
}

// Reviews the profile's cadence says are coming due (from hire dates) that nobody has scheduled yet.
async function suggestions(caller) {
  const win = cfg().suggestWindowDays;
  const today = S.today(), from = S.addDays(today, -14), to = S.addDays(today, win);
  const reviews = await listReviews();
  const out = [];
  for (const p of (await S.currentPeople()).filter(x => x.hireDate && canLeadPerson(caller, x))) {
    for (const t of cfg().reviewTypes) {
      let due = '';
      if (t.afterHireDays) due = S.addDays(p.hireDate, t.afterHireDays);
      else if (t.anniversary || t.fixedDate) {
        const md = t.fixedDate || p.hireDate.slice(5);
        for (const y of [Number(today.slice(0, 4)) - 1, Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
          const d = `${y}-${md === '02-29' ? '02-28' : md}`;
          if (d > p.hireDate && d >= from && d <= to) { due = d; break; }
        }
      }
      if (!due || due < from || due > to) continue;
      const near = reviews.some(r => r.personId === p.id && r.type === t.key && r.status !== 'cancelled' && Math.abs(Date.parse(r.dueDate) - Date.parse(due)) < 120 * 86400000);
      if (near) continue;
      out.push({ person: S.personSummary(p), type: t.key, typeLabel: t.label, dueDate: due, reason: t.afterHireDays ? `${t.afterHireDays} days after the ${p.hireDate} hire date` : t.fixedDate ? 'Firm-wide review date' : 'Work anniversary' });
    }
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

function allowedActions(r, caller, person) {
  const rev = isReviewer(caller, r, person), self = isSelf(caller, r), hr = caller.can('hr');
  const a = [];
  if (REVIEW_OPEN.includes(r.status)) {
    if (rev) a.push('save_draft', 'share', 'reschedule');
    if (self && r.selfReview && !rev) a.push('self_assess');
  }
  if (r.status === 'shared' && self) a.push('acknowledge');
  if (hr) {
    if (!REVIEW_TERMINAL.includes(r.status)) a.push('reassign', 'cancel');
    if (['shared', 'acknowledged'].includes(r.status)) a.push('reopen', 'close');
    a.push('hr_note');
  }
  return Array.from(new Set(a));
}

function cleanRatings(list, existing) {
  const allowed = scaleValues();
  const rows = Array.isArray(list) ? list.slice(0, 40) : existing;
  return rows.map((x, i) => {
    const rating = x.rating === null || x.rating === '' || x.rating === undefined ? null : Number(x.rating);
    if (rating !== null && !allowed.includes(rating)) throw new HttpError(400, 'A rating is outside the rating scale.');
    return { key: S.text(x.key, 40) || `item-${i + 1}`, label: S.text(x.label, 160), target: S.text(x.target, 80), actual: S.text(x.actual, 80), rating, comment: S.text(x.comment, 2000) };
  }).filter(x => x.label);
}

async function applyAction(r, action, body, caller) {
  const person = await people.get(r.personId);
  if (!allowedActions(r, caller, person).includes(action)) throw new HttpError(403, 'That action is not available on this review right now.');
  const now = new Date().toISOString();
  let note = '';
  switch (action) {
    case 'save_draft': case 'share': {
      if (body.ratings !== undefined) r.ratings = cleanRatings(body.ratings, r.ratings);
      if (body.overall !== undefined) {
        const o = body.overall === null || body.overall === '' ? null : Number(body.overall);
        if (o !== null && !scaleValues().includes(o)) throw new HttpError(400, 'The overall rating is outside the rating scale.');
        r.overall = o;
      }
      for (const k of ['strengths', 'development', 'comments', 'nextSteps']) if (body[k] !== undefined) r[k] = S.text(body[k], 6000);
      if (action === 'share') {
        if (r.overall === null || r.overall === undefined) throw new HttpError(400, 'Give an overall rating before sharing the review.');
        r.status = 'shared'; r.sharedAt = now; note = 'Review shared with the employee';
      } else { r.status = 'in_progress'; note = 'Draft saved'; }
      break;
    }
    case 'self_assess': {
      const text = S.text(body.text, 6000);
      if (!text) throw new HttpError(400, 'Write your self-assessment before submitting.');
      r.selfAssessment = { text, submittedAt: now }; note = 'Self-assessment submitted'; break;
    }
    case 'acknowledge':
      r.acknowledgment = { at: now, comment: S.text(body.comment, 4000), text: cfg().acknowledgmentText };
      r.status = 'acknowledged'; note = 'Acknowledged by the employee'; break;
    case 'reschedule':
      if (body.dueDate !== undefined) { if (!S.isDate(body.dueDate)) throw new HttpError(400, 'A review needs a due date.'); r.dueDate = body.dueDate; }
      if (body.meetingAt !== undefined) r.meetingAt = body.meetingAt && !isNaN(Date.parse(body.meetingAt)) ? new Date(body.meetingAt).toISOString() : '';
      if (body.meetingLocation !== undefined) r.meetingLocation = S.text(body.meetingLocation, 200);
      note = `Due ${r.dueDate}${r.meetingAt ? ', meeting ' + r.meetingAt : ''}`; break;
    case 'reassign': {
      const reviewer = reviewerFor(person || {}, Object.assign({ reviewer: 'specific' }, body));
      if (!reviewer) throw new HttpError(400, 'Choose a reviewer.');
      if (person && person.workEmail && reviewer.upn === person.workEmail.toLowerCase()) throw new HttpError(400, 'An employee cannot be their own reviewer.');
      r.reviewerUpn = reviewer.upn; r.reviewerName = reviewer.name; note = `Reviewer changed to ${reviewer.name}`; break;
    }
    case 'reopen': r.status = 'in_progress'; r.acknowledgment = null; note = S.text(body.note, 1000) || 'Reopened'; break;
    case 'close': r.status = 'closed'; r.closedAt = now; note = 'Closed'; break;
    case 'cancel': {
      note = S.text(body.note, 1000);
      if (!note) throw new HttpError(400, 'Say why the review is cancelled.');
      r.status = 'cancelled'; break;
    }
    case 'hr_note': {
      const text = S.text(body.note, 4000);
      if (!text) throw new HttpError(400, 'Write the note first.');
      r.hrNotes = (r.hrNotes || []).concat({ at: now, by: caller.upn, byName: caller.name, text });
      r.updatedAt = now; await getStore().upsert('reviews', PK.reviews, r.id, r);
      return r; // HR notes stay out of the shared history
    }
    default: throw new HttpError(400, 'Unknown action.');
  }
  r.history = (r.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action, note });
  r.updatedAt = now;
  await getStore().upsert('reviews', PK.reviews, r.id, r);
  return r;
}

// What one caller may read. The employee sees the reviewer's ratings only after the review is shared.
function viewReview(r, caller, person) {
  const v = JSON.parse(JSON.stringify(r));
  v.statusLabel = STATUS_LABEL[r.status] || r.status;
  if (!caller.can('hr')) delete v.hrNotes;
  const reviewer = isReviewer(caller, r, person);
  if (!reviewer && ['scheduled', 'in_progress'].includes(r.status)) {
    v.ratings = []; v.overall = null; v.strengths = ''; v.development = ''; v.comments = ''; v.nextSteps = '';
  }
  v.canEdit = reviewer && REVIEW_OPEN.includes(r.status);
  return v;
}
function summarizeReview(r) {
  return { id: r.id, personId: r.personId, personName: r.personName, type: r.type, typeLabel: r.typeLabel, reviewerUpn: r.reviewerUpn, reviewerName: r.reviewerName, dueDate: r.dueDate, meetingAt: r.meetingAt, status: r.status, statusLabel: STATUS_LABEL[r.status] || r.status, storeId: r.storeId, department: r.department, selfReview: !!r.selfReview, selfSubmitted: !!r.selfAssessment, updatedAt: r.updatedAt };
}

module.exports = {
  PK, GOAL_STATUS, STATUS_LABEL, REVIEW_TERMINAL, listMetrics, getMetric, saveMetric, listGoals, getGoal, createGoal, assignMetric, updateGoal,
  listReviews, getReview, createReview, bulkSchedule, suggestions, allowedActions, applyAction, viewReview, summarizeReview,
  canSeePerson, canLeadPerson, canSeeReview, isReviewer
};
