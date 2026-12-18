# KreweWorks architecture

## Decisions

1. **One engine, one deployment per client.** Each client gets its own Static Web App, its own
   storage account and its own custom domain (`employees.<client domain>`). Hiring records are the
   most sensitive data in KreweSuite, so they never share a datastore across clients, even though
   the KreweConnect directory is multi-tenant. Cost is about USD 9 per month per client (SWA Standard).
2. **The engine is public, the profiles are private.** This repository is public. Anything that
   identifies a client (tenant ids, staff names, mailboxes, locations, role matrices, logos) lives in
   `tmabaker/noit-client-tools/kreweworks/clients/<slug>/` and is copied into the package at deploy
   time as `api/src/profiles/active.json` and `app/assets/client/*`.
3. **Process in code, wording and lists in the profile.** Stages, owners and who may act live in
   `api/src/lib/model.js`. Locations, titles, applications, packet, screening, day-one and
   termination checklists, the HR system's name and any stage help text live in the profile.
4. **Sign-in** is SWA built-in Entra authentication with a multi-tenant app registration already
   consented in the client tenant. Only tenants in `tenants.allowed` may sign in,
   and only people on the access list (or bootstrap admins) see anything.

## Profile format

`api/src/profiles/demo.json` is a complete, fictional example. Keys:

| Key | Purpose |
|---|---|
| `client` | `slug`, `name`, `tenantId`, `primaryDomain`, `helpdesk {name,email,phone}`, `hr {email}`, `operatedBy`, optional `accessContact {name,email}` (shown on the no-access page as the one person to email for access) |
| `tenants.allowed` | Entra tenant ids allowed to sign in (client plus MSP) |
| `vocab` | `location` / `locations` (Store, Office, Vessel…), `hrSystem` (Netchex, Paylocity…), `portalName` |
| `branding` | `logo` (path under the app), `primary`, `primaryDark`, `accent`, `subtitle` |
| `mail` | `from`, `hr`, `it`, optional `itCc` (co-managed partner), optional `tenantId` when the `from` mailbox lives in another tenant (for example the MSP's, when the app is not consented in the client tenant) |
| `deploy` | `baseUrl`, `tablePrefix`, `blobContainer`, `graphClientId`, optional `directory: false` to turn off client-directory lookups (manager picker) when the app is not consented in the client tenant |
| `stores` | the locations (`id`, `name`, `short`, plus anything the client needs) |
| `departments`, `jobTitles` | pick lists |
| `applications` | `key`, `label`, `always`, `owner`; non-`always` apps are offered for deactivation at exit |
| `equipment` | IT checklist equipment |
| `accessProfiles.groups` | standard access by title group: `titles`, `apps`, `device`, `license` (shown as guidance on the hire form) |
| `packetItems`, `screeningItems`, `dayOneItems` | HR checklists |
| `terminationTypes`, `changeTypes`, `noticeStandards` | pick lists and IT notice minimums |
| `termination.hrChecks`, `termination.itChecks` | exit checklists (defaults are generic) |
| `credentialDelivery` | wording for how temporary passwords reach the employee and manager |
| `techtools` | optional NOIT Tech Tools page names for prefilled IT links (`addUser`, `modifyUser`, `removeUser`) |
| `workflowHelp` | optional per-stage help text, keyed `"hire.started"` etc.; `{hrSystem}` and `{location}` are filled in |
| `features.confidentialHires` | default `true` |
| `features.performance`, `features.training`, `features.careers`, `features.selfService` | optional modules, all default `false`; a module's routes answer 404 while its feature is off |
| `performance` | optional `reviewTypes` (`key`, `label`, `afterHireDays`, `anniversary`, `selfReview`), `ratingScale` (`value`, `label`), `acknowledgment` text |
| `training` | optional `creditLabel` (for example "CLE hours"), `categories`, `formats`, `requireVerification` (default `true`: HR or the manager confirms each completion), `notifyOnAssign`, `maxEvidenceBytes` |
| `careers` | optional `title`, `intro`, `consent`, `eeo`, `notify`, `maxBytes`, `dailyLimit`, `perSourceHourlyLimit`, `retentionDays` (unhired applicants are purged after this many days), `askLocation`, `malwareScan` (`defender`, the default and the only value a live site honors, or `none` for local development), `intakeRetentionDays` (default 30) |
| `itPartner` | optional co-managed partner description shown to IT |
| `initialAccess` | optional first access list (`upn`, `displayName`, `role`, optional `stores`); fills the access table only while it is empty, so later changes made in the portal stand |

## Optional modules

Four modules ship in the engine and stay off until a profile turns them on.

- **Performance** (`features.performance`): an HR metric library, goals with check-ins, and
  reviews that move from scheduled to in progress, shared, acknowledged and closed. Ratings stay
  hidden from the employee until the reviewer shares the review, and HR notes are visible to HR
  only. Review types can be scheduled from the hire date (`afterHireDays`) or on the anniversary.
- **Training** (`features.training`): courses with credit hours and recurrence, scheduled sessions
  with calendar (`.ics`) downloads, assignments by person, title, department or location, and
  completion with evidence (PDF, image or Word) that HR or the manager verifies.
- **Careers** (`features.careers`): a public page at `/careers` that accepts resumes without a job
  application link, for an open posting or as a general application. The intake is walled off: a
  submission lands in a separate intake store (its own storage account, set by
  `PORTAL_INTAKE_STORAGE_CONNECTION`), never in the portal's data, and nobody can open the file there.
  It must pass two checks before HR can release it into the applicant pool:
  1. **Content checks** at the door (`lib/resume-check.js`): PDF, .docx or plain text only, judged by
     the bytes; legacy .doc and RTF refused; no macros, ActiveX, embedded or linked objects, remote
     templates, DDE fields, PDF scripts, launch actions, attached files, data-submitting forms or
     encryption, including inside compressed PDF object streams. A failing file is never stored.
  2. **Malware scan** by Defender for Storage on the intake account, read from the blob index tag it
     writes. "Malicious" deletes the file at once; no result in 24 hours marks the scan failed.
  Release re-checks the file's SHA-256 against the one taken at submission, copies it into the
  portal's store and removes it from the intake. Without an intake connection in production the
  public form answers 503 (fail closed). A honeypot field and rate limits deter bots, and the
  sender's address is kept only as a salted hash. One click turns an applicant into the hire form.
- **Self-service** (`features.selfService`, optional and off for current clients, who show
  employees their records in KreweConnect instead): adds the derived role `employee`. Nobody grants it.
  A person signing in from the client tenant whose sign-in matches an active person's work email
  gets it, sees only their own training, goals, reviews and calendar, and is refused (403) on every
  route that does not opt in with `{ employee: true }`.

### Employees see their records in KreweConnect ("My Work")

Only admins and hiring managers sign in to KreweWorks. Employees sign in to KreweConnect with their
own Microsoft account and open **My Work**, which shows their training, goals and reviews from their
company's portal. The path is:

1. KreweConnect verifies the Entra token and calls `GET|POST|PATCH /api/me/work/{path}` on its own
   API (`api/src/functions/myWork.ts`, `api/src/lib/kreweworksSelf.ts`). It forwards only to the portal
   mapped to the caller's **own** tenant in `KREWEWORKS_PORTALS`, and sends only the token's UPN and
   tenant id. A path allowlist limits what can be asked for.
2. The portal's `service/self/{path}` route (`functions/self-service.js`) requires the shared service
   key (`PORTAL_SERVICE_KEY`, equal to KreweConnect's `KREWEWORKS_SERVICE_KEY`), refuses a tenant id
   that is not the portal's own, and matches the UPN to a current person's work email or UPN. No
   match answers 404.
3. It builds the same `employee` caller self-service uses and dispatches, in process, to a route
   registered with `{ employee: true }` (`lib/registry.js`). The caller travels on a `Symbol` key of
   the request object, so it cannot be supplied over HTTP. Every other route answers 404 or 403.

This works whether or not `features.selfService` is on; it needs only performance or training.

Calendar entries are generated as `.ics` files, so no Graph calendar permission is needed.

### Evaluations: reviewers answer questionnaires, HR reads them together

Many firms already review people this way on paper: HR opens a season, each reviewer gets a list of the
people they evaluate with a long or short form per person, and the answers come back to HR. KreweWorks
keeps that shape.

- **Forms live in the profile** (`performance.evaluationForms`, `performance.answerScales`). A question is
  a `choice` on a named answer scale (optionally with a comment box), free `text`, or `values`, which
  expands into one choice row per entry in `performance.firmValues`. Without forms in the profile, a
  generic standard and short form apply.
- **Cycles** (`evaluations/cycles`, HR only) carry a name, due date and instructions. HR assigns
  `{ reviewerUpn, personId, formKey }` rows, or every listed reviewer to a group with one form. Self,
  former staff and duplicates are skipped and reported. Reviewers get one email with their count.
- **Reviewers answer** at `evaluations/mine` and `evaluations/item/{id}`, in the portal or through
  KreweConnect My Work (these three routes are employee routes; nothing else under `evaluations/` is).
  Submitting locks the answers until HR reopens. A closed cycle takes no answers.
- **Confidentiality.** Only HR and the reviewer see an evaluation. The person evaluated never does: they
  see the review HR or their manager writes from the roll-up (`evaluations/cycles/{id}/rollup/{personId}`,
  answer counts per option plus every comment, HR only). `evaluations/cycles/{id}/export` gives HR every
  answer as CSV.
- **Upward evaluations** (staff rating an administrator) are an ordinary form marked `upward: true`.

### Firm-wide review dates and the payroll export

A review type with `fixedDate: "MM-DD"` (for example `"01-01"`) is suggested for everyone on that date each
year instead of on each hire anniversary. `export/payroll-reviews.csv` (HR) lists shared, acknowledged and
closed reviews in the column layout payroll systems import: Employee ID, Current Review Date, Next Review
Date, Reason, Rating, then blank pay columns, because the portal holds no pay. `performance.payrollExport`
sets the reason text, the months to the next review and the rating label per scale value; those labels must
match the payroll system's own rating table exactly.

## Data compatibility with the pilot deployment

The engine keeps the pilot portal's storage shape (`storeId`, the `people` / `requests` / `events` /
`access` tables), so the pilot deployment can move to KreweWorks by deploying with its profile
and its existing `PORTAL_TABLE_PREFIX`. Two fields changed for terminations filed after the move:
`cdkDeactivate` became `deactivateApps` (a list), and the old payroll-system HR check became the
profile's `termination.hrChecks` keys (the pilot's profile keeps its original key, so nothing is lost).
