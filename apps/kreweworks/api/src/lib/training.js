'use strict';
// Training: a course catalog, scheduled sessions on a calendar, assignments to people with due dates, and
// completion collection. An employee can report their own completion (with a certificate or other proof);
// when the profile requires verification it stays pending until HR or a manager verifies it. Completing a
// recurring course assigns the next round automatically.
const { getStore } = require('./store');
const { newId } = require('./ids');
const { HttpError } = require('./http');
const data = require('./profile');
const people = require('./people');
const S = require('./scope');

const PK = { courses: 'course', sessions: 'session', assignments: 'assignment' };
const ASSIGNMENT_STATUS = { assigned: 'Assigned', pending_verification: 'Completed, awaiting verification', completed: 'Completed', waived: 'Waived', cancelled: 'Cancelled' };
const OPEN = ['assigned', 'pending_verification'];
const EVIDENCE_TYPES = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/msword': 'doc' };

const cfg = () => data.training;

// ---------- courses ----------
async function listCourses() { return (await getStore().list('courses', PK.courses)).sort((a, b) => a.title.localeCompare(b.title)); }
async function getCourse(id) { return getStore().get('courses', PK.courses, id); }

async function saveCourse(body, caller, id) {
  const existing = id ? await getCourse(id) : null;
  if (id && !existing) throw new HttpError(404, 'Course not found.');
  const title = S.text(body.title, 160);
  if (!title) throw new HttpError(400, 'A course needs a title.');
  const url = S.text(body.url, 500);
  if (url && !/^https:\/\//i.test(url)) throw new HttpError(400, 'Links must start with https://');
  const num = (v, max) => { const n = Number(v); return v === '' || v == null || !Number.isFinite(n) || n < 0 ? 0 : Math.min(n, max); };
  const now = new Date().toISOString();
  const c = Object.assign({}, existing || { id: newId('C'), createdAt: now, createdBy: caller.upn }, {
    title, description: S.text(body.description, 4000), category: S.text(body.category, 80), format: S.text(body.format, 60), url,
    provider: S.text(body.provider, 120), durationMinutes: Math.round(num(body.durationMinutes, 100000)), credits: Math.round(num(body.credits, 1000) * 100) / 100,
    recurrenceMonths: Math.round(num(body.recurrenceMonths, 120)), dueWithinDays: Math.round(num(body.dueWithinDays, 3650)),
    requiredFor: S.cleanAppliesTo(body.requiredFor), active: body.active !== false, updatedAt: now, updatedBy: caller.upn
  });
  await getStore().upsert('courses', PK.courses, c.id, c);
  return c;
}

// ---------- sessions (the calendar) ----------
async function listSessions() { return (await getStore().list('sessions', PK.sessions)).sort((a, b) => a.start.localeCompare(b.start)); }
async function getSession(id) { return getStore().get('sessions', PK.sessions, id); }

async function saveSession(body, caller, id) {
  const existing = id ? await getSession(id) : null;
  if (id && !existing) throw new HttpError(404, 'Session not found.');
  const course = await getCourse(String(body.courseId || (existing && existing.courseId) || ''));
  if (!course) throw new HttpError(400, 'Choose a course for the session.');
  const start = Date.parse(body.start), end = body.end ? Date.parse(body.end) : NaN;
  if (isNaN(start)) throw new HttpError(400, 'A session needs a start date and time.');
  const endIso = !isNaN(end) ? new Date(end).toISOString() : new Date(start + (course.durationMinutes || 60) * 60000).toISOString();
  if (Date.parse(endIso) <= start) throw new HttpError(400, 'The session ends before it starts.');
  const joinUrl = S.text(body.joinUrl, 500);
  if (joinUrl && !/^https:\/\//i.test(joinUrl)) throw new HttpError(400, 'Links must start with https://');
  const now = new Date().toISOString();
  const s = Object.assign({}, existing || { id: newId('S'), createdAt: now, createdBy: caller.upn }, {
    courseId: course.id, title: S.text(body.title, 160) || course.title, start: new Date(start).toISOString(), end: endIso,
    location: S.text(body.location, 200), joinUrl, instructor: S.text(body.instructor, 120), capacity: Math.max(0, parseInt(body.capacity, 10) || 0),
    storeId: S.text(body.storeId, 60), notes: S.text(body.notes, 2000), cancelled: !!body.cancelled, updatedAt: now, updatedBy: caller.upn
  });
  await getStore().upsert('sessions', PK.sessions, s.id, s);
  return s;
}

// ---------- assignments ----------
async function listAssignments() { return getStore().list('assignments', PK.assignments); }
async function getAssignment(id) { return getStore().get('assignments', PK.assignments, id); }

function overdue(a) { return a.status === 'assigned' && a.dueDate && a.dueDate < S.today(); }
function displayStatus(a) { return overdue(a) ? 'overdue' : a.status; }

async function createAssignment(person, course, body, caller, session) {
  const dueDate = S.isDate(body.dueDate) ? body.dueDate : (session ? session.start.slice(0, 10) : (course.dueWithinDays ? S.addDays(S.today(), course.dueWithinDays) : ''));
  const now = new Date().toISOString();
  const a = {
    id: newId('A'), personId: person.id, personName: people.fullName(person), courseId: course.id, courseTitle: course.title, sessionId: session ? session.id : '',
    dueDate, status: 'assigned', credits: course.credits || 0, assignedAt: now, assignedBy: caller.upn, assignedByName: caller.name, note: S.text(body.note, 1000),
    storeId: person.storeId || '', department: person.department || '', managerUpn: (person.managerUpn || '').toLowerCase(),
    completedOn: '', completedAt: '', reportedBy: '', evidence: null, verifiedBy: '', verifiedAt: '', history: [{ at: now, by: caller.upn, byName: caller.name, action: 'assigned', note: dueDate ? `Due ${dueDate}` : '' }]
  };
  await getStore().upsert('assignments', PK.assignments, a.id, a);
  return a;
}

// Assign a course to people: named people, a group filter, or everyone the course is required for.
async function assign(body, caller) {
  const course = await getCourse(String(body.courseId || ''));
  if (!course) throw new HttpError(404, 'Course not found.');
  const session = body.sessionId ? await getSession(body.sessionId) : null;
  if (body.sessionId && (!session || session.courseId !== course.id)) throw new HttpError(400, 'That session is not for this course.');
  const hasFilter = body.filter && Object.values(body.filter).some(v => (Array.isArray(v) ? v.length : v));
  if (!hasFilter && !body.required && !body.everyone) throw new HttpError(400, 'Choose who to assign the course to.');
  const everyone = await S.currentPeople();
  const targets = everyone.filter(p => (body.required ? S.appliesTo(p, course.requiredFor) : S.matches(p, body.filter)) && S.managesForTraining(caller, p));
  const open = (await listAssignments()).filter(a => a.courseId === course.id && OPEN.includes(a.status));
  const created = [], skipped = [];
  for (const p of targets) {
    if (open.some(a => a.personId === p.id)) { skipped.push({ personId: p.id, name: people.fullName(p), reason: 'already assigned' }); continue; }
    created.push(await createAssignment(p, course, body, caller, session));
  }
  return { created: created.length, skipped, assignments: created };
}

function canSeeAssignment(caller, a, person) { return (!!caller.personId && caller.personId === a.personId) || S.managesForTraining(caller, person || { storeId: a.storeId, managerUpn: a.managerUpn }); }
function canManageAssignment(caller, a, person) { return S.managesForTraining(caller, person || { storeId: a.storeId, managerUpn: a.managerUpn }); }

function cleanEvidence(e, max) {
  if (!e) return null;
  const name = String(e.name || '').replace(/[^A-Za-z0-9._ ()-]/g, '_').slice(0, 120);
  const type = String(e.contentType || '').toLowerCase();
  if (!name || !e.dataBase64) throw new HttpError(400, 'The proof of completion file is missing.');
  if (!EVIDENCE_TYPES[type]) throw new HttpError(415, 'Proof of completion must be a PDF, image or Word document.');
  const buf = Buffer.from(String(e.dataBase64), 'base64');
  if (!buf.length || buf.length > max) throw new HttpError(413, `The file must be under ${Math.round(max / 1048576)} MB.`);
  return { name, contentType: type, buf };
}

// Record a completion. The employee themself, HR, or a manager in scope. A self-report needs verification
// when the profile says so; a manager or HR recording it is verified at once.
async function complete(a, body, caller) {
  const person = await people.get(a.personId);
  const manager = canManageAssignment(caller, a, person);
  const self = !!caller.personId && caller.personId === a.personId;
  if (!manager && !self) throw new HttpError(404, 'Assignment not found.');
  if (!OPEN.includes(a.status) && !(manager && a.status === 'completed')) throw new HttpError(409, 'This assignment is already closed.');
  const completedOn = S.isDate(body.completedOn) ? body.completedOn : S.today();
  if (completedOn > S.today()) throw new HttpError(400, 'The completion date cannot be in the future.');
  const ev = cleanEvidence(body.evidence, cfg().maxEvidenceBytes);
  const now = new Date().toISOString();
  if (ev) {
    const blob = `training/${a.id}/${Date.now()}-${ev.name}`;
    await getStore().putBlob(blob, ev.buf, ev.contentType);
    if (a.evidence && a.evidence.blob) await getStore().deleteBlob(a.evidence.blob).catch(() => {});
    a.evidence = { blob, name: ev.name, contentType: ev.contentType, size: ev.buf.length, uploadedBy: caller.upn, uploadedAt: now };
  }
  a.completedOn = completedOn; a.completedAt = now; a.reportedBy = caller.upn;
  if (body.credits !== undefined && body.credits !== '' && manager) { const c = Number(body.credits); if (Number.isFinite(c) && c >= 0) a.credits = c; }
  a.completionNote = S.text(body.note, 1000);
  const verified = manager || !cfg().requireVerification;
  a.status = verified ? 'completed' : 'pending_verification';
  if (verified) { a.verifiedBy = caller.upn; a.verifiedAt = now; }
  a.history = (a.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action: self && !manager ? 'self_reported' : 'completed', note: `Completed ${completedOn}${ev ? ', proof attached' : ''}` });
  await getStore().upsert('assignments', PK.assignments, a.id, a);
  const next = a.status === 'completed' ? await scheduleRecurrence(a, caller) : null;
  return { assignment: a, next };
}

async function scheduleRecurrence(a, caller) {
  const course = await getCourse(a.courseId);
  if (!course || !course.recurrenceMonths || !course.active) return null;
  const open = (await listAssignments()).some(x => x.courseId === course.id && x.personId === a.personId && OPEN.includes(x.status));
  const person = await people.get(a.personId);
  if (open || !person || !S.CURRENT.includes(person.status)) return null;
  return createAssignment(person, course, { dueDate: S.addMonths(a.completedOn, course.recurrenceMonths), note: `Renewal of ${a.id}` }, { upn: caller.upn, name: caller.name }, null);
}

async function manage(a, action, body, caller) {
  const person = await people.get(a.personId);
  if (!canManageAssignment(caller, a, person)) throw new HttpError(403, 'Only HR or a manager can change this assignment.');
  const now = new Date().toISOString();
  let note = S.text(body.note, 1000);
  let next = null;
  switch (action) {
    case 'verify':
      if (a.status !== 'pending_verification') throw new HttpError(409, 'Only a reported completion can be verified.');
      a.status = 'completed'; a.verifiedBy = caller.upn; a.verifiedAt = now; note = note || 'Completion verified';
      break;
    case 'reject':
      if (a.status !== 'pending_verification') throw new HttpError(409, 'Only a reported completion can be sent back.');
      if (!note) throw new HttpError(400, 'Say what is missing so the employee can fix it.');
      a.status = 'assigned'; a.completedOn = ''; a.completedAt = '';
      break;
    case 'waive':
      if (!OPEN.includes(a.status)) throw new HttpError(409, 'This assignment is already closed.');
      if (!note) throw new HttpError(400, 'Say why the course is waived.');
      a.status = 'waived';
      break;
    case 'cancel':
      if (!OPEN.includes(a.status)) throw new HttpError(409, 'This assignment is already closed.');
      a.status = 'cancelled'; note = note || 'Assignment cancelled';
      break;
    case 'reopen':
      if (OPEN.includes(a.status)) throw new HttpError(409, 'This assignment is already open.');
      a.status = 'assigned'; a.verifiedBy = ''; a.verifiedAt = ''; note = note || 'Reopened';
      break;
    case 'due':
      if (!S.isDate(body.dueDate)) throw new HttpError(400, 'Choose a due date.');
      a.dueDate = body.dueDate; note = `Due date changed to ${body.dueDate}`;
      break;
    default: throw new HttpError(400, 'Unknown action.');
  }
  a.history = (a.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action, note });
  await getStore().upsert('assignments', PK.assignments, a.id, a);
  if (action === 'verify') next = await scheduleRecurrence(a, caller);
  return { assignment: a, next };
}

function viewAssignment(a) {
  const v = Object.assign({}, a, { displayStatus: displayStatus(a), statusLabel: overdue(a) ? 'Overdue' : (ASSIGNMENT_STATUS[a.status] || a.status) });
  if (v.evidence) v.evidence = { name: a.evidence.name, contentType: a.evidence.contentType, size: a.evidence.size, uploadedAt: a.evidence.uploadedAt };
  return v;
}

module.exports = {
  PK, ASSIGNMENT_STATUS, OPEN, listCourses, getCourse, saveCourse, listSessions, getSession, saveSession,
  listAssignments, getAssignment, assign, complete, manage, viewAssignment, canSeeAssignment, canManageAssignment, overdue, displayStatus
};
