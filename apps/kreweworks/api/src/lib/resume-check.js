'use strict';
// Content checks for files that arrive from the public careers page, before anyone at the client can open
// them. This is the engine's own scrutiny; the malware scan (Defender for Storage) is the second, separate
// check. A file must pass both before HR can release it into the applicant pool.
//
// Allowed: PDF, Word (.docx) and plain text. Legacy .doc and RTF are refused outright: both are common
// carriers for macros and exploits, and every current word processor can save a PDF or .docx.
// Refused inside an allowed type: macros, ActiveX, embedded or linked objects, remote templates, DDE fields,
// PDF scripts, launch actions, embedded files, forms that submit data, and encryption (which hides content).
const zlib = require('zlib');

const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain'
};
const MAX_EXPANDED = 60 * 1024 * 1024; // zip or stream bomb guard: total bytes after decompression
const MAX_ENTRIES = 3000;

function extOf(name) { return (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || ''; }

// What the bytes are, which must agree with the name. '' when not an allowed type.
function sniff(buf, name) {
  const ext = extOf(name);
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-' && ext === 'pdf') return TYPES.pdf;
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04 && ext === 'docx') return TYPES.docx;
  if (ext === 'txt' && !buf.includes(0)) return TYPES.txt;
  return '';
}

// ---------- zip (docx) ----------
function readZip(buf) {
  const problems = [];
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { problems: ['The Word file is damaged (no zip directory).'], entries: [] };
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) return { problems: ['The Word file has too many parts.'], entries: [] };
  const entries = [];
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) { problems.push('The Word file is damaged (bad directory entry).'); break; }
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    p += 46 + nlen + xlen + clen;
    if (flags & 1) { problems.push('The Word file is encrypted or password protected.'); continue; }
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) { problems.push('The Word file contains an unsafe path.'); continue; }
    expanded += usize;
    if (expanded > MAX_EXPANDED) { problems.push('The Word file expands to an unreasonable size.'); break; }
    entries.push({ name, method, csize, usize, local });
  }
  const read = (e) => {
    if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw new Error('bad local header');
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const raw = buf.subarray(start, start + e.csize);
    if (e.method === 0) return raw;
    if (e.method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: Math.max(e.usize, 1) + 1024 });
    throw new Error('unsupported compression');
  };
  return { problems, entries, read };
}

function checkDocx(buf) {
  const z = readZip(buf);
  const problems = z.problems.slice();
  if (!z.entries.length) return problems.length ? problems : ['The Word file is empty.'];
  const names = z.entries.map(e => e.name);
  if (!names.includes('word/document.xml')) problems.push('This is not a Word document.');
  if (names.some(n => /vbaProject|vbaData|\.bin$/i.test(n))) problems.push('The Word file contains macros or binary parts.');
  if (names.some(n => /(^|\/)activeX\//i.test(n))) problems.push('The Word file contains ActiveX controls.');
  if (names.some(n => /(^|\/)embeddings\//i.test(n))) problems.push('The Word file contains embedded files or objects.');
  for (const e of z.entries) {
    if (!/\.(xml|rels)$/i.test(e.name)) continue;
    let text;
    try { text = z.read(e).toString('utf8'); } catch (err) { problems.push('The Word file is damaged and cannot be inspected.'); break; }
    if (e.name === '[Content_Types].xml' && /macroEnabled|vbaProject|oleObject|activeX/i.test(text)) problems.push('The Word file declares macro or embedded content.');
    if (/\.rels$/i.test(e.name)) {
      // External targets are fine for ordinary hyperlinks only. Remote templates, linked objects and frames are not.
      const rels = text.match(/<Relationship\b[^>]*>/gi) || [];
      for (const r of rels) if (/TargetMode\s*=\s*"External"/i.test(r) && !/\/hyperlink"/i.test(r)) { problems.push('The Word file loads content from the internet when opened.'); break; }
    }
    if (/^word\//.test(e.name)) {
      if (/<w:altChunk\b/i.test(text)) problems.push('The Word file imports another document when opened.');
      if (/<w:instrText\b[^>]*>[^<]*\bDDE(AUTO)?\b/i.test(text) || /w:instr="[^"]*\bDDE(AUTO)?\b/i.test(text)) problems.push('The Word file contains a DDE field.');
      if (/<w:object\b|<o:OLEObject\b/i.test(text)) problems.push('The Word file contains an embedded object.');
    }
  }
  return Array.from(new Set(problems));
}

// ---------- pdf ----------
// Names may be written with #xx escapes (/J#61vaScript); undo them before looking.
function pdfNames(s) { return s.replace(/\/([^\s/<>[\]()%{}]+)/g, (m, n) => '/' + n.replace(/#([0-9a-fA-F]{2})/g, (x, h) => String.fromCharCode(parseInt(h, 16)))); }

const PDF_RULES = [
  [/\/(JavaScript|JS)(?![A-Za-z0-9])/, 'The PDF contains scripts.'],
  [/\/(Launch|GoToE)(?![A-Za-z0-9])/, 'The PDF tries to open other programs or files.'],
  [/\/(EmbeddedFile|EmbeddedFiles|FileAttachment)(?![A-Za-z0-9])/, 'The PDF contains attached files.'],
  [/\/(RichMedia|XFA)(?![A-Za-z0-9])/, 'The PDF contains active media or dynamic forms.'],
  [/\/(SubmitForm|ImportData)(?![A-Za-z0-9])/, 'The PDF sends or loads data.'],
  [/\/AA(?![A-Za-z0-9])/, 'The PDF runs actions automatically.'],
  [/\/Encrypt(?![A-Za-z0-9])/, 'The PDF is encrypted and cannot be inspected.']
];

function checkPdf(buf) {
  const problems = new Set();
  const scan = (text) => { const t = pdfNames(text); for (const [re, msg] of PDF_RULES) if (re.test(t)) problems.add(msg); };
  const raw = buf.toString('latin1');
  scan(raw);
  // Object streams hide dictionaries inside compressed streams, so inflate every Flate stream and look again.
  let expanded = 0;
  const re = /\/FlateDecode[\s\S]{0,400}?stream\r?\n/g;
  let m, inflated = 0;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    // Image data cannot carry actions, and inflating large scans would only cost time.
    const before = raw.slice(Math.max(0, m.index - 600), start);
    if (/\/Subtype\s*\/Image/.test(before.slice(Math.max(0, before.lastIndexOf(' obj'))))) { re.lastIndex = end; continue; }
    let out;
    try { out = zlib.inflateSync(buf.subarray(start, end), { maxOutputLength: MAX_EXPANDED - expanded, finishFlush: zlib.constants.Z_SYNC_FLUSH }); }
    catch (err) { if (err.code === 'ERR_BUFFER_TOO_LARGE' || /buffer/i.test(err.message) && /large|length/i.test(err.message)) { problems.add('The PDF expands to an unreasonable size.'); break; } continue; }
    expanded += out.length;
    if (expanded >= MAX_EXPANDED) { problems.add('The PDF expands to an unreasonable size.'); break; }
    if (++inflated > 5000) break;
    // Page content streams are drawing commands; only dictionaries matter, but scanning everything is cheap and safe.
    scan(out.toString('latin1'));
    re.lastIndex = end;
  }
  return Array.from(problems);
}

// ---------- entry point ----------
// { ok, contentType, problems: [plain-language reasons] }
function inspect(buf, name) {
  const contentType = sniff(buf, name);
  if (!contentType) return { ok: false, contentType: '', problems: ['Only PDF, Word (.docx) and plain text files are accepted, and the file name must match the file.'] };
  let problems = [];
  try {
    if (contentType === TYPES.pdf) problems = checkPdf(buf);
    else if (contentType === TYPES.docx) problems = checkDocx(buf);
  } catch (err) { problems = ['The file could not be inspected.']; }
  return { ok: !problems.length, contentType, problems };
}

module.exports = { inspect, sniff, TYPES, checkPdf, checkDocx };
