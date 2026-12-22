'use strict';
// health, roles (SWA rolesSource), me, config
const { app } = require('@azure/functions');
const { route, ok, json, readJson } = require('../lib/http');
const access = require('../lib/access');
const config = require('../lib/config');
const graph = require('../lib/graph');
const model = require('../lib/model');
const data = require('../lib/profile');

app.http('health', { methods: ['GET'], authLevel: 'anonymous', route: 'health', handler: route(async () => ok({ ok: true, product: 'KreweWorks', client: data.client.name, branding: { logo: data.branding.logo }, contacts: { hr: config.mail.hr, helpdesk: (data.client.helpdesk || {}).email || '', access: data.client.accessContact || null }, storage: config.storageConnection ? 'azure' : 'memory', graph: graph.configured(), mail: config.mail.enabled, time: new Date().toISOString() }), { anonymous: true }) });

// Static Web Apps posts the signed-in identity here right after login and stores the returned roles in the auth cookie.
app.http('roles', { methods: ['POST'], authLevel: 'anonymous', route: 'roles', handler: route(async (request, context) => {
  const body = await readJson(request);
  const roles = await access.rolesForLogin(body);
  context.log(`roles for ${body && body.userDetails}: ${roles.join(',') || '(none)'}`);
  return ok({ roles });
}, { anonymous: true }) });

app.http('me', { methods: ['GET'], authLevel: 'anonymous', route: 'me', handler: route(async (request, context) => {
  const caller = await access.resolveCaller(request);
  if (!caller) return json(401, { signedIn: false });
  return ok({ signedIn: true, upn: caller.upn, name: caller.name, role: caller.role, stores: caller.stores, tenantId: caller.tid, isBootstrapAdmin: caller.isBootstrapAdmin, hasAccess: !!caller.role, personId: caller.personId || '' });
}, { anonymous: true }) });

// What the optional modules need on screen. Rating scales and review types are not sensitive.
function moduleConfig() {
  return {
    features: data.features,
    performance: data.features.performance ? data.performance : null,
    training: data.features.training ? { creditLabel: data.training.creditLabel, categories: data.training.categories, formats: data.training.formats, requireVerification: data.training.requireVerification, maxEvidenceBytes: data.training.maxEvidenceBytes } : null,
    careers: data.features.careers ? { publicPath: '/careers', retentionDays: data.careers.retentionDays } : null
  };
}

app.http('config', { methods: ['GET'], authLevel: 'anonymous', route: 'config', handler: route(async (request, context, caller) => {
  // A self-service employee gets branding, wording and the module settings, nothing about workflows or access.
  if (caller.role === 'employee') {
    return ok(Object.assign({ client: { name: data.client.name, helpdesk: data.client.helpdesk, operatedBy: data.client.operatedBy }, stores: data.stores.map(s => ({ id: s.id, name: s.name })), departments: data.departments, jobTitles: [],
      vocab: data.vocab, branding: data.branding, personStatus: model.PERSON_STATUS, workflow: {}, help: require('../lib/help').forCaller(data.help, 'employee'), directoryAvailable: false, mailEnabled: config.mail.enabled,
      me: { upn: caller.upn, name: caller.name, role: caller.role, stores: [], personId: caller.personId } }, moduleConfig()));
  }
  const stageMeta = {};
  for (const [type, def] of Object.entries(model.TYPES)) {
    stageMeta[type] = { label: def.label, stages: Object.fromEntries(Object.entries(def.stages).map(([k, s]) => [k, { label: s.label, owner: s.owner, step: s.step, help: s.help || '' }])) };
  }
  return ok({
    client: data.client, stores: data.stores, departments: data.departments, jobTitles: data.jobTitles, titleDepartments: data.titleDepartments,
    applications: data.applications, equipment: data.equipment, accessProfiles: data.accessProfiles.groups,
    packetItems: data.packetItems, screeningItems: data.screeningItems, dayOneItems: data.dayOneItems,
    terminationTypes: data.terminationTypes, changeTypes: data.changeTypes, noticeStandards: data.noticeStandards,
    workflow: stageMeta, personStatus: model.PERSON_STATUS, roles: access.ROLES,
    // Optional NOIT Tech Tools deep links for the IT lane, per client (profile.techtools: page names under techtoolsBase).
    techtools: data.techtools ? Object.assign({ base: config.techtoolsBase }, Object.fromEntries(Object.entries(data.techtools).map(([k, v]) => [k, `${config.techtoolsBase}/${v}`]))) : null,
    packetEnabled: !!data.packet, packetVendor: (data.packet && data.packet.backgroundScreen && data.packet.backgroundScreen.vendor) || '', packetVendorPhone: (data.packet && data.packet.backgroundScreen && data.packet.backgroundScreen.phone) || '',
    vocab: data.vocab, branding: data.branding, features: data.features, itPartner: data.itPartner,
    termination: { hrChecks: data.termination.hrChecks, itChecks: data.termination.itChecks, uniformsQuestion: data.termination.uniformsQuestion || '' },
    payStructures: data.payStructures,
    help: require('../lib/help').forCaller(data.help, caller.role),
    directoryAvailable: graph.configured(), mailEnabled: config.mail.enabled,
    me: { upn: caller.upn, name: caller.name, role: caller.role, stores: caller.stores, personId: caller.personId || '' },
    ...moduleConfig(), features: data.features
  });
}, { employee: true }) });
