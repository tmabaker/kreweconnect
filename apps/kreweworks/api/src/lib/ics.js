'use strict';
// A single-event iCalendar file (RFC 5545), so a training session or review meeting can be added to Outlook
// without the portal needing calendar permissions in the client tenant.
const escText = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets are folded with CRLF + space.
function fold(line) {
  const out = []; let rest = Buffer.from(line, 'utf8');
  while (rest.length > 75) { let cut = 75; while (cut > 0 && (rest[cut] & 0xc0) === 0x80) cut--; out.push(rest.subarray(0, cut).toString('utf8')); rest = Buffer.concat([Buffer.from(' '), rest.subarray(cut)]); }
  out.push(rest.toString('utf8'));
  return out.join('\r\n');
}
function event({ uid, start, end, title, description, location, url, organizer }) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//KreweWorks//Employee Portal//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${uid}`, `DTSTAMP:${stamp(new Date().toISOString())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, `SUMMARY:${escText(title)}`];
  if (description) lines.push(`DESCRIPTION:${escText(description)}`);
  if (location) lines.push(`LOCATION:${escText(location)}`);
  if (url) lines.push(`URL:${url}`);
  if (organizer) lines.push(`ORGANIZER;CN=${escText(organizer.name || organizer.email)}:mailto:${organizer.email}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
module.exports = { event, escText };
