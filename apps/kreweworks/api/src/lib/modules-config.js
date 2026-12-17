'use strict';
// Defaults for the optional modules' profile sections. Every key is optional in a profile.
const str = (v, d) => (v === undefined || v === null ? d : String(v));
const arr = (v) => (Array.isArray(v) ? v : []);
const slug = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_');

const DEFAULT_REVIEW_TYPES = [
  { key: 'ninety_day', label: '90-day review', afterHireDays: 90, selfReview: false },
  { key: 'mid_year', label: 'Mid-year check-in', selfReview: true },
  { key: 'annual', label: 'Annual review', anniversary: true, selfReview: true }
];
const DEFAULT_SCALE = [
  { value: 1, label: 'Does not meet expectations' },
  { value: 2, label: 'Partially meets expectations' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Far exceeds expectations' }
];

function performance(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const types = (arr(r.reviewTypes).length ? r.reviewTypes : DEFAULT_REVIEW_TYPES).filter(t => t && t.key).map(t => ({
    key: slug(t.key), label: str(t.label, t.key), selfReview: !!t.selfReview,
    afterHireDays: Number(t.afterHireDays) > 0 ? Math.round(Number(t.afterHireDays)) : 0, anniversary: !!t.anniversary
  }));
  const scale = (arr(r.ratingScale).length ? r.ratingScale : DEFAULT_SCALE).filter(x => x && Number.isFinite(Number(x.value))).map(x => ({ value: Number(x.value), label: str(x.label, String(x.value)) }));
  return {
    reviewTypes: types, ratingScale: scale,
    metricCategories: arr(r.metricCategories).map(String),
    units: arr(r.units).length ? r.units.map(String) : ['%', 'count', 'hours', '$', 'rating', 'yes/no'],
    // Look-ahead window for "reviews coming due" suggestions from hire dates.
    suggestWindowDays: Number(r.suggestWindowDays) > 0 ? Number(r.suggestWindowDays) : 45,
    acknowledgmentText: str(r.acknowledgmentText, 'My acknowledgment confirms I received and discussed this review. It does not mean I agree with it.')
  };
}

function training(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    // What a course's credit is called (for example "CLE hours"). Empty hides credits.
    creditLabel: str(r.creditLabel, ''),
    categories: arr(r.categories).map(String),
    formats: arr(r.formats).length ? r.formats.map(String) : ['In person', 'Live online', 'Recorded video', 'Reading', 'External provider'],
    // When true, a completion the employee reports stays "pending" until HR or a manager verifies it.
    requireVerification: r.requireVerification !== false,
    notifyOnAssign: !!r.notifyOnAssign,
    maxEvidenceBytes: Number(r.maxEvidenceBytes) > 0 ? Number(r.maxEvidenceBytes) : 8 * 1024 * 1024
  };
}

function careers(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    title: str(r.title, 'Careers'),
    intro: str(r.intro, 'Interested in joining us? Send your resume. We review every submission and will reach out if there is a fit.'),
    consent: str(r.consent, 'I confirm the information I submit is accurate and agree that it may be used to consider me for employment.'),
    eeo: str(r.eeo, ''),
    // Who hears about a new resume. Defaults to the profile's HR mailbox.
    notify: arr(r.notify).map(String).filter(e => /@/.test(e)),
    maxBytes: Number(r.maxBytes) > 0 ? Number(r.maxBytes) : 5 * 1024 * 1024,
    dailyLimit: Number(r.dailyLimit) > 0 ? Number(r.dailyLimit) : 100,
    perSourceHourlyLimit: Number(r.perSourceHourlyLimit) > 0 ? Number(r.perSourceHourlyLimit) : 5,
    // Applicants not hired are deleted (resume included) after this many days. 0 keeps them until HR deletes them.
    retentionDays: Number(r.retentionDays) >= 0 && r.retentionDays !== undefined ? Number(r.retentionDays) : 365,
    askLocation: r.askLocation !== false,
    // How the intake's second check works. 'defender': wait for Defender for Storage's scan result on the
    // intake storage account. 'none' skips it (local development only; never for a live client).
    malwareScan: r.malwareScan === 'none' ? 'none' : 'defender',
    // Submissions nobody released are deleted from the intake after this many days.
    intakeRetentionDays: Number(r.intakeRetentionDays) > 0 ? Number(r.intakeRetentionDays) : 30
  };
}

module.exports = { performance, training, careers, DEFAULT_REVIEW_TYPES, DEFAULT_SCALE };
