'use strict';
// Careers: a public page where anyone can send a resume, with or without an invitation, for an open
// posting or as a general application. HR reviews the applicant pool in the portal and can turn an
// applicant into a hire request, which then follows the ordinary hire workflow.
//
// The intake is anonymous, so it is defensive: an allow list of file types checked by content, not just
// by name; a size cap; a honeypot field; a per-source hourly cap and a daily cap; the source address is
// kept only as a salted hash. Applicants not hired are deleted after the profile's retention period.
const crypto = require('crypto');
const { getStore } = require('./store');
const { newId } = require('./ids');
const { HttpError } = require('./http');
const data = require('./profile');
const people = require('./people');
const S = require('./scope');

const PK = { postings: 'posting', candidates: 'candidate' };
const STATUS = { new: 'New', reviewing: 'Reviewing', interview: 'Interview', hold: 'On hold', offer: 'Offer', hired: 'Moved to hire', declined: 'Not selected', withdrawn: 'Withdrawn' };
const CLOSED = ['hired', 'declined', 'withdrawn'];

const cfg = () => data.careers;

// ---------- postings ----------
async function listPostings() { return (await getStore().list('postings', PK.postings)).sort((a, b) => a.title.localeCompare(b.title)); }
async function getPosting(id) { return getStore().get('postings', PK.postings, id); }

async function savePosting(body, caller, id) {
  const existing = id ? await getPosting(id) : null;
  if (id && !existing) throw new HttpError(404, 'Posting not found.');
  const title = S.text(body.title, 160);
  if (!title) throw new HttpError(400, 'A posting needs a title.');
  if (body.storeId && !people.storeById(body.storeId)) throw new HttpError(400, `Unknown ${data.vocab.location.toLowerCase()}.`);
  const now = new Date().toISOString();
  const p = Object.assign({}, existing || { id: newId('JP'), createdAt: now, createdBy: caller.upn }, {
    title, department: S.text(body.department, 80), storeId: S.text(body.storeId, 60), employmentType: S.text(body.employmentType, 60),
    description: S.text(body.description, 8000), open: body.open !== false, updatedAt: now, updatedBy: caller.upn
  });
  await getStore().upsert('postings', PK.postings, p.id, p);
  return p;
}

// ---------- public intake ----------
function publicInfo(postings) {
  const c = cfg();
  return {
    client: { name: data.client.name }, branding: { logo: data.branding.logo, primary: data.branding.primary, primaryDark: data.branding.primaryDark, accent: data.branding.accent },
    title: c.title, intro: c.intro, consent: c.consent, eeo: c.eeo, maxBytes: c.maxBytes, askLocation: c.askLocation,
    locationLabel: data.vocab.location, locations: c.askLocation ? data.stores.map(s => ({ id: s.id, name: s.name })) : [],
    postings: postings.filter(p => p.open).map(p => ({ id: p.id, title: p.title, department: p.department, location: (people.storeById(p.storeId) || {}).name || '', employmentType: p.employmentType, description: p.description }))
  };
}

// Recognize the resume by its bytes. The name must agree with what the bytes are.
function sniff(buf, name) {
  const ext = (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const head = buf.subarray(0, 8);
  if (head.subarray(0, 5).toString('latin1') === '%PDF-' && ext === 'pdf') return 'application/pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04 && ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (head.toString('hex') === 'd0cf11e0a1b11ae1' && ext === 'doc') return 'application/msword';
  if (head.subarray(0, 5).toString('latin1') === '{\\rtf' && ext === 'rtf') return 'application/rtf';
  if (ext === 'txt' && !buf.includes(0)) return 'text/plain';
  return '';
}

function sourceHash(ip) {
  const salt = process.env.PORTAL_PII_KEY || process.env.PORTAL_SERVICE_KEY || data.client.slug;
  return crypto.createHash('sha256').update(`${salt}|${String(ip || '').split(',')[0].trim()}`).digest('hex').slice(0, 24);
}

// Counters live in the settings table: one row per source per hour, one row per day.
async function rateCheck(hash) {
  const store = getStore();
  const hour = new Date().toISOString().slice(0, 13).replace(/[-T]/g, '');
  const day = hour.slice(0, 8);
  const keys = [[`careers-src-${hash}-${hour}`, cfg().perSourceHourlyLimit, 'Too many submissions from this connection. Please try again later.'], [`careers-day-${day}`, cfg().dailyLimit, 'We are receiving a very high number of submissions. Please try again tomorrow.']];
  const rows = [];
  for (const [key, limit, msg] of keys) {
    const row = (await store.get('settings', 'settings', key)) || { count: 0 };
    if (row.count >= limit) throw new HttpError(429, msg);
    rows.push([key, row]);
  }
  for (const [key, row] of rows) await store.upsert('settings', 'settings', key, { count: (row.count || 0) + 1, at: new Date().toISOString() });
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function submit(body, meta) {
  // Honeypot: a field people never see. Answer as if accepted so a bot learns nothing.
  if (body.website) return { accepted: true, id: '' };
  const firstName = S.text(body.firstName, 80), lastName = S.text(body.lastName, 80);
  const email = S.text(body.email, 200).toLowerCase();
  if (!firstName || !lastName) throw new HttpError(400, 'Please enter your first and last name.');
  if (!EMAIL.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (body.consent !== true) throw new HttpError(400, 'Please confirm the statement at the bottom of the form.');
  const linkedIn = S.text(body.linkedIn, 300);
  if (linkedIn && !/^https:\/\//i.test(linkedIn)) throw new HttpError(400, 'Profile links must start with https://');
  let posting = null;
  if (body.postingId && body.postingId !== 'general') {
    posting = await getPosting(String(body.postingId));
    if (!posting || !posting.open) throw new HttpError(400, 'That position is no longer open. Choose another or send a general application.');
  }
  const r = body.resume || {};
  const rname = String(r.name || '').replace(/[^A-Za-z0-9._ ()-]/g, '_').slice(0, 120);
  if (!rname || !r.dataBase64) throw new HttpError(400, 'Please attach your resume.');
  const buf = Buffer.from(String(r.dataBase64), 'base64');
  if (!buf.length || buf.length > cfg().maxBytes) throw new HttpError(413, `Your resume must be under ${Math.round(cfg().maxBytes / 1048576)} MB.`);
  const contentType = sniff(buf, rname);
  if (!contentType) throw new HttpError(415, 'Please send your resume as a PDF, Word document, RTF or plain text file.');
  const hash = sourceHash(meta && meta.ip);
  await rateCheck(hash);
  const id = newId('AP');
  const blob = `careers/${id}/${rname}`;
  await getStore().putBlob(blob, buf, contentType);
  const now = new Date().toISOString();
  const storeId = cfg().askLocation && body.storeId && people.storeById(body.storeId) ? body.storeId : (posting ? posting.storeId : '');
  const c = {
    id, firstName, lastName, email, phone: people.normMobile(body.phone), linkedIn,
    postingId: posting ? posting.id : 'general', positionTitle: posting ? posting.title : S.text(body.positionInterest, 160) || 'General application',
    department: posting ? posting.department : '', storeId, message: S.text(body.message, 4000),
    resume: { blob, name: rname, contentType, size: buf.length }, source: 'careers_page', status: 'new',
    notes: [], history: [{ at: now, by: 'candidate', byName: 'Applicant', action: 'submitted', note: 'Submitted on the careers page' }],
    consentAt: now, consentText: cfg().consent, sourceHash: hash, createdAt: now, updatedAt: now
  };
  await getStore().upsert('candidates', PK.candidates, c.id, c);
  return { accepted: true, id, candidate: c };
}

// ---------- HR review ----------
async function listCandidates() { return getStore().list('candidates', PK.candidates); }
async function getCandidate(id) { return getStore().get('candidates', PK.candidates, id); }

function summarize(c) {
  return { id: c.id, name: `${c.firstName} ${c.lastName}`, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone, positionTitle: c.positionTitle, postingId: c.postingId, department: c.department, storeId: c.storeId, status: c.status, statusLabel: STATUS[c.status] || c.status, createdAt: c.createdAt, updatedAt: c.updatedAt, personId: c.personId || '', rating: c.rating || null };
}
function view(c) {
  const v = Object.assign({}, c, { statusLabel: STATUS[c.status] || c.status });
  delete v.sourceHash;
  v.resume = c.resume ? { name: c.resume.name, contentType: c.resume.contentType, size: c.resume.size } : null;
  return v;
}

async function update(c, body, caller) {
  const now = new Date().toISOString();
  const notes = [];
  if (body.status !== undefined && body.status !== c.status) {
    if (!STATUS[body.status] || body.status === 'hired') throw new HttpError(400, 'Unknown status.');
    notes.push(`Status: ${STATUS[c.status]} to ${STATUS[body.status]}`);
    c.status = body.status;
  }
  if (body.rating !== undefined) { const n = body.rating === null || body.rating === '' ? null : Number(body.rating); if (n !== null && !(n >= 1 && n <= 5)) throw new HttpError(400, 'Rating is 1 to 5.'); c.rating = n; }
  if (body.postingId !== undefined) {
    const p = body.postingId === 'general' ? null : await getPosting(String(body.postingId));
    if (body.postingId !== 'general' && !p) throw new HttpError(400, 'Unknown posting.');
    c.postingId = p ? p.id : 'general'; c.positionTitle = p ? p.title : 'General application'; c.department = p ? p.department : c.department;
    notes.push(`Considered for ${c.positionTitle}`);
  }
  if (body.note) c.notes = (c.notes || []).concat({ at: now, by: caller.upn, byName: caller.name, text: S.text(body.note, 4000) });
  if (notes.length) c.history = (c.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action: 'updated', note: notes.join('; ') });
  c.updatedAt = now;
  await getStore().upsert('candidates', PK.candidates, c.id, c);
  return c;
}

// Make (or reuse) the people record so HR can open the ordinary hire form prefilled for this applicant.
async function toPerson(c, caller) {
  if (c.personId) { const existing = await people.get(c.personId); if (existing) return existing; }
  const p = await people.create({ firstName: c.firstName, lastName: c.lastName, personalEmail: c.email, mobile: c.phone, storeId: c.storeId, department: c.department, title: c.positionTitle === 'General application' ? '' : c.positionTitle, status: 'applicant', notes: `From the careers page (${c.id}).` }, caller);
  const now = new Date().toISOString();
  c.personId = p.id; c.status = 'hired'; c.updatedAt = now;
  c.history = (c.history || []).concat({ at: now, by: caller.upn, byName: caller.name, action: 'moved_to_hire', note: `People record ${p.id}` });
  await getStore().upsert('candidates', PK.candidates, c.id, c);
  return p;
}

async function remove(c) {
  if (c.resume && c.resume.blob) await getStore().deleteBlob(c.resume.blob).catch(() => {});
  await getStore().remove('candidates', PK.candidates, c.id);
}

// Delete applicants past retention who were never moved to hire. Returns the count, never names.
async function purgeExpired() {
  const days = cfg().retentionDays;
  if (!days) return { purged: 0 };
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  let purged = 0;
  for (const c of await listCandidates()) if (c.status !== 'hired' && (c.updatedAt || c.createdAt) < cutoff) { await remove(c); purged++; }
  return { purged };
}

module.exports = { PK, STATUS, CLOSED, listPostings, getPosting, savePosting, publicInfo, submit, sniff, listCandidates, getCandidate, summarize, view, update, toPerson, remove, purgeExpired };
