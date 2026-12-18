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
// Evaluation forms: questionnaires a reviewer fills about a colleague, collected by HR in a cycle. A firm can
// replace these in its profile with the forms it already uses.
const DEFAULT_ANSWER_SCALES = {
  quality: ['Excellent', 'Good', 'Fair', 'Poor'],
  workedWith: ['Extensively', 'Somewhat', 'Not at all'],
  yesNo: ['Yes', 'No']
};
const DEFAULT_EVALUATION_FORMS = [
  { key: 'standard', label: 'Standard evaluation', questions: [
    { key: 'worked_with', text: 'How much did you work with this person this year?', kind: 'choice', scale: 'workedWith' },
    { key: 'overall', text: 'Overall quality of work', kind: 'choice', scale: 'quality', comment: true },
    { key: 'strengths', text: 'Where does this person excel?', kind: 'text' },
    { key: 'develop', text: 'What should this person work on next year?', kind: 'text' }
  ] },
  { key: 'short', label: 'Short evaluation', questions: [
    { key: 'overall', text: 'Overall quality of work', kind: 'choice', scale: 'quality', comment: true }
  ] }
];
const KINDS = ['choice', 'text', 'values'];
const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function evaluationScales(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const [k, v] of Object.entries(DEFAULT_ANSWER_SCALES)) out[slug(k)] = v;
  for (const [k, v] of Object.entries(src)) if (Array.isArray(v) && v.length >= 2) out[slug(k)] = v.map(String).filter(Boolean).slice(0, 12);
  return out;
}

// One question list per form. A "values" question expands into one choice row per firm value.
function evaluationForms(raw, scales, values) {
  const list = arr(raw).length ? raw : DEFAULT_EVALUATION_FORMS;
  const seen = new Set();
  return list.filter(f => f && f.key).map(f => {
    const qs = [];
    for (const q of arr(f.questions)) {
      if (!q || !q.key || !q.text) continue;
      const kind = KINDS.includes(q.kind) ? q.kind : 'text';
      const scaleKey = slug(q.scale || '');
      if (kind !== 'text' && !scales[scaleKey]) throw new Error(`Evaluation form "${f.key}" question "${q.key}" uses unknown answer scale "${q.scale}".`);
      if (kind === 'values') {
        for (const v of values) qs.push({ key: `${slug(q.key)}_${slug(v.name)}`, text: v.name, help: v.description, kind: 'choice', scale: scaleKey, options: scales[scaleKey], comment: !!q.comment, section: str(q.text, '') });
        continue;
      }
      qs.push({ key: slug(q.key), text: str(q.text, ''), help: str(q.help, ''), kind, scale: kind === 'choice' ? scaleKey : '', options: kind === 'choice' ? scales[scaleKey] : [], comment: kind === 'choice' && !!q.comment, required: !!q.required, section: str(q.section, '') });
    }
    const keys = qs.map(q => q.key);
    if (new Set(keys).size !== keys.length) throw new Error(`Evaluation form "${f.key}" repeats a question key.`);
    const key = slug(f.key);
    if (seen.has(key)) throw new Error(`Evaluation form "${f.key}" is listed twice.`);
    seen.add(key);
    return { key, label: str(f.label, f.key), intro: str(f.intro, ''), upward: !!f.upward, questions: qs };
  }).filter(f => f.questions.length);
}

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
    afterHireDays: Number(t.afterHireDays) > 0 ? Math.round(Number(t.afterHireDays)) : 0, anniversary: !!t.anniversary && !MMDD.test(String(t.fixedDate || '')),
    // A firm-wide date every year (MM-DD, for example 01-01) instead of each person's hire anniversary.
    fixedDate: MMDD.test(String(t.fixedDate || '')) ? String(t.fixedDate) : ''
  }));
  const values = arr(r.firmValues).filter(v => v && v.name).map(v => ({ name: str(v.name, '').slice(0, 80), description: str(v.description, '').slice(0, 400) }));
  const answerScales = evaluationScales(r.answerScales);
  const pe = r.payrollExport && typeof r.payrollExport === 'object' ? r.payrollExport : {};
  const ratingLabels = {};
  for (const [k, v] of Object.entries(pe.ratingLabels || {})) if (Number.isFinite(Number(k))) ratingLabels[Number(k)] = String(v);
  const scale = (arr(r.ratingScale).length ? r.ratingScale : DEFAULT_SCALE).filter(x => x && Number.isFinite(Number(x.value))).map(x => ({ value: Number(x.value), label: str(x.label, String(x.value)) }));
  return {
    reviewTypes: types, ratingScale: scale, firmValues: values, answerScales,
    evaluationForms: evaluationForms(r.evaluationForms, answerScales, values),
    // Where reviewers fill evaluations. Set it to the KreweConnect My Work address when reviewers are employees
    // who do not sign in to this portal. Empty links to this portal.
    evaluationLinkUrl: /^https:\/\//.test(String(r.evaluationLinkUrl || '')) ? String(r.evaluationLinkUrl) : '',
    // Review results in the column layout a payroll system imports (Employee ID, review dates, reason, rating).
    payrollExport: {
      reason: str(pe.reason, 'PERFORMANCE REVIEW'),
      nextReviewMonths: Number(pe.nextReviewMonths) > 0 ? Math.round(Number(pe.nextReviewMonths)) : 12,
      ratingLabels: Object.keys(ratingLabels).length ? ratingLabels : Object.fromEntries(scale.map(x => [x.value, x.label.toUpperCase()]))
    },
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

module.exports = { performance, training, careers, DEFAULT_REVIEW_TYPES, DEFAULT_SCALE, DEFAULT_EVALUATION_FORMS, DEFAULT_ANSWER_SCALES };
