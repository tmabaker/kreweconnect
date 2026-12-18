/* KreweWorks optional modules: My work, Calendar, Performance, Training and Applicants.
   Loaded before app.js, which calls each registered module with its helpers once /api/config is in.
   A module the client profile does not turn on never shows a link, and its API answers 404. */
(window.KW_MODULES = window.KW_MODULES || []).push(function (h) {
  'use strict';
  var api = h.api, esc = h.esc, fmtDate = h.fmtDate, fmtWhen = h.fmtWhen, toast = h.toast, val = h.val, opt = h.opt, can = h.can, V = h.V, state = h.state, $main = h.main;
  var cfg = state.cfg, F = cfg.features || {};

  // ---------- small helpers ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { var x = d || new Date(); return x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate()); }
  function dtLocal(iso) { if (!iso) return ''; var d = new Date(iso); return isNaN(d) ? '' : ymd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function toIso(local) { if (!local) return ''; var d = new Date(local); return isNaN(d) ? '' : d.toISOString(); }
  function fmtTime(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); }
  function storeOpts(sel) { return '<option value="">Any ' + esc(V('location').toLowerCase()) + '</option>' + opt(cfg.stores, sel || '', 'name', 'id'); }
  function field(label, inner, hint) { return '<div class="field"><label>' + label + '</label>' + inner + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>'; }
  function input(id, value, type, attrs) { return '<input type="' + (type || 'text') + '" id="' + id + '" value="' + esc(value == null ? '' : value) + '"' + (attrs || '') + '>'; }
  function area(id, value, rows) { return '<textarea id="' + id + '" rows="' + (rows || 3) + '">' + esc(value || '') + '</textarea>'; }
  function select(id, items, selected, blank) { return '<select id="' + id + '">' + (blank !== undefined ? '<option value="">' + esc(blank) + '</option>' : '') + items.map(function (x) { var v = typeof x === 'object' ? x.v : x, l = typeof x === 'object' ? x.l : x; return '<option value="' + esc(v) + '"' + (String(v) === String(selected) ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select>'; }
  function multi(id, items, selected) { selected = selected || []; return '<select id="' + id + '" multiple size="5">' + items.map(function (x) { return '<option value="' + esc(x) + '"' + (selected.indexOf(x) >= 0 ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>'; }
  function multiVal(id) { return Array.prototype.map.call(document.querySelectorAll('#' + id + ' option:checked'), function (o) { return o.value; }); }
  function on(id, ev, fn) { var el = document.getElementById(id); if (el) el.addEventListener(ev, fn); }
  function fail(e) { toast(e.message, true); }
  function table(cols, rows, empty) {
    if (!rows.length) return '<div class="empty">' + esc(empty || 'Nothing here yet.') + '</div>';
    return '<table class="list"><thead><tr>' + cols.map(function (c) { return '<th>' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
  }
  function row(cells, href) { return '<tr' + (href ? ' class="click" data-href="' + esc(href) + '"' : '') + '>' + cells.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }
  function badge(text, cls) { return '<span class="badge ' + (cls || 'neutral') + '">' + esc(text) + '</span>'; }
  function tabs(list, active, base) {
    return '<div class="tabs" role="tablist">' + list.map(function (t) { return '<button type="button" role="tab" data-tab-go="' + esc(base + '?tab=' + t[0]) + '" class="' + (t[0] === active ? 'active' : '') + '" aria-selected="' + (t[0] === active) + '">' + esc(t[1]) + '</button>'; }).join('') + '</div>';
  }
  function bindTabs() { $main.querySelectorAll('[data-tab-go]').forEach(function (b) { b.addEventListener('click', function () { location.hash = b.dataset.tabGo; }); }); }
  // A panel opens at the top of the page, like the person edit form.
  function panel(title, body, buttons) {
    var old = document.getElementById('modPanel'); if (old) old.remove();
    var wrap = document.createElement('div'); wrap.id = 'modPanel'; wrap.className = 'card';
    wrap.innerHTML = '<div class="card-head"><h2>' + esc(title) + '</h2><button type="button" class="btn btn-sm" id="panelClose">Close</button></div>' + body + '<div class="actions" style="margin-top:12px">' + (buttons || '') + '</div>';
    $main.prepend(wrap); wrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('panelClose').addEventListener('click', function () { wrap.remove(); });
    return wrap;
  }
  function closePanel() { var p = document.getElementById('modPanel'); if (p) p.remove(); }
  function resultToast(r, noun) {
    var msg = r.created + ' ' + noun + (r.created === 1 ? '' : 's') + ' created';
    if (r.skipped && r.skipped.length) msg += '. Skipped ' + r.skipped.length + ': ' + r.skipped.slice(0, 4).map(function (s) { return s.name + ' (' + s.reason + ')'; }).join('; ') + (r.skipped.length > 4 ? '…' : '');
    toast(msg, r.created === 0);
  }
  // Group filter for bulk work: location, department, title, or everyone.
  function groupFields(prefix) {
    return '<div class="grid-3">' + field(esc(V('location')), '<select id="' + prefix + 'Store">' + storeOpts('') + '</select>') + field('Department', select(prefix + 'Dept', cfg.departments, '', 'Any department')) + field('Job title', select(prefix + 'Title', cfg.jobTitles || [], '', 'Any title')) + '</div>' +
      '<label class="check"><input type="checkbox" id="' + prefix + 'All"> Everyone (no filter)</label>';
  }
  function groupValue(prefix) { return { filter: { storeId: val(prefix + 'Store'), department: val(prefix + 'Dept'), title: val(prefix + 'Title') }, everyone: val(prefix + 'All') === true }; }
  function personName(id) { return id ? api('GET', 'people/' + encodeURIComponent(id)).then(function (r) { return r.person; }).catch(function () { return null; }) : Promise.resolve(null); }
  function pickedPerson(id) { return val(id + 'Id'); }
  function prefillPicker(id, p) { if (!p) return; var i = document.getElementById(id), hid = document.getElementById(id + 'Id'); if (i) i.value = p.firstName + ' ' + p.lastName; if (hid) hid.value = p.id; }
  function fileField(id, label, hint) { return field(label, '<input type="file" id="' + id + '" accept=".pdf,.png,.jpg,.jpeg,.doc,.docx">', hint); }
  function readFile(id, max) {
    var el = document.getElementById(id); var f = el && el.files && el.files[0];
    if (!f) return Promise.resolve(null);
    if (max && f.size > max) return Promise.reject(new Error('That file is larger than ' + Math.round(max / 1048576) + ' MB.'));
    return h.fileToBase64(f).then(function (b) { return { name: f.name, contentType: f.type || 'application/octet-stream', dataBase64: b }; });
  }
  function timeline(list) { return '<ul class="timeline">' + (list || []).slice().reverse().map(function (e) { return '<li><div class="when">' + esc(fmtWhen(e.at)) + '</div><div><span class="who">' + esc(e.byName || e.by || '') + '</span> ' + esc(String(e.action || '').replace(/_/g, ' ')) + (e.note || e.text ? '<div class="note">' + esc(e.note || e.text) + '</div>' : '') + '</div></li>'; }).join('') + '</ul>'; }

  var perfCfg = cfg.performance || { reviewTypes: [], ratingScale: [], metricCategories: [], units: [] };
  var trainCfg = cfg.training || { creditLabel: '', categories: [], formats: [] };
  function scaleLabel(v) { var s = (perfCfg.ratingScale || []).find(function (x) { return x.value === v; }); return v == null ? '' : v + (s ? ' · ' + s.label : ''); }
  function reviewBadge(r) { var cls = { scheduled: 'neutral', in_progress: 'warn', shared: 'hire', acknowledged: 'ok', closed: 'ok', cancelled: 'neutral' }[r.status] || 'neutral'; return badge(r.statusLabel || r.status, cls) + (r.overdue ? ' ' + badge('Overdue', 'danger') : ''); }
  function assignmentBadge(a) { var s = a.displayStatus || a.status; return badge(a.statusLabel || s, { overdue: 'danger', assigned: 'neutral', pending_verification: 'warn', completed: 'ok', waived: 'neutral', cancelled: 'neutral' }[s] || 'neutral'); }
  var credit = trainCfg.creditLabel;

  // ---------- My work ----------
  function myWork() {
    return api('GET', 'my').then(function (m) {
      var html = '<div class="page-head"><div><h1>My work</h1><p class="muted">Your training, goals and reviews in one place.</p></div></div>';
      if (!m.person) html += '<div class="alert info">Your sign-in is not linked to an employee record yet, so there is nothing assigned to you. HR can link it by setting your work email on your record.</div>';
      var openA = m.assignments.filter(function (a) { return a.status === 'assigned'; });
      html += '<div class="stats">' + (F.training ? '<div class="stat"><div class="n">' + openA.length + '</div><div class="l">Training to do</div></div><div class="stat"><div class="n">' + openA.filter(function (a) { return a.displayStatus === 'overdue'; }).length + '</div><div class="l">Overdue</div></div>' + (credit ? '<div class="stat"><div class="n">' + (m.creditsThisYear || 0) + '</div><div class="l">' + esc(credit) + ' this year</div></div>' : '') : '') +
        (F.performance ? '<div class="stat"><div class="n">' + m.goals.filter(function (g) { return g.status === 'active'; }).length + '</div><div class="l">Active goals</div></div>' + (m.reviewing.length ? '<a class="stat" href="#/performance"><div class="n">' + m.reviewing.length + '</div><div class="l">Reviews you are writing</div></a>' : '') : '') + '</div>';
      if (F.training) {
        html += '<div class="card"><div class="card-head"><h2>My training</h2></div>' + table(['Course', 'Due', 'Status', credit || '', ''], m.assignments.map(function (a) {
          return row(['<strong>' + esc(a.courseTitle) + '</strong>', esc(fmtDate(a.dueDate)), assignmentBadge(a), credit ? esc(a.credits || '') : '', a.status === 'assigned' ? '<button class="btn btn-sm btn-primary" data-complete="' + esc(a.id) + '">Mark complete</button>' : (a.completedOn ? 'Completed ' + esc(fmtDate(a.completedOn)) : '')], '#/training/assignments/' + a.id);
        }), 'No training is assigned to you.') + '</div>';
        if (m.upcomingSessions.length) html += '<div class="card"><div class="card-head"><h2>My upcoming sessions</h2></div>' + table(['Session', 'When', 'Where', ''], m.upcomingSessions.map(function (s) { return row([esc(s.title), esc(fmtDate(s.start) + ' ' + fmtTime(s.start)), esc(s.location || (s.joinUrl ? 'Online' : '')) + (s.joinUrl ? ' <a href="' + esc(s.joinUrl) + '" target="_blank" rel="noopener">Join link</a>' : ''), '<a class="btn btn-sm" href="/api/training/sessions/' + esc(s.id) + '/ics">Add to calendar</a>']); })) + '</div>';
      }
      if (F.performance) {
        html += '<div class="card"><div class="card-head"><h2>My goals</h2></div>' + goalTable(m.goals, true) + '</div>';
        html += '<div class="card"><div class="card-head"><h2>My reviews</h2></div>' + table(['Review', 'Due', 'Reviewer', 'Status'], m.reviews.map(function (r) { return row([esc(r.typeLabel), esc(fmtDate(r.dueDate)), esc(r.reviewerName), reviewBadge(r)], '#/performance/reviews/' + r.id); }), 'No reviews yet.') + '</div>';
        if (m.reviewing.length) html += '<div class="card"><div class="card-head"><h2>Reviews you are writing</h2></div>' + table(['Employee', 'Review', 'Due', 'Status'], m.reviewing.map(function (r) { return row(['<strong>' + esc(r.personName) + '</strong>', esc(r.typeLabel), esc(fmtDate(r.dueDate)), reviewBadge(r)], '#/performance/reviews/' + r.id); })) + '</div>';
      }
      $main.innerHTML = html;
      h.bindRowLinks();
      $main.querySelectorAll('[data-complete]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); var a = m.assignments.find(function (x) { return x.id === b.dataset.complete; }); completePanel(a, false); }); });
      bindGoalRows(m.goals);
    });
  }

  function completePanel(a, manager) {
    var verify = trainCfg.requireVerification && !manager;
    panel('Complete: ' + a.courseTitle,
      '<div class="grid-2">' + field('Completed on', input('cOn', ymd(), 'date', ' max="' + ymd() + '"')) + (manager && credit ? field(esc(credit), input('cCredits', a.credits, 'number', ' min="0" step="0.25"')) : '') + '</div>' +
      fileField('cFile', 'Certificate or other proof <span class="opt">(optional)</span>', 'PDF, image or Word document, up to ' + Math.round((trainCfg.maxEvidenceBytes || 8388608) / 1048576) + ' MB.') +
      field('Note <span class="opt">(optional)</span>', area('cNote', '', 2)) + (verify ? '<p class="small muted">HR or your manager will verify this before it counts as complete.</p>' : ''),
      '<button class="btn btn-primary" id="cSave">Save completion</button>');
    on('cSave', 'click', function () {
      readFile('cFile', trainCfg.maxEvidenceBytes).then(function (ev) {
        var body = { completedOn: val('cOn'), note: val('cNote') }; if (ev) body.evidence = ev; if (manager && document.getElementById('cCredits')) body.credits = val('cCredits');
        return api('POST', 'training/assignments/' + a.id + '/complete', body);
      }).then(function (r) { toast(r.assignment.status === 'completed' ? 'Completed.' + (r.next ? ' The next round is due ' + fmtDate(r.next.dueDate) + '.' : '') : 'Sent for verification.'); h.navigate(); }).catch(fail);
    });
  }

  // ---------- Calendar ----------
  function calendarView(_, q) {
    var month = /^\d{4}-\d{2}$/.test((q || {}).m || '') ? q.m : ymd().slice(0, 7);
    var first = new Date(month + '-01T12:00:00');
    var start = new Date(first); start.setDate(1 - first.getDay());
    var last = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12);
    var end = new Date(last); end.setDate(last.getDate() + (6 - last.getDay()));
    var prev = new Date(first.getFullYear(), first.getMonth() - 1, 1, 12), next = new Date(first.getFullYear(), first.getMonth() + 1, 1, 12);
    return api('GET', 'calendar?from=' + ymd(start) + '&to=' + ymd(end)).then(function (r) {
      // Other people's training due dates roll up to one entry per course per day.
      var rolled = [], groups = {};
      r.value.forEach(function (i) {
        if (i.kind !== 'training_due' || i.mine) { rolled.push(i); return; }
        var k = i.date + '|' + i.courseId;
        if (!groups[k]) { groups[k] = Object.assign({}, i, { people: [] }); rolled.push(groups[k]); }
        groups[k].people.push(i.personName); groups[k].overdue = groups[k].overdue || i.overdue;
      });
      rolled.forEach(function (i) { if (i.people && i.people.length > 1) { i.personName = i.people.length + ' people'; i.group = true; } });
      r.value = rolled;
      var byDay = {};
      r.value.forEach(function (i) { var d = i.date || ymd(new Date(i.start)); (byDay[d] = byDay[d] || []).push(i); });
      function href(i) { return i.kind === 'session' ? '#/training/sessions/' + i.id : i.group ? '#/training?tab=assignments&status=open&courseId=' + encodeURIComponent(i.courseId) : i.kind === 'training_due' ? '#/training/assignments/' + i.id : '#/performance/reviews/' + i.id; }
      function chip(i) {
        var label = (i.start && i.kind !== 'review_due' ? fmtTime(i.start) + ' ' : '') + i.title + (i.kind === 'training_due' && !i.mine ? ' · ' + i.personName : '');
        return '<a class="cal-item cal-' + esc(i.kind) + (i.cancelled ? ' cal-cancelled' : '') + (i.overdue ? ' cal-overdue' : '') + '" href="' + esc(href(i)) + '" title="' + esc(label) + '">' + esc(label) + '</a>';
      }
      var cells = '', d = new Date(start), today = ymd();
      while (d <= end) {
        var key = ymd(d);
        cells += '<div class="cal-day' + (d.getMonth() !== first.getMonth() ? ' cal-out' : '') + (key === today ? ' cal-today' : '') + '"><div class="cal-date">' + d.getDate() + '</div>' + (byDay[key] || []).map(chip).join('') + '</div>';
        d.setDate(d.getDate() + 1);
      }
      var monthLabel = first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      var agenda = r.value.filter(function (i) { return String(i.date || i.start).slice(0, 7) === month; });
      $main.innerHTML = '<div class="page-head"><div><h1>Calendar</h1><p class="muted">' + [F.training ? 'Training sessions and training due dates' : '', F.performance ? 'review meetings and due dates' : ''].filter(Boolean).join(', ') + ' you can see.</p></div><div class="actions">' + (F.training && can('hr') ? '<a class="btn btn-sm" href="#/training?tab=sessions&new=1">Schedule a session</a>' : '') + '</div></div>' +
        '<div class="card"><div class="card-head"><a class="btn btn-sm" href="#/calendar?m=' + ymd(prev).slice(0, 7) + '" aria-label="Previous month">‹ Prev</a><h2>' + esc(monthLabel) + '</h2><a class="btn btn-sm" href="#/calendar?m=' + ymd(next).slice(0, 7) + '" aria-label="Next month">Next ›</a></div>' +
        '<div class="cal-legend small"><span class="cal-item cal-session">Session</span><span class="cal-item cal-training_due">Training due</span><span class="cal-item cal-review_meeting">Review meeting</span><span class="cal-item cal-review_due">Review due</span></div>' +
        '<div class="cal-grid" aria-hidden="true">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(function (w) { return '<div class="cal-head">' + w + '</div>'; }).join('') + cells + '</div></div>' +
        '<div class="card"><div class="card-head"><h2>Agenda for ' + esc(monthLabel) + '</h2></div>' + table(['When', 'What', ''], agenda.map(function (i) { return row([esc(i.start ? fmtWhen(i.start) : fmtDate(i.date)), esc(i.title) + (i.personName && !i.mine ? ' · ' + esc(i.personName) : '') + (i.cancelled ? ' ' + badge('Cancelled') : '') + (i.overdue ? ' ' + badge('Overdue', 'danger') : ''), i.kind === 'session' && !i.cancelled ? '<a class="btn btn-sm" href="/api/training/sessions/' + esc(i.id) + '/ics">Add to calendar</a>' : ''], href(i)); }), 'Nothing scheduled this month.') + '</div>';
      h.bindRowLinks();
    });
  }

  // ---------- Performance ----------
  function goalTable(goals, mine) {
    return table((mine ? [] : ['Employee']).concat(['Goal', 'Target', 'Latest', 'Period', 'Status']), goals.map(function (g) {
      var last = (g.checkins || [])[g.checkins.length - 1];
      return '<tr class="click" data-goal="' + esc(g.id) + '">' + (mine ? '' : '<td><strong>' + esc(g.person ? g.person.name : '') + '</strong></td>') + '<td>' + esc(g.name) + (g.weight != null ? ' <span class="dim">' + esc(g.weight) + '%</span>' : '') + '</td><td>' + esc([{ higher: 'At least', lower: 'At most', meet: '' }[g.direction], g.target, g.unit && g.unit !== 'yes/no' ? g.unit : ''].filter(Boolean).join(' ')) + '</td><td>' + (last ? esc(last.value) + ' <span class="dim">' + esc(fmtDate(last.at)) + '</span>' : '<span class="dim">None yet</span>') + '</td><td>' + esc([fmtDate(g.periodStart), fmtDate(g.periodEnd)].filter(Boolean).join(' to ')) + '</td><td>' + badge(String(g.status).replace(/_/g, ' '), { active: 'neutral', met: 'ok', partially_met: 'warn', missed: 'danger', dropped: 'neutral' }[g.status]) + '</td></tr>';
    }), mine ? 'No goals are set for you yet.' : 'No goals yet.');
  }
  function bindGoalRows(goals) {
    $main.querySelectorAll('tr[data-goal]').forEach(function (tr) { tr.addEventListener('click', function () { goalPanel(goals.find(function (g) { return g.id === tr.dataset.goal; })); }); });
  }
  function goalPanel(g) {
    var self = g.personId === state.me.personId, lead = !self || can('hr');
    panel(g.name, (g.description ? '<p>' + esc(g.description) + '</p>' : '') + h.kv([['Employee', g.person ? g.person.name : ''], ['Target', [g.target, g.unit].filter(Boolean).join(' ')], ['Period', [fmtDate(g.periodStart), fmtDate(g.periodEnd)].filter(Boolean).join(' to ')], ['Set by', g.createdByName]]) +
      '<h3>Check-ins</h3>' + ((g.checkins || []).length ? timeline(g.checkins.map(function (c) { return { at: c.at, byName: c.byName, action: c.value ? 'recorded ' + c.value : 'checked in', note: c.note }; })) : '<p class="dim">None yet.</p>') +
      '<div class="grid-2">' + field('Progress value', input('gVal', '')) + field('Note', input('gNote', '')) + '</div>' + (lead && !self ? field('Status', select('gStatus', ['active', 'met', 'partially_met', 'missed', 'dropped'].map(function (s) { return { v: s, l: s.replace(/_/g, ' ') }; }), g.status)) : ''),
      '<button class="btn btn-primary" id="gSave">Save</button>');
    on('gSave', 'click', function () {
      var body = {}; if (val('gVal') || val('gNote')) body.checkin = { value: val('gVal'), note: val('gNote') };
      if (document.getElementById('gStatus') && val('gStatus') !== g.status) body.status = val('gStatus');
      if (!body.checkin && !body.status) { toast('Enter a value, a note or a new status.', true); return; }
      api('PATCH', 'performance/goals/' + g.id, body).then(function () { toast('Saved'); h.navigate(); }).catch(fail);
    });
  }

  function reviewTypeOpts(sel) { return (perfCfg.reviewTypes || []).map(function (t) { return { v: t.key, l: t.label }; }); }
  function schedulePanel(person) {
    panel('Schedule a review',
      h.personPicker('rvPerson', 'Employee') + '<div class="grid-3">' + field('Review type', select('rvType', reviewTypeOpts(), '')) + field('Due date', input('rvDue', '', 'date')) + field('Meeting <span class="opt">(optional)</span>', input('rvMeet', '', 'datetime-local')) + '</div>' +
      '<div class="grid-3">' + field('Meeting place or link', input('rvWhere', '')) + field('Period start', input('rvPs', '', 'date')) + field('Period end', input('rvPe', '', 'date')) + '</div>' +
      h.radios('rvWho', [['manager', 'Their manager reviews'], ['specific', 'Someone else reviews']], 'manager') + '<div id="rvWhoBox" hidden>' + h.directoryPicker('rvReviewer', 'Reviewer', false) + '</div>',
      '<button class="btn btn-primary" id="rvSave">Schedule</button>');
    h.bindPersonPicker('rvPerson'); h.bindDirectoryPicker('rvReviewer'); prefillPicker('rvPerson', person);
    document.querySelectorAll('input[name="rvWho"]').forEach(function (r) { r.addEventListener('change', function () { document.getElementById('rvWhoBox').hidden = h.radioVal('rvWho') !== 'specific'; }); });
    on('rvSave', 'click', function () {
      var body = { personId: pickedPerson('rvPerson'), type: val('rvType'), dueDate: val('rvDue'), meetingAt: toIso(val('rvMeet')), meetingLocation: val('rvWhere'), periodStart: val('rvPs'), periodEnd: val('rvPe'), reviewer: h.radioVal('rvWho') };
      if (body.reviewer === 'specific') { body.reviewerUpn = val('rvReviewerUpn'); body.reviewerName = val('rvReviewerName'); }
      if (!body.personId) { toast('Choose the employee.', true); return; }
      api('POST', 'performance/reviews', body).then(function (r) { toast('Review scheduled'); location.hash = '#/performance/reviews/' + r.review.id; }).catch(fail);
    });
  }
  function bulkSchedulePanel() {
    panel('Schedule reviews for a group',
      '<div class="grid-3">' + field('Review type', select('bkType', reviewTypeOpts(), '')) + field('Due date', input('bkDue', '', 'date')) + field('Period', '<div class="row">' + input('bkPs', '', 'date') + input('bkPe', '', 'date') + '</div>') + '</div>' +
      groupFields('bk') + '<p class="small muted">Each person is reviewed by their manager in the directory. People without a manager, or who already have an open review of this type, are skipped and listed.</p>',
      '<button class="btn btn-primary" id="bkSave">Schedule</button>');
    on('bkSave', 'click', function () {
      var g = groupValue('bk');
      api('POST', 'performance/reviews/bulk', { type: val('bkType'), dueDate: val('bkDue'), periodStart: val('bkPs'), periodEnd: val('bkPe'), reviewer: 'manager', filter: g.filter, everyone: g.everyone }).then(function (r) { resultToast(r, 'review'); closePanel(); h.navigate(); }).catch(fail);
    });
  }
  function goalNewPanel(metrics, person) {
    panel('Set a goal', h.personPicker('glPerson', 'Employee') +
      field('Start from a library metric <span class="opt">(optional)</span>', select('glMetric', metrics.filter(function (m) { return m.active; }).map(function (m) { return { v: m.id, l: m.name }; }), '', 'Write a custom goal')) +
      '<div class="grid-2">' + field('Goal', input('glName', '')) + field('Category', select('glCat', perfCfg.metricCategories || [], '', 'None')) + '</div>' + field('Description', area('glDesc', '', 2)) +
      '<div class="grid-3">' + field('Target', input('glTarget', '')) + field('Unit', select('glUnit', perfCfg.units || [], '', 'None')) + field('Direction', select('glDir', [{ v: 'higher', l: 'Higher is better' }, { v: 'lower', l: 'Lower is better' }, { v: 'meet', l: 'Meet the target' }], 'meet')) + '</div>' +
      '<div class="grid-3">' + field('Weight % <span class="opt">(optional)</span>', input('glWeight', '', 'number', ' min="0" max="100"')) + field('Period start', input('glPs', '', 'date')) + field('Period end', input('glPe', '', 'date')) + '</div>',
      '<button class="btn btn-primary" id="glSave">Save goal</button>');
    h.bindPersonPicker('glPerson'); prefillPicker('glPerson', person);
    on('glMetric', 'change', function () { var m = metrics.find(function (x) { return x.id === val('glMetric'); }); if (!m) return; document.getElementById('glName').value = m.name; document.getElementById('glDesc').value = m.description || ''; document.getElementById('glTarget').value = m.target || ''; document.getElementById('glUnit').value = m.unit || ''; document.getElementById('glDir').value = m.direction || 'meet'; document.getElementById('glCat').value = m.category || ''; });
    on('glSave', 'click', function () {
      var body = { personId: pickedPerson('glPerson'), metricId: val('glMetric'), name: val('glName'), category: val('glCat'), description: val('glDesc'), target: val('glTarget'), unit: val('glUnit'), direction: val('glDir'), weight: val('glWeight'), periodStart: val('glPs'), periodEnd: val('glPe') };
      if (!body.personId) { toast('Choose the employee.', true); return; }
      api('POST', 'performance/goals', body).then(function () { toast('Goal set'); closePanel(); h.navigate(); }).catch(fail);
    });
  }
  function metricPanel(m) {
    m = m || { appliesTo: {} };
    panel(m.id ? 'Edit metric' : 'New metric',
      '<div class="grid-2">' + field('Name', input('mtName', m.name)) + field('Category', select('mtCat', perfCfg.metricCategories || [], m.category || '', 'None')) + '</div>' + field('How it is measured', area('mtDesc', m.description, 2)) +
      '<div class="grid-3">' + field('Target', input('mtTarget', m.target)) + field('Unit', select('mtUnit', perfCfg.units || [], m.unit || '', 'None')) + field('Direction', select('mtDir', [{ v: 'higher', l: 'Higher is better' }, { v: 'lower', l: 'Lower is better' }, { v: 'meet', l: 'Meet the target' }], m.direction || 'meet')) + '</div>' +
      '<h3>Who it is for</h3><label class="check"><input type="checkbox" id="mtAll"' + (m.appliesTo.all ? ' checked' : '') + '> Everyone</label><div class="grid-2">' + field('Departments', multi('mtDepts', cfg.departments, m.appliesTo.departments)) + field('Job titles', multi('mtTitles', cfg.jobTitles || [], m.appliesTo.titles)) + '</div>' +
      '<label class="check"><input type="checkbox" id="mtActive"' + (m.active !== false ? ' checked' : '') + '> Active</label>',
      '<button class="btn btn-primary" id="mtSave">Save metric</button>');
    on('mtSave', 'click', function () {
      var body = { name: val('mtName'), category: val('mtCat'), description: val('mtDesc'), target: val('mtTarget'), unit: val('mtUnit'), direction: val('mtDir'), appliesTo: { all: val('mtAll') === true, departments: multiVal('mtDepts'), titles: multiVal('mtTitles') }, active: val('mtActive') === true };
      api(m.id ? 'PUT' : 'POST', 'performance/metrics' + (m.id ? '/' + m.id : ''), body).then(function () { toast('Metric saved'); closePanel(); h.navigate(); }).catch(fail);
    });
  }
  function metricAssignPanel(m) {
    panel('Apply "' + m.name + '" as a goal',
      h.radios('maHow', [['audience', 'Everyone the metric is for'], ['group', 'A group I choose']], 'audience') + '<div id="maGroup" hidden>' + groupFields('ma') + '</div>' +
      '<div class="grid-2">' + field('Period start', input('maPs', '', 'date')) + field('Period end', input('maPe', '', 'date')) + '</div>',
      '<button class="btn btn-primary" id="maSave">Create goals</button>');
    document.querySelectorAll('input[name="maHow"]').forEach(function (r) { r.addEventListener('change', function () { document.getElementById('maGroup').hidden = h.radioVal('maHow') !== 'group'; }); });
    on('maSave', 'click', function () {
      var g = groupValue('ma');
      var body = { useAudience: h.radioVal('maHow') === 'audience', filter: g.everyone ? {} : g.filter, periodStart: val('maPs'), periodEnd: val('maPe') };
      api('POST', 'performance/metrics/' + m.id + '/assign', body).then(function (r) { resultToast(r, 'goal'); closePanel(); h.navigate(); }).catch(fail);
    });
  }

  function performancePage(_, q) {
    q = q || {}; var tab = q.tab || 'reviews';
    var head = '<div class="page-head"><div><h1>Performance</h1><p class="muted">Metrics and goals, and reviews from scheduling to the employee\'s acknowledgment. ' + (can('hr') ? 'You see everyone.' : 'You see your direct reports and the reviews you write.') + '</p></div><div class="actions">' +
      '<button class="btn btn-primary btn-sm" id="pfSchedule">Schedule a review</button><button class="btn btn-sm" id="pfBulk">Schedule for a group</button>' + (can('hr') ? '<a class="btn btn-sm" href="/api/export/reviews.csv">Export reviews</a>' : '') + '</div></div>' +
      tabs([['reviews', 'Reviews'], ['due', 'Coming due'], ['goals', 'Goals'], ['metrics', 'Metric library']], tab, '#/performance');
    function bindHead() { bindTabs(); on('pfSchedule', 'click', function () { schedulePanel(null); }); on('pfBulk', 'click', bulkSchedulePanel); }
    var work;
    if (tab === 'due') {
      work = api('GET', 'performance/suggestions').then(function (r) {
        $main.innerHTML = head + '<div class="card"><p class="muted">Reviews the schedule calls for in the next ' + r.windowDays + ' days, from each person\'s hire date, that nobody has scheduled. Hire dates come from the directory or the person\'s record.</p>' +
          table(['Employee', 'Review', 'Due', 'Why', ''], r.value.map(function (s, i) { return row(['<strong>' + esc(s.person.name) + '</strong><div class="dim">' + esc([s.person.title, s.person.managerName ? 'Manager: ' + s.person.managerName : 'No manager on file'].filter(Boolean).join(' · ')) + '</div>', esc(s.typeLabel), esc(fmtDate(s.dueDate)), esc(s.reason), '<button class="btn btn-sm btn-primary" data-sug="' + i + '">Schedule</button>']); }), 'Nothing is coming due.') + '</div>';
        $main.querySelectorAll('[data-sug]').forEach(function (b) { b.addEventListener('click', function () { var s = r.value[b.dataset.sug]; api('POST', 'performance/reviews', { personId: s.person.id, type: s.type, dueDate: s.dueDate, reviewer: 'manager' }).then(function () { toast('Scheduled with ' + (s.person.managerName || 'their manager')); h.navigate(); }).catch(fail); }); });
      });
    } else if (tab === 'goals') {
      work = Promise.all([api('GET', 'performance/goals' + (q.status ? '?status=' + encodeURIComponent(q.status) : '')), api('GET', 'performance/metrics')]).then(function (res) {
        var goals = res[0].value.filter(function (g) { return g.personId !== state.me.personId || can('hr'); });
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Goals</h2><button class="btn btn-sm btn-primary" id="glNew">Set a goal</button></div>' + goalTable(goals, false) + '</div>';
        on('glNew', 'click', function () { goalNewPanel(res[1].value, null); });
        bindGoalRows(goals);
      });
    } else if (tab === 'metrics') {
      work = api('GET', 'performance/metrics').then(function (r) {
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Metric library</h2>' + (can('hr') ? '<button class="btn btn-sm btn-primary" id="mtNew">New metric</button>' : '') + '</div><p class="small muted">Standard measures HR keeps for the firm. Apply one to a group and each person gets it as a goal their manager tracks.</p>' +
          table(['Metric', 'Category', 'Target', 'For', ''], r.value.map(function (m) { var a = m.appliesTo || {}; return '<tr><td><strong>' + esc(m.name) + '</strong>' + (m.active ? '' : ' ' + badge('Inactive')) + '<div class="dim">' + esc(m.description || '') + '</div></td><td>' + esc(m.category || '') + '</td><td>' + esc([m.target, m.unit].filter(Boolean).join(' ')) + '</td><td>' + esc(a.all ? 'Everyone' : [].concat(a.departments || [], a.titles || []).join(', ') || 'Not set') + '</td><td>' + (can('hr') ? '<button class="btn btn-sm" data-mt-edit="' + esc(m.id) + '">Edit</button> <button class="btn btn-sm btn-primary" data-mt-apply="' + esc(m.id) + '">Apply</button>' : '') + '</td></tr>'; }), 'No metrics yet.' + (can('hr') ? ' Add the measures the firm uses.' : '')) + '</div>';
        on('mtNew', 'click', function () { metricPanel(null); });
        $main.querySelectorAll('[data-mt-edit]').forEach(function (b) { b.addEventListener('click', function () { metricPanel(r.value.find(function (m) { return m.id === b.dataset.mtEdit; })); }); });
        $main.querySelectorAll('[data-mt-apply]').forEach(function (b) { b.addEventListener('click', function () { metricAssignPanel(r.value.find(function (m) { return m.id === b.dataset.mtApply; })); }); });
      });
    } else {
      var st = q.state || 'open', sc = q.scope || 'all';
      work = api('GET', 'performance/reviews?state=' + st + '&scope=' + sc).then(function (r) {
        var rows = r.value.filter(function (x) { return x.personId !== state.me.personId || x.reviewerUpn === state.me.upn || can('hr'); });
        $main.innerHTML = head + '<div class="card"><div class="row"><div class="field col"><label>State</label>' + select('rvState', [{ v: 'open', l: 'Open' }, { v: 'closed', l: 'Closed or cancelled' }, { v: 'all', l: 'All' }], st) + '</div><div class="field col"><label>Show</label>' + select('rvScope', [{ v: 'all', l: 'Everything I can see' }, { v: 'reviewing', l: 'Reviews I am writing' }], sc) + '</div></div>' +
          table(['Employee', 'Review', 'Reviewer', 'Due', 'Meeting', 'Status'], rows.map(function (x) { return row(['<strong>' + esc(x.personName) + '</strong><div class="dim">' + esc([h.storeName(x.storeId), x.department].filter(Boolean).join(' · ')) + '</div>', esc(x.typeLabel), esc(x.reviewerName), esc(fmtDate(x.dueDate)), esc(x.meetingAt ? fmtWhen(x.meetingAt) : ''), reviewBadge(x) + (x.selfReview && ['scheduled', 'in_progress'].indexOf(x.status) >= 0 ? (x.selfSubmitted ? ' ' + badge('Self-review in', 'ok') : ' ' + badge('Self-review due')) : '')], '#/performance/reviews/' + x.id); }), 'No reviews match.') + '</div>';
        ['rvState', 'rvScope'].forEach(function (id) { on(id, 'change', function () { location.hash = '#/performance?tab=reviews&state=' + val('rvState') + '&scope=' + val('rvScope'); }); });
      });
    }
    return work.then(function () {
      bindHead(); h.bindRowLinks();
      if (q.schedule) personName(q.schedule).then(schedulePanel);
      if (q.goal) Promise.all([personName(q.goal), api('GET', 'performance/metrics')]).then(function (x) { goalNewPanel(x[1].value, x[0]); });
    });
  }

  function reviewPage(id) {
    return api('GET', 'performance/reviews/' + encodeURIComponent(id)).then(function (d) {
      var r = d.review, acts = d.actions, scale = d.scale || [];
      var has = function (a) { return acts.indexOf(a) >= 0; };
      var scaleOpts = function (sel) { return '<option value="">Not rated</option>' + scale.map(function (s) { return '<option value="' + s.value + '"' + (s.value === sel ? ' selected' : '') + '>' + esc(s.value + ' · ' + s.label) + '</option>'; }).join(''); };
      var html = '<div class="page-head"><div><h1>' + esc(r.typeLabel) + ': ' + esc(r.personName) + ' ' + reviewBadge(r) + '</h1><p class="muted">' + esc([d.person && d.person.title, d.person && h.storeName(d.person.storeId)].filter(Boolean).join(' · ')) + '</p></div><div class="actions">' + (r.meetingAt ? '<a class="btn btn-sm" href="/api/performance/reviews/' + esc(r.id) + '/ics">Add meeting to calendar</a>' : '') + '<button class="btn btn-sm" data-print>Print</button></div></div>' +
        '<div class="card">' + h.kv([['Reviewer', r.reviewerName], ['Due', fmtDate(r.dueDate)], ['Meeting', r.meetingAt ? fmtWhen(r.meetingAt) + (r.meetingLocation ? ', ' + r.meetingLocation : '') : 'Not scheduled'], ['Period', [fmtDate(r.periodStart), fmtDate(r.periodEnd)].filter(Boolean).join(' to ')], ['Shared', r.sharedAt ? fmtWhen(r.sharedAt) : ''], ['Acknowledged', r.acknowledgment ? fmtWhen(r.acknowledgment.at) : '']]) + '</div>';
      // self-assessment
      if (r.selfReview) {
        if (has('self_assess')) html += '<div class="card"><h2>Your self-assessment</h2><p class="small muted">Share your view of the period: what went well, what you would change, and what support you need. Your reviewer sees it as soon as you submit.</p>' + area('saText', r.selfAssessment ? r.selfAssessment.text : '', 8) + '<div class="actions"><button class="btn btn-primary" id="saSave">' + (r.selfAssessment ? 'Update self-assessment' : 'Submit self-assessment') + '</button></div></div>';
        else html += '<div class="card"><h2>Self-assessment</h2>' + (r.selfAssessment ? '<p class="small muted">Submitted ' + esc(fmtWhen(r.selfAssessment.submittedAt)) + '</p><div class="note" style="white-space:pre-wrap">' + esc(r.selfAssessment.text) + '</div>' : '<p class="dim">Not submitted yet.</p>') + '</div>';
      }
      // the review itself
      if (r.canEdit) {
        html += '<div class="card"><h2>Ratings</h2><table class="list" id="rtTable"><thead><tr><th>Goal or area</th><th>Target</th><th>Actual</th><th>Rating</th><th>Comment</th></tr></thead><tbody>' + r.ratings.map(function (x, i) { return '<tr data-i="' + i + '"><td>' + input('rtL' + i, x.label) + '</td><td>' + input('rtT' + i, x.target) + '</td><td>' + input('rtA' + i, x.actual) + '</td><td><select id="rtR' + i + '">' + scaleOpts(x.rating) + '</select></td><td>' + input('rtC' + i, x.comment) + '</td></tr>'; }).join('') + '</tbody></table><button class="btn btn-sm" id="rtAdd" type="button">Add a row</button>' +
          '<div class="grid-2" style="margin-top:12px">' + field('Overall rating', '<select id="rvOverall">' + scaleOpts(r.overall) + '</select>') + '</div>' + field('Strengths', area('rvStr', r.strengths, 4)) + field('Areas for development', area('rvDev', r.development, 4)) + field('Goals and next steps', area('rvNext', r.nextSteps, 3)) + field('Other comments', area('rvCom', r.comments, 3)) +
          '<div class="actions"><button class="btn" id="rvDraft">Save draft</button><button class="btn btn-primary" id="rvShare">Share with ' + esc(r.personName.split(' ')[0]) + '</button></div><p class="small muted">The employee cannot see ratings or comments until you share the review.</p></div>';
      } else if (r.overall != null || r.ratings.length) {
        html += '<div class="card"><h2>Review</h2>' + (r.ratings.length ? table(['Goal or area', 'Target', 'Actual', 'Rating', 'Comment'], r.ratings.map(function (x) { return row([esc(x.label), esc(x.target), esc(x.actual), esc(scaleLabel(x.rating)), esc(x.comment)]); })) : '') +
          h.kv([['Overall rating', scaleLabel(r.overall)], ['Strengths', r.strengths], ['Areas for development', r.development], ['Goals and next steps', r.nextSteps], ['Other comments', r.comments]]) + '</div>';
      } else if (d.isSelf) html += '<div class="alert info">Your reviewer has not shared this review yet.</div>';
      if (has('acknowledge')) html += '<div class="card"><h2>Acknowledge your review</h2><p>' + esc(d.acknowledgmentText) + '</p>' + field('Your comments <span class="opt">(optional)</span>', area('akText', '', 4)) + '<div class="actions"><button class="btn btn-primary" id="akSave">Acknowledge</button></div></div>';
      if (r.acknowledgment) html += '<div class="card"><h2>Employee acknowledgment</h2><p class="small muted">' + esc(fmtWhen(r.acknowledgment.at)) + '. ' + esc(r.acknowledgment.text || '') + '</p>' + (r.acknowledgment.comment ? '<div style="white-space:pre-wrap">' + esc(r.acknowledgment.comment) + '</div>' : '') + '</div>';
      // management
      var mg = [];
      if (has('reschedule')) mg.push('<div class="grid-3">' + field('Due date', input('mgDue', r.dueDate, 'date')) + field('Meeting', input('mgMeet', dtLocal(r.meetingAt), 'datetime-local')) + field('Meeting place or link', input('mgWhere', r.meetingLocation)) + '</div><button class="btn btn-sm" id="mgResched">Save schedule</button>');
      if (has('reassign')) mg.push(h.directoryPicker('mgRev', 'New reviewer', false) + '<button class="btn btn-sm" id="mgReassign">Change reviewer</button>');
      var btns = [];
      if (has('reopen')) btns.push('<button class="btn btn-sm" data-act="reopen">Reopen for the reviewer</button>');
      if (has('close')) btns.push('<button class="btn btn-sm btn-primary" data-act="close">Close review</button>');
      if (has('cancel')) btns.push('<button class="btn btn-sm btn-danger" data-act="cancel">Cancel review</button>');
      if (mg.length || btns.length) html += '<div class="card no-print"><h2>Manage</h2>' + mg.join('<hr>') + (btns.length ? '<div class="actions" style="margin-top:10px">' + btns.join('') + '</div>' : '') + '</div>';
      if (has('hr_note')) html += '<div class="card no-print"><h2>HR notes <span class="badge owner-hr">HR only</span></h2>' + ((r.hrNotes || []).length ? timeline(r.hrNotes.map(function (n) { return { at: n.at, byName: n.byName, action: 'noted', note: n.text }; })) : '<p class="dim">None.</p>') + field('Add a note', area('hrNote', '', 2)) + '<button class="btn btn-sm" id="hrNoteSave">Add note</button></div>';
      html += '<div class="card"><h2>History</h2>' + timeline(r.history) + '</div>';
      $main.innerHTML = html;

      function act(a, body) { return api('POST', 'performance/reviews/' + r.id + '/actions/' + a, body || {}).then(function () { toast('Saved'); h.navigate(); }).catch(fail); }
      function draftBody() {
        var ratings = Array.prototype.map.call(document.querySelectorAll('#rtTable tbody tr'), function (tr) { var i = tr.dataset.i; return { key: (r.ratings[i] || {}).key || 'row-' + i, label: val('rtL' + i), target: val('rtT' + i), actual: val('rtA' + i), rating: val('rtR' + i) === '' ? null : Number(val('rtR' + i)), comment: val('rtC' + i) }; });
        return { ratings: ratings, overall: val('rvOverall') === '' ? null : Number(val('rvOverall')), strengths: val('rvStr'), development: val('rvDev'), nextSteps: val('rvNext'), comments: val('rvCom') };
      }
      on('rtAdd', 'click', function () { var tb = document.querySelector('#rtTable tbody'); var i = tb.children.length + 100; var tr = document.createElement('tr'); tr.dataset.i = i; tr.innerHTML = '<td>' + input('rtL' + i, '') + '</td><td>' + input('rtT' + i, '') + '</td><td>' + input('rtA' + i, '') + '</td><td><select id="rtR' + i + '">' + scaleOpts(null) + '</select></td><td>' + input('rtC' + i, '') + '</td>'; tb.appendChild(tr); });
      on('rvDraft', 'click', function () { act('save_draft', draftBody()); });
      on('rvShare', 'click', function () { if (confirm('Share this review with ' + r.personName + '? They will be able to read it and asked to acknowledge it.')) act('share', draftBody()); });
      on('saSave', 'click', function () { act('self_assess', { text: val('saText') }); });
      on('akSave', 'click', function () { act('acknowledge', { comment: val('akText') }); });
      on('mgResched', 'click', function () { act('reschedule', { dueDate: val('mgDue'), meetingAt: toIso(val('mgMeet')), meetingLocation: val('mgWhere') }); });
      if (has('reassign')) { h.bindDirectoryPicker('mgRev'); on('mgReassign', 'click', function () { act('reassign', { reviewerUpn: val('mgRevUpn'), reviewerName: val('mgRevName') }); }); }
      on('hrNoteSave', 'click', function () { act('hr_note', { note: val('hrNote') }); });
      $main.querySelectorAll('[data-act]').forEach(function (b) { b.addEventListener('click', function () { var a = b.dataset.act; var note = ''; if (a === 'cancel' || a === 'reopen') { note = prompt(a === 'cancel' ? 'Why is this review cancelled?' : 'What should the reviewer change?') || ''; if (a === 'cancel' && !note) return; } act(a, { note: note }); }); });
    });
  }

  // ---------- Training ----------
  function coursePanel(c) {
    c = c || { requiredFor: {} };
    panel(c.id ? 'Edit course' : 'New course',
      '<div class="grid-2">' + field('Title', input('csTitle', c.title)) + field('Category', select('csCat', trainCfg.categories || [], c.category || '', 'None')) + '</div>' + field('Description', area('csDesc', c.description, 3)) +
      '<div class="grid-3">' + field('Format', select('csFmt', trainCfg.formats || [], c.format || '', 'Not set')) + field('Provider', input('csProv', c.provider)) + field('Link <span class="opt">(https)</span>', input('csUrl', c.url, 'url')) + '</div>' +
      '<div class="grid-3">' + field('Length (minutes)', input('csMin', c.durationMinutes || '', 'number', ' min="0"')) + (credit ? field(esc(credit), input('csCred', c.credits || '', 'number', ' min="0" step="0.25"')) : '') + field('Repeat every (months)', input('csRec', c.recurrenceMonths || '', 'number', ' min="0"'), '0 or blank: once.') + '</div>' +
      field('Due within (days of assignment)', input('csDue', c.dueWithinDays || '', 'number', ' min="0"'), 'Used when an assignment has no session and no due date.') +
      '<h3>Required for</h3><label class="check"><input type="checkbox" id="csAll"' + (c.requiredFor.all ? ' checked' : '') + '> Everyone</label><div class="grid-2">' + field('Departments', multi('csDepts', cfg.departments, c.requiredFor.departments)) + field('Job titles', multi('csTitles', cfg.jobTitles || [], c.requiredFor.titles)) + '</div>' +
      '<label class="check"><input type="checkbox" id="csActive"' + (c.active !== false ? ' checked' : '') + '> Active</label>',
      '<button class="btn btn-primary" id="csSave">Save course</button>');
    on('csSave', 'click', function () {
      var body = { title: val('csTitle'), category: val('csCat'), description: val('csDesc'), format: val('csFmt'), provider: val('csProv'), url: val('csUrl'), durationMinutes: val('csMin'), credits: credit ? val('csCred') : 0, recurrenceMonths: val('csRec'), dueWithinDays: val('csDue'), requiredFor: { all: val('csAll') === true, departments: multiVal('csDepts'), titles: multiVal('csTitles') }, active: val('csActive') === true };
      api(c.id ? 'PUT' : 'POST', 'training/courses' + (c.id ? '/' + c.id : ''), body).then(function () { toast('Course saved'); closePanel(); h.navigate(); }).catch(fail);
    });
  }
  function sessionPanel(s, courses) {
    s = s || {};
    panel(s.id ? 'Edit session' : 'Schedule a session',
      '<div class="grid-2">' + field('Course', select('ssCourse', courses.filter(function (c) { return c.active || c.id === s.courseId; }).map(function (c) { return { v: c.id, l: c.title }; }), s.courseId || '', 'Choose…')) + field('Session title <span class="opt">(defaults to the course)</span>', input('ssTitle', s.title)) + '</div>' +
      '<div class="grid-3">' + field('Starts', input('ssStart', dtLocal(s.start), 'datetime-local')) + field('Ends <span class="opt">(defaults to the course length)</span>', input('ssEnd', dtLocal(s.end), 'datetime-local')) + field(esc(V('location')), '<select id="ssStore">' + storeOpts(s.storeId) + '</select>') + '</div>' +
      '<div class="grid-3">' + field('Room or place', input('ssWhere', s.location)) + field('Online meeting link', input('ssJoin', s.joinUrl, 'url')) + field('Instructor', input('ssInst', s.instructor)) + '</div>' +
      '<div class="grid-3">' + field('Capacity <span class="opt">(0 for none)</span>', input('ssCap', s.capacity || '', 'number', ' min="0"')) + '</div>' + field('Notes', area('ssNotes', s.notes, 2)) +
      (s.id ? '<label class="check"><input type="checkbox" id="ssCancel"' + (s.cancelled ? ' checked' : '') + '> Cancelled</label>' : ''),
      '<button class="btn btn-primary" id="ssSave">Save session</button>');
    on('ssSave', 'click', function () {
      var body = { courseId: val('ssCourse'), title: val('ssTitle'), start: toIso(val('ssStart')), end: toIso(val('ssEnd')), storeId: val('ssStore'), location: val('ssWhere'), joinUrl: val('ssJoin'), instructor: val('ssInst'), capacity: val('ssCap'), notes: val('ssNotes'), cancelled: s.id ? val('ssCancel') === true : false };
      api(s.id ? 'PUT' : 'POST', 'training/sessions' + (s.id ? '/' + s.id : ''), body).then(function () { toast('Session saved'); closePanel(); h.navigate(); }).catch(fail);
    });
  }

  function trainingPage(_, q) {
    q = q || {}; var tab = q.tab || 'assignments';
    var head = '<div class="page-head"><div><h1>Training</h1><p class="muted">The course catalog, the training calendar, who is assigned what, and completions.' + (trainCfg.requireVerification ? ' Completions an employee reports wait for HR or a manager to verify them.' : '') + '</p></div><div class="actions">' + (can('hr') ? '<a class="btn btn-sm" href="/api/export/training.csv">Export completions</a>' : '') + '<a class="btn btn-sm" href="#/calendar">Calendar</a></div></div>' +
      tabs([['assignments', 'Assignments'], ['assign', 'Assign training'], ['sessions', 'Sessions'], ['courses', 'Courses']], tab, '#/training');
    var work;
    if (tab === 'courses') {
      work = api('GET', 'training/courses').then(function (r) {
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Courses</h2>' + (can('hr') ? '<button class="btn btn-sm btn-primary" id="csNew">New course</button>' : '') + '</div>' +
          table(['Course', 'Category', 'Format', credit || 'Length', 'Repeats', 'Required for', ''], r.value.map(function (c) { var a = c.requiredFor || {}; return '<tr><td><strong>' + esc(c.title) + '</strong>' + (c.active ? '' : ' ' + badge('Inactive')) + (c.url ? ' <a href="' + esc(c.url) + '" target="_blank" rel="noopener">Open</a>' : '') + '<div class="dim">' + esc(c.description || '') + '</div></td><td>' + esc(c.category || '') + '</td><td>' + esc(c.format || '') + '</td><td>' + esc(credit ? c.credits || '' : (c.durationMinutes ? c.durationMinutes + ' min' : '')) + '</td><td>' + esc(c.recurrenceMonths ? 'Every ' + c.recurrenceMonths + ' months' : 'Once') + '</td><td>' + esc(a.all ? 'Everyone' : [].concat(a.departments || [], a.titles || []).join(', ')) + '</td><td>' + (can('hr') ? '<button class="btn btn-sm" data-cs="' + esc(c.id) + '">Edit</button>' : '') + '</td></tr>'; }), 'No courses yet.') + '</div>';
        on('csNew', 'click', function () { coursePanel(null); });
        $main.querySelectorAll('[data-cs]').forEach(function (b) { b.addEventListener('click', function () { coursePanel(r.value.find(function (c) { return c.id === b.dataset.cs; })); }); });
      });
    } else if (tab === 'sessions') {
      work = Promise.all([api('GET', 'training/sessions?from=' + ymd(new Date(Date.now() - 30 * 86400000))), api('GET', 'training/courses')]).then(function (res) {
        var sessions = res[0].value, courses = res[1].value;
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Sessions</h2>' + (can('hr') ? '<button class="btn btn-sm btn-primary" id="ssNew">Schedule a session</button>' : '') + '</div>' +
          table(['Session', 'When', 'Where', 'Instructor', ''], sessions.map(function (s) { return row(['<strong>' + esc(s.title) + '</strong>' + (s.cancelled ? ' ' + badge('Cancelled', 'danger') : ''), esc(fmtWhen(s.start)), esc([s.location, h.storeName(s.storeId)].filter(Boolean).join(', ') || (s.joinUrl ? 'Online' : '')), esc(s.instructor || ''), '<a class="btn btn-sm" href="/api/training/sessions/' + esc(s.id) + '/ics">Add to calendar</a>'], '#/training/sessions/' + s.id); }), 'No sessions scheduled.') + '</div>';
        on('ssNew', 'click', function () { sessionPanel(null, courses); });
        if (q.new && can('hr')) sessionPanel(null, courses);
      });
    } else if (tab === 'assign') {
      work = Promise.all([api('GET', 'training/courses'), api('GET', 'training/sessions?from=' + ymd()), personName(q.person)]).then(function (res) {
        var courses = res[0].value.filter(function (c) { return c.active; }), sessions = res[1].value.filter(function (s) { return !s.cancelled; }), person = res[2];
        $main.innerHTML = head + '<form class="card" id="asForm"><div class="grid-2">' + field('Course', select('asCourse', courses.map(function (c) { return { v: c.id, l: c.title }; }), q.course || '', 'Choose…')) + field('Session <span class="opt">(optional)</span>', '<select id="asSession"><option value="">No session</option></select>') + '</div>' +
          '<div class="grid-2">' + field('Due date <span class="opt">(optional)</span>', input('asDue', '', 'date'), 'Blank: the session date, or the course\'s "due within" days.') + field('Note to the employee', input('asNote', '')) + '</div>' +
          '<h3>Who</h3>' + h.radios('asWho', [['person', 'One person'], ['group', 'A group'], ['required', 'Everyone the course is required for']], person ? 'person' : 'person') +
          '<div id="asPersonBox">' + h.personPicker('asPerson', 'Employee') + '</div><div id="asGroupBox" hidden>' + groupFields('as') + '</div>' +
          '<p class="small muted">People who already have this course open are skipped. You can assign only people you manage.</p><div class="sticky-actions"><button class="btn btn-primary" type="submit">Assign</button></div></form>';
        h.bindPersonPicker('asPerson'); prefillPicker('asPerson', person);
        function sessionsFor() { var c = val('asCourse'); document.getElementById('asSession').innerHTML = '<option value="">No session</option>' + sessions.filter(function (s) { return s.courseId === c; }).map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(fmtWhen(s.start) + (s.location ? ', ' + s.location : '')) + '</option>'; }).join(''); }
        on('asCourse', 'change', sessionsFor); sessionsFor();
        document.querySelectorAll('input[name="asWho"]').forEach(function (r) { r.addEventListener('change', function () { var w = h.radioVal('asWho'); document.getElementById('asPersonBox').hidden = w !== 'person'; document.getElementById('asGroupBox').hidden = w !== 'group'; }); });
        on('asForm', 'submit', function (e) {
          e.preventDefault();
          var w = h.radioVal('asWho'), body = { courseId: val('asCourse'), sessionId: val('asSession'), dueDate: val('asDue'), note: val('asNote') };
          if (w === 'person') { if (!pickedPerson('asPerson')) { toast('Choose the employee.', true); return; } body.filter = { personIds: [pickedPerson('asPerson')] }; }
          else if (w === 'group') { var g = groupValue('as'); body.filter = g.filter; body.everyone = g.everyone; }
          else body.required = true;
          api('POST', 'training/assign', body).then(function (r) { resultToast(r, 'assignment'); if (r.created) location.hash = '#/training?tab=assignments&courseId=' + encodeURIComponent(body.courseId); }).catch(fail);
        });
      });
    } else {
      var status = q.status || 'open';
      var qs = 'training/assignments?scope=team&status=' + (status === 'all' ? '' : status) + (q.courseId ? '&courseId=' + encodeURIComponent(q.courseId) : '') + (q.storeId ? '&storeId=' + encodeURIComponent(q.storeId) : '');
      work = Promise.all([api('GET', qs), api('GET', 'training/courses')]).then(function (res) {
        var r = res[0], courses = res[1].value;
        $main.innerHTML = head + '<div class="card"><div class="row"><div class="field col"><label>Status</label>' + select('taStatus', [{ v: 'open', l: 'Open' }, { v: 'overdue', l: 'Overdue' }, { v: 'pending_verification', l: 'Awaiting verification' }, { v: 'completed', l: 'Completed' }, { v: 'waived', l: 'Waived' }, { v: 'all', l: 'All' }], status) + '</div><div class="field col"><label>Course</label>' + select('taCourse', courses.map(function (c) { return { v: c.id, l: c.title }; }), q.courseId || '', 'All courses') + '</div><div class="field col"><label>' + esc(V('location')) + '</label><select id="taStore">' + storeOpts(q.storeId) + '</select></div></div>' +
          '<p class="muted small">' + r.count + ' shown.</p>' + table(['Employee', 'Course', 'Due', 'Status', 'Completed', ''], r.value.map(function (a) { return row(['<strong>' + esc(a.personName) + '</strong><div class="dim">' + esc([h.storeName(a.storeId), a.department].filter(Boolean).join(' · ')) + '</div>', esc(a.courseTitle), esc(fmtDate(a.dueDate)), assignmentBadge(a), esc(fmtDate(a.completedOn)) + (a.evidence ? ' ' + badge('Proof', 'ok') : ''), a.status === 'pending_verification' ? '<button class="btn btn-sm btn-primary" data-verify="' + esc(a.id) + '">Verify</button>' : ''], '#/training/assignments/' + a.id); }), 'No assignments match.') + '</div>';
        ['taStatus', 'taCourse', 'taStore'].forEach(function (id) { on(id, 'change', function () { location.hash = '#/training?tab=assignments&status=' + val('taStatus') + '&courseId=' + encodeURIComponent(val('taCourse')) + '&storeId=' + encodeURIComponent(val('taStore')); }); });
        $main.querySelectorAll('[data-verify]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); api('POST', 'training/assignments/' + b.dataset.verify + '/actions/verify', {}).then(function (x) { toast('Verified' + (x.next ? '. Renewal due ' + fmtDate(x.next.dueDate) : '')); h.navigate(); }).catch(fail); }); });
      });
    }
    return work.then(function () { bindTabs(); h.bindRowLinks(); });
  }

  function sessionPage(id) {
    return Promise.all([api('GET', 'training/sessions'), api('GET', 'training/courses')]).then(function (res) {
      var s = res[0].value.find(function (x) { return x.id === id; });
      if (!s) { $main.innerHTML = '<div class="alert warn">That session was not found.</div>'; return; }
      var c = res[1].value.find(function (x) { return x.id === s.courseId; }) || {};
      var att = can('manager') ? api('GET', 'training/assignments?sessionId=' + encodeURIComponent(id)).catch(function () { return { value: [] }; }) : Promise.resolve({ value: [] });
      return att.then(function (a) {
        $main.innerHTML = '<div class="page-head"><div><h1>' + esc(s.title) + (s.cancelled ? ' ' + badge('Cancelled', 'danger') : '') + '</h1><p class="muted">' + esc(fmtWhen(s.start) + ' to ' + fmtTime(s.end)) + '</p></div><div class="actions"><a class="btn btn-sm" href="/api/training/sessions/' + esc(s.id) + '/ics">Add to calendar</a>' + (can('hr') ? '<button class="btn btn-sm" id="ssEdit">Edit</button><a class="btn btn-sm btn-primary" href="#/training?tab=assign&course=' + esc(s.courseId) + '">Assign people</a>' : '') + '</div></div>' +
          '<div class="card">' + h.kv([['Course', c.title], ['Where', [s.location, h.storeName(s.storeId)].filter(Boolean).join(', ')], ['Online', s.joinUrl ? '<a href="' + esc(s.joinUrl) + '" target="_blank" rel="noopener">Join link</a>' : '', true], ['Instructor', s.instructor], ['Capacity', s.capacity ? s.capacity + (a.value.length ? ' (' + a.value.length + ' assigned)' : '') : ''], [credit, c.credits || ''], ['Notes', s.notes]]) + (c.description ? '<p>' + esc(c.description) + '</p>' : '') + '</div>' +
          (a.value.length ? '<div class="card"><div class="card-head"><h2>Assigned to this session</h2></div>' + table(['Employee', 'Status', 'Completed'], a.value.map(function (x) { return row([esc(x.personName), assignmentBadge(x), esc(fmtDate(x.completedOn))], '#/training/assignments/' + x.id); })) + '</div>' : '');
        on('ssEdit', 'click', function () { sessionPanel(s, res[1].value); });
        h.bindRowLinks();
      });
    });
  }

  function assignmentPage(id) {
    return api('GET', 'training/assignments/' + encodeURIComponent(id)).then(function (d) {
      var a = d.assignment, c = d.course || {}, s = d.session;
      var open = a.status === 'assigned' || a.status === 'pending_verification';
      var html = '<div class="page-head"><div><h1>' + esc(a.courseTitle) + ' ' + assignmentBadge(a) + '</h1><p class="muted">' + esc(a.personName) + '</p></div><div class="actions">' + (a.status === 'assigned' && (d.isSelf || d.canManage) ? '<button class="btn btn-primary btn-sm" id="aDone">Mark complete</button>' : '') + (s ? '<a class="btn btn-sm" href="/api/training/sessions/' + esc(s.id) + '/ics">Add session to calendar</a>' : '') + '</div></div>' +
        '<div class="card">' + h.kv([['Due', fmtDate(a.dueDate)], ['Session', s ? fmtWhen(s.start) + (s.location ? ', ' + s.location : '') : ''], ['Course link', c.url ? '<a href="' + esc(c.url) + '" target="_blank" rel="noopener">Open the course</a>' : '', true], [credit, a.credits || ''], ['Assigned by', a.assignedByName + ', ' + fmtDate(a.assignedAt)], ['Note', a.note], ['Completed on', fmtDate(a.completedOn)], ['Completion note', a.completionNote], ['Verified', a.verifiedAt ? fmtWhen(a.verifiedAt) + ' by ' + a.verifiedBy : ''], ['Proof', a.evidence ? '<a href="/api/training/assignments/' + esc(a.id) + '/evidence">' + esc(a.evidence.name) + '</a>' : '', true]]) + (c.description ? '<p>' + esc(c.description) + '</p>' : '') + '</div>';
      if (d.canManage) {
        var b = [];
        if (a.status === 'pending_verification') b.push('<button class="btn btn-sm btn-primary" data-ta="verify">Verify completion</button><button class="btn btn-sm" data-ta="reject">Send back</button>');
        if (open) b.push('<button class="btn btn-sm" data-ta="due">Change due date</button><button class="btn btn-sm" data-ta="waive">Waive</button><button class="btn btn-sm btn-danger" data-ta="cancel">Cancel</button>');
        if (!open) b.push('<button class="btn btn-sm" data-ta="reopen">Reopen</button>');
        if (a.status === 'completed') b.push('<button class="btn btn-sm" id="aRedo">Correct the completion</button>');
        html += '<div class="card no-print"><h2>Manage</h2><div class="actions">' + b.join('') + '</div></div>';
      }
      html += '<div class="card"><h2>History</h2>' + timeline(a.history) + '</div>';
      $main.innerHTML = html;
      on('aDone', 'click', function () { completePanel(a, d.canManage); });
      on('aRedo', 'click', function () { completePanel(a, true); });
      $main.querySelectorAll('[data-ta]').forEach(function (btn) { btn.addEventListener('click', function () {
        var act = btn.dataset.ta, body = {};
        if (act === 'due') { body.dueDate = prompt('New due date (YYYY-MM-DD)', a.dueDate || '') || ''; if (!body.dueDate) return; }
        if (act === 'reject' || act === 'waive') { body.note = prompt(act === 'reject' ? 'What is missing?' : 'Why is this course waived?') || ''; if (!body.note) return; }
        api('POST', 'training/assignments/' + a.id + '/actions/' + act, body).then(function (x) { toast('Saved' + (x.next ? '. Renewal due ' + fmtDate(x.next.dueDate) : '')); h.navigate(); }).catch(fail);
      }); });
    });
  }

  // ---------- Applicants ----------
  function postingPanel(p) {
    p = p || {};
    panel(p.id ? 'Edit posting' : 'New posting',
      '<div class="grid-3">' + field('Position title', input('poTitle', p.title)) + field('Department', select('poDept', cfg.departments, p.department || '', 'Any')) + field(esc(V('location')), '<select id="poStore">' + storeOpts(p.storeId) + '</select>') + '</div>' +
      '<div class="grid-3">' + field('Employment type', select('poType', ['Full time', 'Part time', 'Contract', 'Internship', 'Seasonal'], p.employmentType || '', 'Not set')) + '</div>' + field('Description', area('poDesc', p.description, 6)) +
      '<label class="check"><input type="checkbox" id="poOpen"' + (p.open !== false ? ' checked' : '') + '> Open (shown on the careers page)</label>',
      '<button class="btn btn-primary" id="poSave">Save posting</button>');
    on('poSave', 'click', function () {
      api(p.id ? 'PUT' : 'POST', 'postings' + (p.id ? '/' + p.id : ''), { title: val('poTitle'), department: val('poDept'), storeId: val('poStore'), employmentType: val('poType'), description: val('poDesc'), open: val('poOpen') === true }).then(function () { toast('Posting saved'); closePanel(); h.navigate(); }).catch(fail);
    });
  }

  function applicantsPage(_, q) {
    q = q || {}; var tab = q.tab || 'applicants';
    var careersUrl = location.origin + '/careers';
    var head = '<div class="page-head"><div><h1>Applicants</h1><p class="muted">Resumes sent through the careers page, whether or not the person was invited. Each one waits in screening until it passes the file checks and the malware scan; then you release it here and can move a good fit straight into a hire request.</p></div></div>' +
      '<div class="alert info">Public careers page: <a href="/careers" target="_blank" rel="noopener">' + esc(careersUrl) + '</a> <button class="btn btn-sm" id="copyCareers" type="button">Copy link</button><br><span class="small">Link it from the firm\'s website or share it anywhere. Anyone can send a resume there; no sign-in is needed.</span></div>' +
      tabs([['applicants', 'Applicants'], ['screening', 'Screening'], ['postings', 'Open positions']], tab, '#/applicants');
    var work;
    if (tab === 'screening') {
      work = api('GET', 'screening').then(function (r) {
        var cls = { scanning: 'warn', clean: 'ok', blocked: 'danger', scan_failed: 'danger' };
        function kb(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
        $main.innerHTML = head + (r.available ? '' : '<div class="alert warn">The screening area is not set up on this portal yet, so the careers page is not accepting resumes.</div>') +
          '<div class="card"><div class="card-head"><h2>Screening</h2></div><p class="small muted">New submissions are kept apart from the portal until they pass two checks: the file content check (PDF, Word or text with no macros, scripts or embedded files) and the malware scan. Files cannot be opened here. Submissions not released within ' + esc(r.retentionDays) + ' days are deleted.</p>' +
          table(['Applicant', 'Position', 'Received', 'File', 'Status', ''], r.value.map(function (x) {
            return '<tr><td><strong>' + esc(x.name) + '</strong><div class="dim">' + esc(x.email) + '</div></td><td>' + esc(x.positionTitle) + '</td><td>' + esc(fmtDate(x.createdAt)) + '</td><td>' + esc(x.file.removed ? 'Deleted' : (x.file.name + ' · ' + kb(x.file.size))) + '</td><td>' + badge(x.stateLabel, cls[x.state]) + '</td><td>' +
              (x.releasable ? '<button class="btn btn-sm btn-primary" data-rel="' + esc(x.id) + '">Release to applicants</button> ' : '') + '<button class="btn btn-sm" data-dis="' + esc(x.id) + '">Discard</button></td></tr>';
          }), 'Nothing waiting in screening.') + '</div>';
        $main.querySelectorAll('[data-rel]').forEach(function (b) { b.addEventListener('click', function () { api('POST', 'screening/' + encodeURIComponent(b.dataset.rel) + '/release', {}).then(function (res) { toast('Released to applicants'); location.hash = res.next; }).catch(fail); }); });
        $main.querySelectorAll('[data-dis]').forEach(function (b) { b.addEventListener('click', function () { if (!confirm('Discard this submission and its file? This cannot be undone.')) return; api('DELETE', 'screening/' + encodeURIComponent(b.dataset.dis)).then(function () { toast('Discarded'); h.navigate(); }).catch(fail); }); });
      });
    } else if (tab === 'postings') {
      work = api('GET', 'postings').then(function (r) {
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Positions</h2><button class="btn btn-sm btn-primary" id="poNew">New posting</button></div><p class="small muted">Open positions appear on the careers page. Applicants can always send a general application too.</p>' +
          table(['Position', 'Department', V('location'), 'Type', 'Status', ''], r.value.map(function (p) { return '<tr><td><strong>' + esc(p.title) + '</strong></td><td>' + esc(p.department) + '</td><td>' + esc(h.storeName(p.storeId)) + '</td><td>' + esc(p.employmentType) + '</td><td>' + (p.open ? badge('Open', 'ok') : badge('Closed')) + '</td><td><button class="btn btn-sm" data-po="' + esc(p.id) + '">Edit</button> <a class="btn btn-sm" href="#/applicants?status=all&postingId=' + esc(p.id) + '">Applicants</a></td></tr>'; }), 'No positions posted. General applications still come in.') + '</div>';
        on('poNew', 'click', function () { postingPanel(null); });
        $main.querySelectorAll('[data-po]').forEach(function (b) { b.addEventListener('click', function () { postingPanel(r.value.find(function (p) { return p.id === b.dataset.po; })); }); });
      });
    } else {
      var st = q.status || 'open';
      work = Promise.all([api('GET', 'applicants?status=' + encodeURIComponent(st) + '&q=' + encodeURIComponent(q.q || '') + (q.postingId ? '&postingId=' + encodeURIComponent(q.postingId) : '')), api('GET', 'postings')]).then(function (res) {
        var r = res[0], statuses = r.statuses;
        $main.innerHTML = head + '<div class="card"><div class="row"><div class="field col" style="flex:2"><label>Search</label><input type="search" id="apQ" value="' + esc(q.q || '') + '" placeholder="Name, email or position"></div><div class="field col"><label>Status</label>' + select('apStatus', [{ v: 'open', l: 'Open (not closed)' }].concat(Object.keys(statuses).map(function (k) { return { v: k, l: statuses[k] }; }), [{ v: 'all', l: 'All' }]), st) + '</div><div class="field col"><label>Position</label>' + select('apPost', [{ v: 'general', l: 'General applications' }].concat(res[1].value.map(function (p) { return { v: p.id, l: p.title }; })), q.postingId || '', 'All positions') + '</div></div>' +
          '<p class="muted small">' + r.count + ' shown.' + (r.retentionDays ? ' Applicants not moved to hire are deleted ' + r.retentionDays + ' days after their last update.' : '') + '</p>' +
          table(['Applicant', 'Position', 'Received', 'Status', 'Rating'], r.value.map(function (c) { return row(['<strong>' + esc(c.name) + '</strong><div class="dim">' + esc([c.email, c.phone].filter(Boolean).join(' · ')) + '</div>', esc(c.positionTitle) + (c.storeId ? '<div class="dim">' + esc(h.storeName(c.storeId)) + '</div>' : ''), esc(fmtDate(c.createdAt)), badge(c.statusLabel, { new: 'hire', interview: 'warn', offer: 'warn', hired: 'ok', declined: 'neutral', withdrawn: 'neutral' }[c.status]), c.rating ? esc('★'.repeat(c.rating)) : ''], '#/applicants/' + c.id); }), 'No applicants match.') + '</div>';
        function go() { location.hash = '#/applicants?status=' + val('apStatus') + '&postingId=' + encodeURIComponent(val('apPost')) + '&q=' + encodeURIComponent(val('apQ')); }
        on('apStatus', 'change', go); on('apPost', 'change', go); on('apQ', 'keydown', function (e) { if (e.key === 'Enter') go(); });
      });
    }
    return work.then(function () {
      bindTabs(); h.bindRowLinks();
      on('copyCareers', 'click', function () { if (navigator.clipboard) navigator.clipboard.writeText(careersUrl).then(function () { toast('Link copied'); }); });
    });
  }

  function applicantPage(id) {
    return api('GET', 'applicants/' + encodeURIComponent(id)).then(function (d) {
      var c = d.applicant, statuses = d.statuses;
      var warn = d.peopleMatches.map(function (m) { return '<li><a href="#/people/' + esc(m.id) + '">' + esc(m.name) + '</a> (' + esc(m.reasons.join(', ')) + '), ' + esc(m.status) + (m.rehireEligible === 'no' ? ' <strong>Not eligible for rehire.</strong>' : '') + '</li>'; }).join('');
      $main.innerHTML = '<div class="page-head"><div><h1>' + esc(c.firstName + ' ' + c.lastName) + ' ' + badge(c.statusLabel, c.status === 'hired' ? 'ok' : 'neutral') + '</h1><p class="muted">' + esc(c.positionTitle) + ' · received ' + esc(fmtWhen(c.createdAt)) + '</p></div><div class="actions">' +
        (c.resume ? '<a class="btn btn-sm" href="/api/applicants/' + esc(c.id) + '/resume">Download resume</a>' : '') + (c.personId ? '<a class="btn btn-sm" href="#/people/' + esc(c.personId) + '">Person record</a>' : '<button class="btn btn-sm btn-primary" id="apHire">Start a hire request</button>') + '<button class="btn btn-sm btn-danger" id="apDelete">Delete</button></div></div>' +
        (warn ? '<div class="alert warn"><strong>This applicant matches people already on record:</strong><ul>' + warn + '</ul></div>' : '') +
        (d.otherApplications.length ? '<div class="alert info">Also applied: ' + d.otherApplications.map(function (o) { return '<a href="#/applicants/' + esc(o.id) + '">' + esc(o.positionTitle) + ' (' + esc(fmtDate(o.createdAt)) + ')</a>'; }).join(', ') + '</div>' : '') +
        '<div class="row"><div class="col card"><h2>Applicant</h2>' + h.kv([['Email', '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>', true], ['Phone', c.phone], ['Preferred ' + V('location').toLowerCase(), h.storeName(c.storeId)], ['Profile', c.linkedIn ? '<a href="' + esc(c.linkedIn) + '" target="_blank" rel="noopener noreferrer">' + esc(c.linkedIn) + '</a>' : '', true], ['Resume', c.resume ? c.resume.name + ' (' + Math.max(1, Math.round(c.resume.size / 1024)) + ' KB)' : ''], ['Consent', c.consentAt ? fmtWhen(c.consentAt) : '']]) +
        (c.message ? '<h3>Message</h3><div style="white-space:pre-wrap">' + esc(c.message) + '</div>' : '') + '</div>' +
        '<div class="col card"><h2>Review</h2>' + field('Status', select('apSt', Object.keys(statuses).filter(function (k) { return k !== 'hired' || c.status === 'hired'; }).map(function (k) { return { v: k, l: statuses[k] }; }), c.status)) + field('Rating', select('apRate', [1, 2, 3, 4, 5].map(function (n) { return { v: n, l: '★'.repeat(n) }; }), c.rating || '', 'Not rated')) +
        field('Position', select('apPos', [{ v: 'general', l: 'General application' }].concat(d.postings.map(function (p) { return { v: p.id, l: p.title + (p.open ? '' : ' (closed)') }; })), c.postingId)) + field('Add a note', area('apNote', '', 3)) + '<button class="btn btn-primary" id="apSave">Save</button></div></div>' +
        '<div class="card"><h2>Notes</h2>' + ((c.notes || []).length ? timeline(c.notes.map(function (n) { return { at: n.at, byName: n.byName, action: 'noted', note: n.text }; })) : '<p class="dim">No notes yet.</p>') + '</div>' +
        '<div class="card"><h2>History</h2>' + timeline(c.history) + '</div>';
      on('apSave', 'click', function () {
        var body = { status: val('apSt'), rating: val('apRate') === '' ? null : Number(val('apRate')), note: val('apNote') };
        if (val('apPos') !== c.postingId) body.postingId = val('apPos');
        api('PATCH', 'applicants/' + c.id, body).then(function () { toast('Saved'); h.navigate(); }).catch(fail);
      });
      on('apHire', 'click', function () { if (!confirm('Create a person record for ' + c.firstName + ' ' + c.lastName + ' and open the hire form?')) return; api('POST', 'applicants/' + c.id + '/hire', {}).then(function (r) { location.hash = r.next; }).catch(fail); });
      on('apDelete', 'click', function () { if (!confirm('Delete this applicant and their resume? This cannot be undone.')) return; api('DELETE', 'applicants/' + c.id).then(function () { toast('Deleted'); location.hash = '#/applicants'; }).catch(fail); });
    });
  }

  // ---------- evaluations (reviewers answer questionnaires; HR collects them by cycle) ----------
  function evalBadge(e) { return badge(e.statusLabel || e.status, { assigned: 'neutral', draft: 'warn', submitted: 'ok', withdrawn: 'neutral' }[e.status] || 'neutral') + (e.overdue ? ' ' + badge('Overdue', 'danger') : ''); }
  function evaluationsPage(_, q) {
    var tab = q.tab || (can('hr') ? 'cycles' : 'mine');
    var head = '<div class="page-head"><div><h1>Evaluations</h1><p class="muted">Questionnaires reviewers fill about colleagues. Only HR reads the answers; the person evaluated sees the review written from them.</p></div><div class="actions">' + (can('hr') ? '<button class="btn btn-sm btn-primary" id="ecNew">New cycle</button>' : '') + '</div></div>' +
      (can('hr') ? tabs([['cycles', 'Cycles'], ['mine', 'Assigned to you']], tab, '#/evaluations') : '');
    var work;
    if (tab === 'cycles' && can('hr')) {
      work = api('GET', 'evaluations/cycles').then(function (r) {
        $main.innerHTML = head + '<div class="card">' + table(['Cycle', 'Due', 'Reviewers', 'People', 'Submitted', 'Status'], r.value.map(function (c) { return row(['<strong>' + esc(c.name) + '</strong>', esc(fmtDate(c.dueDate)), esc(c.reviewers), esc(c.people), esc(c.submitted + ' of ' + c.assigned), badge(c.status === 'open' ? 'Open' : 'Closed', c.status === 'open' ? 'hire' : 'neutral')], '#/evaluations/cycles/' + c.id); }), 'No cycles yet. Start one for the next review season.') + '</div>';
      });
    } else {
      work = api('GET', 'evaluations/mine?state=' + (q.state || 'open')).then(function (r) {
        $main.innerHTML = head + '<div class="card"><div class="card-head"><h2>Assigned to you</h2>' + select('emState', [{ v: 'open', l: 'To do' }, { v: 'all', l: 'All' }], q.state || 'open') + '</div>' +
          table(['Person', 'Form', 'Cycle', 'Due', 'Status'], r.value.map(function (e) { return row(['<strong>' + esc(e.personName) + '</strong><div class="dim">' + esc(e.personTitle || '') + '</div>', esc(e.formLabel), esc(e.cycleName), esc(fmtDate(e.dueDate)), evalBadge(e)], '#/evaluations/item/' + e.id); }), 'Nothing to evaluate right now.') + '</div>';
        on('emState', 'change', function () { location.hash = '#/evaluations?tab=mine&state=' + val('emState'); });
      });
    }
    return work.then(function () { bindTabs(); h.bindRowLinks(); on('ecNew', 'click', function () { cyclePanel(null); }); });
  }
  function cyclePanel(c) {
    c = c || {};
    panel(c.id ? 'Edit cycle' : 'New evaluation cycle', field('Name', input('ecName', c.name || '', 'text', ' placeholder="2027 annual evaluations"')) + field('Due date', input('ecDue', c.dueDate || '', 'date')) +
      field('Instructions for reviewers <span class="opt">(optional)</span>', area('ecInst', c.instructions || '', 4), 'Sent with the assignment email and shown above each evaluation.'), '<button class="btn btn-primary" id="ecSave">Save</button>');
    on('ecSave', 'click', function () {
      api(c.id ? 'PATCH' : 'POST', 'evaluations/cycles' + (c.id ? '/' + c.id : ''), { name: val('ecName'), dueDate: val('ecDue'), instructions: val('ecInst') }).then(function (r) { toast('Saved'); closePanel(); location.hash = '#/evaluations/cycles/' + r.cycle.id; h.navigate(); }).catch(fail);
    });
  }
  function assignPanel(c, forms) {
    var formOpts = forms.map(function (f) { return { v: f.key, l: f.label }; });
    panel('Assign evaluations', h.directoryPicker('asRev', 'Reviewer', true) +
      field('Default form', select('asForm', formOpts, formOpts.length ? formOpts[0].v : ''), 'Change the form per person below, for example the long form for people in the reviewer\'s group and the short form for everyone else.') +
      field('Find people', input('asQ', '', 'search', ' placeholder="Filter by name, title or department"')) + '<div id="asList" class="dim">Loading people…</div>' +
      '<label class="check"><input type="checkbox" id="asNotify" checked> Email the reviewer their list</label>', '<button class="btn btn-primary" id="asSave">Assign</button>');
    h.bindDirectoryPicker('asRev');
    var list = [];
    api('GET', 'people?status=active').then(function (r) {
      list = r.value;
      function draw() {
        var qv = val('asQ').toLowerCase();
        document.getElementById('asList').innerHTML = '<table class="list"><thead><tr><th></th><th>Person</th><th>Form</th></tr></thead><tbody>' + list.map(function (p, i) {
          var txt = (p.firstName + ' ' + p.lastName + ' ' + (p.title || '') + ' ' + (p.department || '')).toLowerCase();
          return '<tr' + (qv && txt.indexOf(qv) < 0 ? ' hidden' : '') + '><td><input type="checkbox" data-as="' + i + '"' + (p._on ? ' checked' : '') + '></td><td>' + esc(p.firstName + ' ' + p.lastName) + '<div class="dim">' + esc([p.title, p.department].filter(Boolean).join(' · ')) + '</div></td><td>' + select('asF' + i, formOpts, p._form || val('asForm')) + '</td></tr>';
        }).join('') + '</tbody></table>';
        document.querySelectorAll('[data-as]').forEach(function (b) { b.addEventListener('change', function () { list[b.dataset.as]._on = b.checked; }); });
        list.forEach(function (p, i) { on('asF' + i, 'change', function () { p._form = val('asF' + i); }); });
      }
      draw(); on('asQ', 'input', draw); on('asForm', 'change', function () { list.forEach(function (p) { p._form = ''; }); draw(); });
    }).catch(fail);
    on('asSave', 'click', function () {
      var upn = val('asRevUpn');
      if (!upn) return toast('Choose the reviewer.', true);
      var items = list.map(function (p, i) { return p._on ? { reviewerUpn: upn, reviewerName: val('asRevName'), personId: p.id, formKey: val('asF' + i) || val('asForm') } : null; }).filter(Boolean);
      if (!items.length) return toast('Tick the people this reviewer evaluates.', true);
      api('POST', 'evaluations/cycles/' + c.id + '/assign', { items: items, notify: val('asNotify') === true }).then(function (r) { resultToast(r, 'evaluation'); closePanel(); h.navigate(); }).catch(fail);
    });
  }
  function cyclePage(id) {
    return Promise.all([api('GET', 'evaluations/cycles/' + encodeURIComponent(id)), api('GET', 'evaluations/forms')]).then(function (res) {
      var d = res[0], c = d.cycle, forms = res[1].value, open = c.status === 'open';
      var byPerson = {};
      d.evaluations.forEach(function (e) { if (e.status === 'withdrawn') return; var p = byPerson[e.personId] = byPerson[e.personId] || { id: e.personId, name: e.personName, title: e.personTitle, n: 0, done: 0 }; p.n++; if (e.status === 'submitted') p.done++; });
      var peopleRows = Object.keys(byPerson).map(function (k) { return byPerson[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
      $main.innerHTML = '<div class="page-head"><div><h1>' + esc(c.name) + ' ' + badge(open ? 'Open' : 'Closed', open ? 'hire' : 'neutral') + '</h1><p class="muted">Due ' + esc(fmtDate(c.dueDate)) + '</p></div><div class="actions">' +
        (open ? '<button class="btn btn-sm btn-primary" id="ecAssign">Assign evaluations</button><button class="btn btn-sm" id="ecRemind">Remind reviewers</button>' : '') + '<button class="btn btn-sm" id="ecEdit">Edit</button><button class="btn btn-sm" id="ecToggle">' + (open ? 'Close cycle' : 'Reopen cycle') + '</button><a class="btn btn-sm" href="/api/export/evaluations/' + esc(c.id) + '.csv">Export answers</a></div></div>' +
        (c.instructions ? '<div class="alert info" style="white-space:pre-wrap">' + esc(c.instructions) + '</div>' : '') +
        '<div class="row"><div class="col card"><h2>Reviewers</h2>' + table(['Reviewer', 'Submitted'], d.progress.map(function (p) { return row([esc(p.reviewerName) + '<div class="dim">' + esc(p.reviewerUpn) + '</div>', esc(p.submitted + ' of ' + p.assigned)]); }), 'Nobody assigned yet.') + '</div>' +
        '<div class="col card"><h2>People evaluated</h2>' + table(['Person', 'Submitted', ''], peopleRows.map(function (p) { return row(['<strong>' + esc(p.name) + '</strong><div class="dim">' + esc(p.title || '') + '</div>', esc(p.done + ' of ' + p.n), p.done ? '<span class="link">Read roll-up</span>' : ''], p.done ? '#/evaluations/cycles/' + c.id + '/people/' + p.id : ''); }), 'Nobody yet.') + '</div></div>' +
        '<div class="card"><h2>All evaluations</h2>' + table(['Person', 'Reviewer', 'Form', 'Status', ''], d.evaluations.map(function (e) {
          var b = [];
          if (e.status === 'submitted') b.push('<button class="btn btn-sm" data-ev-act="reopen" data-ev="' + esc(e.id) + '">Reopen</button>');
          if (e.status !== 'withdrawn') b.push('<button class="btn btn-sm btn-danger" data-ev-act="withdraw" data-ev="' + esc(e.id) + '">Withdraw</button>');
          return row([esc(e.personName), esc(e.reviewerName), esc(e.formLabel), evalBadge(e), b.join(' ')]);
        }), 'Nothing assigned yet.') + '</div>';
      h.bindRowLinks();
      on('ecAssign', 'click', function () { assignPanel(c, forms); });
      on('ecEdit', 'click', function () { cyclePanel(c); });
      on('ecToggle', 'click', function () { api('PATCH', 'evaluations/cycles/' + c.id, { status: open ? 'closed' : 'open' }).then(function () { toast(open ? 'Closed. Reviewers can no longer answer.' : 'Reopened'); h.navigate(); }).catch(fail); });
      on('ecRemind', 'click', function () { api('POST', 'evaluations/cycles/' + c.id + '/remind', {}).then(function (r) { toast('Reminded ' + r.reviewers + ' reviewer' + (r.reviewers === 1 ? '' : 's') + (r.sent < r.reviewers ? ' (mail is off or failed for some)' : '')); }).catch(fail); });
      $main.querySelectorAll('[data-ev-act]').forEach(function (b) { b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (b.dataset.evAct === 'withdraw' && !confirm('Withdraw this evaluation? The reviewer will no longer see it.')) return;
        api('POST', 'evaluations/item/' + b.dataset.ev + '/actions/' + b.dataset.evAct, {}).then(function () { toast('Saved'); h.navigate(); }).catch(fail);
      }); });
    });
  }
  function rollupPage(cycleId, _q, personId) {
    return api('GET', 'evaluations/cycles/' + encodeURIComponent(cycleId) + '/rollup/' + encodeURIComponent(personId)).then(function (d) {
      var section = '';
      var body = d.questions.map(function (q) {
        var headHtml = q.section && q.section !== section ? '<h2>' + esc(q.section) + '</h2>' : '';
        section = q.section || section;
        var counts = q.kind === 'choice' ? '<p>' + q.options.map(function (o) { return badge(o + ': ' + (q.counts[o] || 0), q.counts[o] ? 'hire' : 'neutral'); }).join(' ') + '</p>' : '';
        return headHtml + '<div class="card"><h3>' + esc(q.text) + '</h3>' + counts + (q.responses.length ? '<ul class="timeline">' + q.responses.map(function (r) { return '<li><div class="when">' + esc(r.reviewerName) + '</div><div>' + (r.value && q.kind === 'choice' ? '<strong>' + esc(r.value) + '</strong> ' : '') + '<div class="note" style="white-space:pre-wrap">' + esc(q.kind === 'text' ? r.value : r.comment || '') + '</div></div></li>'; }).join('') + '</ul>' : '<p class="dim">No answers.</p>') + '</div>';
      }).join('');
      $main.innerHTML = '<div class="page-head"><div><h1>' + esc(d.personName) + '</h1><p class="muted">' + esc(d.cycle.name) + ' · ' + d.submitted + ' submitted' + (d.pending ? ', ' + d.pending + ' still out' : '') + (d.personTitle ? ' · ' + esc(d.personTitle) : '') + '</p></div><div class="actions"><a class="btn btn-sm" href="#/evaluations/cycles/' + esc(d.cycle.id) + '">Back to the cycle</a><button class="btn btn-sm" data-print>Print</button></div></div>' +
        '<div class="alert info">For HR. Use these answers to write the review the employee sees. Do not share this page with the person evaluated.</div>' + body;
    });
  }
  function evaluationPage(id) {
    return api('GET', 'evaluations/item/' + encodeURIComponent(id)).then(function (d) {
      var e = d.evaluation, f = e.form || { questions: [] }, edit = d.canAnswer, section = '';
      var qs = f.questions.map(function (q, i) {
        var a = e.answers[q.key] || {};
        var headHtml = q.section && q.section !== section ? '<h2>' + esc(q.section) + '</h2>' : '';
        section = q.section || section;
        var inner;
        if (q.kind === 'choice') inner = '<div class="radios">' + q.options.map(function (o) { return '<label class="check"><input type="radio" name="q' + i + '" value="' + esc(o) + '"' + (a.value === o ? ' checked' : '') + (edit ? '' : ' disabled') + '> ' + esc(o) + '</label>'; }).join(' ') + '</div>' + (q.comment ? field('Comments', edit ? area('qc' + i, a.comment, 2) : '<div style="white-space:pre-wrap">' + esc(a.comment || '') + '</div>') : '');
        else inner = edit ? area('qt' + i, a.value, 4) : '<div style="white-space:pre-wrap">' + esc(a.value || '') + '</div>';
        return headHtml + '<div class="field"><label>' + esc(q.text) + (q.required ? ' <span class="req">*</span>' : '') + '</label>' + (q.help ? '<div class="hint">' + esc(q.help) + '</div>' : '') + inner + '</div>';
      }).join('');
      $main.innerHTML = '<div class="page-head"><div><h1>' + esc(e.formLabel) + ': ' + esc(e.personName) + ' ' + evalBadge(e) + '</h1><p class="muted">' + esc([e.personTitle, e.hireDate ? 'Hired ' + fmtDate(e.hireDate) : '', d.cycle ? d.cycle.name : '', 'Due ' + fmtDate(e.dueDate)].filter(Boolean).join(' · ')) + '</p></div><div class="actions"><button class="btn btn-sm" data-print>Print</button></div></div>' +
        (d.cycle && d.cycle.instructions ? '<div class="alert info" style="white-space:pre-wrap">' + esc(d.cycle.instructions) + '</div>' : '') + (f.intro ? '<p>' + esc(f.intro) + '</p>' : '') +
        '<div class="card">' + qs + (edit ? '<div class="actions"><button class="btn" id="evDraft">Save draft</button><button class="btn btn-primary" id="evSubmit">Submit to HR</button></div><p class="small muted">Your answers go to HR only. ' + esc(e.personName.split(' ')[0]) + ' does not see this evaluation.</p>' : (e.status === 'submitted' ? '<p class="small muted">Submitted ' + esc(fmtWhen(e.submittedAt)) + '. Ask HR to reopen it if you need to change an answer.</p>' : '')) + '</div>';
      function answers() {
        var out = {};
        f.questions.forEach(function (q, i) {
          if (q.kind === 'choice') { var c = document.querySelector('input[name="q' + i + '"]:checked'); out[q.key] = { value: c ? c.value : '', comment: q.comment ? val('qc' + i) : '' }; }
          else out[q.key] = { value: val('qt' + i) };
        });
        return out;
      }
      on('evDraft', 'click', function () { api('POST', 'evaluations/item/' + e.id + '/answers', { answers: answers() }).then(function () { toast('Draft saved'); }).catch(fail); });
      on('evSubmit', 'click', function () { if (!confirm('Submit this evaluation to HR? You cannot change it afterward unless HR reopens it.')) return; api('POST', 'evaluations/item/' + e.id + '/answers', { answers: answers(), submit: true }).then(function () { toast('Submitted'); location.hash = '#/evaluations?tab=mine'; }).catch(fail); });
    });
  }

  // ---------- person page panel ----------
  function personPanel(p, el) {
    if (!(F.performance || F.training) || !can('manager')) return;
    var calls = [
      F.performance ? api('GET', 'performance/reviews?state=all&personId=' + encodeURIComponent(p.id)).catch(function () { return { value: [] }; }) : Promise.resolve(null),
      F.performance ? api('GET', 'performance/goals?personId=' + encodeURIComponent(p.id)).catch(function () { return { value: [] }; }) : Promise.resolve(null),
      F.training ? api('GET', 'training/assignments?personId=' + encodeURIComponent(p.id)).catch(function () { return { value: [] }; }) : Promise.resolve(null)
    ];
    Promise.all(calls).then(function (r) {
      var current = ['active', 'changing', 'hired'].indexOf(p.status) >= 0;
      var html = '';
      if (r[0]) html += '<div class="card"><div class="card-head"><h2>Reviews</h2>' + (current ? '<a class="btn btn-sm" href="#/performance?schedule=' + esc(p.id) + '">Schedule a review</a>' : '') + '</div>' + table(['Review', 'Due', 'Reviewer', 'Status'], r[0].value.map(function (x) { return row([esc(x.typeLabel), esc(fmtDate(x.dueDate)), esc(x.reviewerName), reviewBadge(x)], '#/performance/reviews/' + x.id); }), 'No reviews you can see.') + '</div>';
      if (r[1]) html += '<div class="card"><div class="card-head"><h2>Goals</h2>' + (current ? '<a class="btn btn-sm" href="#/performance?tab=goals&goal=' + esc(p.id) + '">Set a goal</a>' : '') + '</div>' + goalTable(r[1].value, true) + '</div>';
      if (r[2]) html += '<div class="card"><div class="card-head"><h2>Training</h2>' + (current ? '<a class="btn btn-sm" href="#/training?tab=assign&person=' + esc(p.id) + '">Assign training</a>' : '') + '</div>' + table(['Course', 'Due', 'Status', 'Completed'], r[2].value.map(function (a) { return row([esc(a.courseTitle), esc(fmtDate(a.dueDate)), assignmentBadge(a), esc(fmtDate(a.completedOn))], '#/training/assignments/' + a.id); }), 'No training assigned.') + '</div>';
      el.innerHTML = html;
      el.querySelectorAll('tr[data-href]').forEach(function (tr) { tr.addEventListener('click', function () { location.hash = tr.dataset.href; }); });
      if (r[1]) el.querySelectorAll('tr[data-goal]').forEach(function (tr) { tr.addEventListener('click', function () { goalPanel(r[1].value.find(function (g) { return g.id === tr.dataset.goal; })); }); });
    });
  }

  var routes = [];
  if (F.performance || F.training) routes.push([/^#\/my\/?$/, myWork], [/^#\/calendar\/?$/, calendarView]);
  if (F.performance) routes.push([/^#\/performance\/?$/, performancePage], [/^#\/performance\/reviews\/([^/?]+)$/, reviewPage],
    [/^#\/evaluations\/?$/, evaluationsPage], [/^#\/evaluations\/cycles\/([^/?]+)\/people\/([^/?]+)$/, rollupPage], [/^#\/evaluations\/cycles\/([^/?]+)$/, cyclePage], [/^#\/evaluations\/item\/([^/?]+)$/, evaluationPage]);
  if (F.training) routes.push([/^#\/training\/?$/, trainingPage], [/^#\/training\/assignments\/([^/?]+)$/, assignmentPage], [/^#\/training\/sessions\/([^/?]+)$/, sessionPage]);
  if (F.careers) routes.push([/^#\/applicants\/?$/, applicantsPage], [/^#\/applicants\/([^/?]+)$/, applicantPage]);
  return { routes: routes, personPanel: personPanel };
});
