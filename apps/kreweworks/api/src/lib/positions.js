'use strict';
// Which department and job title pairs a client allows. The profile's "titleDepartments" maps each
// job title to the departments it may sit in: { "Sales Associate": ["Sales"] }. Without the map any
// listed department and title may be combined, as before.
const data = require('./profile');
const { HttpError } = require('./http');

function error(department, title) {
  const map = data.titleDepartments;
  if (!map) return '';
  const allowed = Object.prototype.hasOwnProperty.call(map, title) ? map[title] : null;
  if (!allowed) return `"${title || 'No job title'}" is not a job title on the approved list. Choose one from the list.`;
  if (!allowed.includes(department)) return `${title} belongs in ${allowed.join(' or ')}, not ${department || 'a blank department'}.`;
  return '';
}

function check(department, title) {
  const message = error(department, title);
  if (message) throw new HttpError(400, message);
}

// A change request is checked on the position it would leave the person in. Changes that touch neither
// field pass, so someone with an older title can still transfer stores or get a new phone.
function checkChange(types, from, to) {
  const dept = types.includes('department') && to.department, title = types.includes('title') && to.title;
  if (dept || title) check(dept || from.department, title || from.title);
}

module.exports = { error, check, checkChange };
