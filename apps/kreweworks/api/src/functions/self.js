'use strict';
// "My work": the signed-in person's own goals, reviews and training in one call. Open to every signed-in
// role, including self-service employees. Answers empty lists when the caller has no people record.
const { app } = require('@azure/functions');
const { route, ok } = require('../lib/http');
const people = require('../lib/people');
const perf = require('../lib/performance');
const training = require('../lib/training');
const data = require('../lib/profile');
const S = require('../lib/scope');

app.http('my-work', { methods: ['GET'], authLevel: 'anonymous', route: 'my', handler: route(async (request, context, caller) => {
  const person = caller.personId ? await people.get(caller.personId) : null;
  const out = { person: S.personSummary(person), features: { performance: !!data.features.performance, training: !!data.features.training }, goals: [], reviews: [], reviewing: [], assignments: [], upcomingSessions: [] };
  if (data.features.performance) {
    const reviews = await perf.listReviews();
    if (person) {
      out.goals = (await perf.listGoals()).filter(g => g.personId === person.id && g.status !== 'dropped');
      out.reviews = reviews.filter(r => r.personId === person.id && r.status !== 'cancelled').map(perf.summarizeReview).sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    }
    out.reviewing = reviews.filter(r => r.reviewerUpn === caller.upn && ['scheduled', 'in_progress'].includes(r.status)).map(perf.summarizeReview).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }
  if (data.features.training && person) {
    const mine = (await training.listAssignments()).filter(a => a.personId === person.id && a.status !== 'cancelled');
    out.assignments = mine.map(training.viewAssignment).sort((a, b) => (training.OPEN.includes(b.status) - training.OPEN.includes(a.status)) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const sessionIds = new Set(mine.filter(a => a.sessionId && training.OPEN.includes(a.status)).map(a => a.sessionId));
    const now = new Date().toISOString();
    out.upcomingSessions = (await training.listSessions()).filter(s => !s.cancelled && s.end >= now && sessionIds.has(s.id));
    out.creditsThisYear = mine.filter(a => a.status === 'completed' && (a.completedOn || '').slice(0, 4) === S.today().slice(0, 4)).reduce((n, a) => n + (Number(a.credits) || 0), 0);
  }
  return ok(out);
}, { employee: true }) });
