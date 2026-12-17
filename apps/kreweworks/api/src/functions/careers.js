'use strict';
// Careers routes. /api/careers/* is public (the resume drop); /api/applicants/* and /api/postings/* are HR's.
// Every route answers 404 unless the profile turns features.careers on.
const { app } = require('@azure/functions');
const { route, ok, created, readJson, HttpError } = require('../lib/http');
const careers = require('../lib/careers');
const people = require('../lib/people');
const notify = require('../lib/notify');
const config = require('../lib/config');
const data = require('../lib/profile');
const S = require('../lib/scope');
const { getStore } = require('../lib/store');

const gate = (handler, opts) => route(async (request, context, caller) => { S.requireFeature('careers'); return handler(request, context, caller); }, opts);
const HR = { roles: ['hr'] };

// ---------- public ----------
app.http('careers-info', { methods: ['GET'], authLevel: 'anonymous', route: 'careers/info', handler: gate(async () => ok(careers.publicInfo(await careers.listPostings())), { anonymous: true }) });

app.http('careers-apply', { methods: ['POST'], authLevel: 'anonymous', route: 'careers/apply', handler: gate(async (request, context) => {
  const body = await readJson(request);
  const res = await careers.submit(body, { ip: request.headers.get('x-forwarded-for') || request.headers.get('x-client-ip') || '' });
  if (res.candidate) {
    const c = res.candidate;
    const to = data.careers.notify.length ? data.careers.notify : [config.mail.hr];
    // Name and position only: the resume itself stays in the portal.
    await notify.simple({ to, subject: `New resume: ${c.firstName} ${c.lastName}, ${c.positionTitle}`, title: 'New resume received',
      body: `<p><b>${notify.esc(`${c.firstName} ${c.lastName}`)}</b> sent a resume through the careers page for <b>${notify.esc(c.positionTitle)}</b>. It is in screening until it passes the malware scan; then you can release it to your applicants.</p>`, path: '#/applicants?tab=screening', linkLabel: 'Open screening' }, context);
  }
  return created({ accepted: true, message: 'Thank you. We received your resume and will be in touch if there is a fit.' });
}, { anonymous: true }) });

// ---------- HR: postings ----------
app.http('postings-list', { methods: ['GET'], authLevel: 'anonymous', route: 'postings', handler: gate(async () => ok({ value: await careers.listPostings(), publicUrl: `${config.baseUrl}/careers` }), HR) });
app.http('postings-create', { methods: ['POST'], authLevel: 'anonymous', route: 'postings', handler: gate(async (request, context, caller) => created({ posting: await careers.savePosting(await readJson(request), caller) }), HR) });
app.http('postings-update', { methods: ['PUT'], authLevel: 'anonymous', route: 'postings/{id}', handler: gate(async (request, context, caller) => ok({ posting: await careers.savePosting(await readJson(request), caller, request.params.id) }), HR) });

// ---------- HR: applicants ----------
// Retention runs at most once a day, the first time HR opens the applicant list.
async function purgeDaily(context) {
  const key = 'careers-purge';
  const last = await getStore().get('settings', 'settings', key);
  if (last && last.day === S.today()) return;
  const r = await careers.purgeExpired();
  const i = await careers.purgeIntake();
  await getStore().upsert('settings', 'settings', key, { day: S.today(), purged: r.purged, intakePurged: i.purged, at: new Date().toISOString() });
  if ((r.purged || i.purged) && context) context.log(`careers retention: removed ${r.purged} applicant(s) and ${i.purged} unreleased submission(s)`);
}

// ---------- HR: screening (the walled-off intake) ----------
// Metadata only. There is deliberately no route that serves a file while it is in screening.
app.http('screening-list', { methods: ['GET'], authLevel: 'anonymous', route: 'screening', handler: gate(async (request, context) => {
  await purgeDaily(context).catch(e => context.warn && context.warn('careers purge failed: ' + e.message));
  const r = await careers.listIntake();
  return ok({ available: r.available, count: r.value.length, value: r.value.map(careers.intakeSummary), states: careers.SCREEN, retentionDays: data.careers.intakeRetentionDays });
}, HR) });

app.http('screening-release', { methods: ['POST'], authLevel: 'anonymous', route: 'screening/{id}/release', handler: gate(async (request, context, caller) => {
  const c = await careers.release(request.params.id, caller);
  return ok({ applicantId: c.id, next: `#/applicants/${encodeURIComponent(c.id)}` });
}, HR) });

app.http('screening-discard', { methods: ['DELETE'], authLevel: 'anonymous', route: 'screening/{id}', handler: gate(async (request) => {
  await careers.discard(request.params.id);
  return ok({ removed: true });
}, HR) });

app.http('applicants-list', { methods: ['GET'], authLevel: 'anonymous', route: 'applicants', handler: gate(async (request, context) => {
  await purgeDaily(context).catch(e => context.warn && context.warn('careers purge failed: ' + e.message));
  const status = request.query.get('status') || 'open';
  const q = String(request.query.get('q') || '').toLowerCase();
  let rows = await careers.listCandidates();
  if (status === 'open') rows = rows.filter(c => !careers.CLOSED.includes(c.status));
  else if (status !== 'all') rows = rows.filter(c => c.status === status);
  if (request.query.get('postingId')) rows = rows.filter(c => c.postingId === request.query.get('postingId'));
  if (q) rows = rows.filter(c => `${c.firstName} ${c.lastName} ${c.email} ${c.positionTitle}`.toLowerCase().includes(q));
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok({ count: rows.length, value: rows.map(careers.summarize), statuses: careers.STATUS, retentionDays: data.careers.retentionDays });
}, HR) });

async function load(id) { const c = await careers.getCandidate(id); if (!c) throw new HttpError(404, 'Applicant not found.'); return c; }

app.http('applicants-get', { methods: ['GET'], authLevel: 'anonymous', route: 'applicants/{id}', handler: gate(async (request) => {
  const c = await load(request.params.id);
  const others = (await careers.listCandidates()).filter(x => x.id !== c.id && x.email === c.email).map(careers.summarize);
  const matches = (await people.findDuplicates({ firstName: c.firstName, lastName: c.lastName, mobile: c.phone, personalEmail: c.email })).map(h => ({ reasons: h.reasons, id: h.person.id, name: people.fullName(h.person), status: h.person.status, rehireEligible: h.person.rehireEligible || '' }));
  return ok({ applicant: careers.view(c), otherApplications: others, peopleMatches: matches, statuses: careers.STATUS, postings: (await careers.listPostings()).map(p => ({ id: p.id, title: p.title, open: p.open })) });
}, HR) });

app.http('applicants-update', { methods: ['PATCH'], authLevel: 'anonymous', route: 'applicants/{id}', handler: gate(async (request, context, caller) => ok({ applicant: careers.view(await careers.update(await load(request.params.id), await readJson(request), caller)) }), HR) });

app.http('applicants-resume', { methods: ['GET'], authLevel: 'anonymous', route: 'applicants/{id}/resume', handler: gate(async (request) => {
  const c = await load(request.params.id);
  const blob = c.resume ? await getStore().getBlob(c.resume.blob) : null;
  if (!blob) throw new HttpError(404, 'The resume file is missing.');
  // Always a download, never rendered inline: the file came from the public internet.
  return { status: 200, body: blob.data, headers: { 'Content-Type': c.resume.contentType, 'Content-Disposition': `attachment; filename="${c.resume.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } };
}, HR) });

// Make the people record and hand back where to start the hire request.
app.http('applicants-hire', { methods: ['POST'], authLevel: 'anonymous', route: 'applicants/{id}/hire', handler: gate(async (request, context, caller) => {
  const c = await load(request.params.id);
  const p = await careers.toPerson(c, caller);
  return ok({ personId: p.id, next: `#/hire/new?person=${encodeURIComponent(p.id)}` });
}, HR) });

app.http('applicants-delete', { methods: ['DELETE'], authLevel: 'anonymous', route: 'applicants/{id}', handler: gate(async (request) => {
  await careers.remove(await load(request.params.id));
  return ok({ removed: true });
}, HR) });
