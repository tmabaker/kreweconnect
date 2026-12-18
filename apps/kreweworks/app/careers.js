/* Public careers page: open positions and a resume drop that needs no invitation and no sign-in. */
(function () {
  'use strict';
  var root = document.getElementById('root');
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function val(id) { var el = document.getElementById(id); return el ? (el.type === 'checkbox' ? el.checked : el.value.trim()) : ''; }
  var info = null;

  function render() {
    var c = info, b = c.branding || {}, s = document.documentElement.style;
    if (b.primary) s.setProperty('--brand', b.primary); if (b.primaryDark) s.setProperty('--brand-dark', b.primaryDark); if (b.accent) s.setProperty('--accent', b.accent);
    document.title = c.title + ' | ' + c.client.name;
    var pre = new URLSearchParams(location.search).get('position') || '';
    var postings = c.postings.map(function (p) {
      return '<details class="posting"><summary>' + esc(p.title) + ' <span class="meta">' + esc([p.department, p.location, p.employmentType].filter(Boolean).join(' · ')) + '</span></summary>' + (p.description ? '<div class="desc">' + esc(p.description) + '</div>' : '') + '<p><button type="button" class="btn btn-sm btn-primary" data-apply="' + esc(p.id) + '">Apply for this position</button></p></details>';
    }).join('');
    root.innerHTML = '<div class="careers-head"><img src="' + esc(b.logo || '/assets/kreweworks-logo.svg') + '" alt="' + esc(c.client.name) + '"><div><h1>' + esc(c.title) + '</h1></div></div>' +
      '<p>' + esc(c.intro) + '</p>' +
      (postings ? '<h2>Open positions</h2>' + postings : '<div class="alert info">There are no specific openings posted right now. You are welcome to send a general application.</div>') +
      '<form class="card" id="cForm" novalidate><h2>Send your resume</h2>' +
      '<div class="field"><label for="cPos">Position</label><select id="cPos"><option value="general">General application</option>' + c.postings.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === pre ? ' selected' : '') + '>' + esc(p.title) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field" id="cInterestBox"><label for="cInterest">What kind of role interests you? <span class="opt">(optional)</span></label><input type="text" id="cInterest" maxlength="160"></div>' +
      '<div class="grid-2"><div class="field"><label for="cFirst">First name <span class="req">*</span></label><input type="text" id="cFirst" autocomplete="given-name" required maxlength="80"></div><div class="field"><label for="cLast">Last name <span class="req">*</span></label><input type="text" id="cLast" autocomplete="family-name" required maxlength="80"></div></div>' +
      '<div class="grid-2"><div class="field"><label for="cEmail">Email <span class="req">*</span></label><input type="email" id="cEmail" autocomplete="email" required maxlength="200"></div><div class="field"><label for="cPhone">Phone <span class="opt">(optional)</span></label><input type="tel" id="cPhone" autocomplete="tel" maxlength="30"></div></div>' +
      '<div class="grid-2">' + (c.askLocation && c.locations.length > 1 ? '<div class="field"><label for="cLoc">Preferred ' + esc(c.locationLabel.toLowerCase()) + ' <span class="opt">(optional)</span></label><select id="cLoc"><option value="">No preference</option>' + c.locations.map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(l.name) + '</option>'; }).join('') + '</select></div>' : '') +
      '<div class="field"><label for="cLink">LinkedIn or portfolio link <span class="opt">(optional)</span></label><input type="url" id="cLink" placeholder="https://" maxlength="300"></div></div>' +
      '<div class="field"><label for="cMsg">Anything you would like us to know <span class="opt">(optional)</span></label><textarea id="cMsg" maxlength="4000"></textarea></div>' +
      '<div class="field"><label for="cFile">Resume <span class="req">*</span></label><input type="file" id="cFile" accept=".pdf,.docx,.txt" required><div class="hint">PDF, Word (.docx) or plain text, without macros or embedded files. Up to ' + Math.round(c.maxBytes / 1048576) + ' MB.</div></div>' +
      '<div class="hp" aria-hidden="true"><label for="cWebsite">Website</label><input type="text" id="cWebsite" tabindex="-1" autocomplete="off"></div>' +
      '<label class="check"><input type="checkbox" id="cConsent"> ' + esc(c.consent) + ' <span class="req">*</span></label>' +
      '<div id="cErr"></div><div class="actions" style="margin-top:14px"><button class="btn btn-primary" type="submit" id="cSend">Send my resume</button></div></form>' +
      (c.eeo ? '<p class="eeo">' + esc(c.eeo) + '</p>' : '');
    var pos = document.getElementById('cPos');
    function syncInterest() { document.getElementById('cInterestBox').hidden = pos.value !== 'general'; }
    pos.addEventListener('change', syncInterest); syncInterest();
    root.querySelectorAll('[data-apply]').forEach(function (b) { b.addEventListener('click', function () { pos.value = b.dataset.apply; syncInterest(); document.getElementById('cForm').scrollIntoView({ behavior: 'smooth' }); document.getElementById('cFirst').focus(); }); });
    document.getElementById('cForm').addEventListener('submit', submit);
  }

  function showErrors(list) { document.getElementById('cErr').innerHTML = list.length ? '<div class="err-list" role="alert">' + list.map(esc).join('<br>') + '</div>' : ''; }

  function submit(e) {
    e.preventDefault();
    var errs = [], file = document.getElementById('cFile').files[0];
    if (!val('cFirst') || !val('cLast')) errs.push('Please enter your first and last name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val('cEmail'))) errs.push('Please enter a valid email address.');
    if (!file) errs.push('Please attach your resume.');
    else if (file.size > info.maxBytes) errs.push('Your resume must be under ' + Math.round(info.maxBytes / 1048576) + ' MB.');
    if (val('cLink') && !/^https:\/\//i.test(val('cLink'))) errs.push('Profile links must start with https://');
    if (!val('cConsent')) errs.push('Please confirm the statement above the button.');
    showErrors(errs); if (errs.length) return;
    var btn = document.getElementById('cSend'); btn.disabled = true; btn.textContent = 'Sending…';
    var fr = new FileReader();
    fr.onload = function () {
      var body = { postingId: val('cPos'), positionInterest: val('cInterest'), firstName: val('cFirst'), lastName: val('cLast'), email: val('cEmail'), phone: val('cPhone'), storeId: val('cLoc'), linkedIn: val('cLink'), message: val('cMsg'), website: val('cWebsite'), consent: val('cConsent') === true,
        resume: { name: file.name, dataBase64: String(fr.result).split(',')[1] || '' } };
      fetch('/api/careers/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { if (!r.ok) throw new Error(b.error || 'Something went wrong. Please try again.'); return b; }); })
        .then(function (b) { root.innerHTML = '<div class="careers-head"><img src="' + esc(info.branding.logo || '/assets/kreweworks-logo.svg') + '" alt="' + esc(info.client.name) + '"><div><h1>' + esc(info.title) + '</h1></div></div><div class="card done"><h2>Thank you, ' + esc(val('cFirst') || body.firstName) + '.</h2><p>' + esc(b.message) + '</p></div>'; window.scrollTo(0, 0); })
        .catch(function (err) { showErrors([err.message]); btn.disabled = false; btn.textContent = 'Send my resume'; });
    };
    fr.onerror = function () { showErrors(['That file could not be read. Please try another.']); btn.disabled = false; btn.textContent = 'Send my resume'; };
    fr.readAsDataURL(file);
  }

  fetch('/api/careers/info').then(function (r) { if (!r.ok) throw new Error(r.status === 404 ? 'This page is not available.' : 'This page could not load. Please try again later.'); return r.json(); })
    .then(function (c) { info = c; render(); })
    .catch(function (e) { root.innerHTML = '<div class="alert warn">' + esc(e.message) + '</div>'; });
})();
