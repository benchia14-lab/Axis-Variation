/* The app's data: projects, the variation log, offices, people, settings and
   stored files, in Supabase, reached only through here.
   ==========================================================================

   The browser used to call Supabase directly with the publishable key, and
   the tables let that key do anything, so the data was open to anyone who
   read the page source. Now the browser holds no database access at all: it
   sends { action, params } here with its Microsoft access token, and this
   function

     1. checks the token (netlify/lib/auth.js) -- no token, no answer,
     2. looks the caller up in av_users by the email ON THE TOKEN and works out
        what they may do (netlify/lib/access.js),
     3. does that one named thing with the server's secret key.

   It offers named operations only, one per thing the app does. There is no
   "run any query" or "fetch any path" action, and there must never be one:
   that would just move the hole here.

   Files are not passed through this function (it has a 6 MB limit, and
   variation files with their attachments can be bigger). Instead it hands
   back a short-lived signed link for one file at a path it chose itself, and
   the browser uploads or downloads through that.

   Environment variables: ENTRA_TENANT_ID, ENTRA_API_CLIENT_ID, SUPABASE_URL,
   SUPABASE_SECRET_KEY, and optionally ADMIN_EMAILS. */

const { requireUser } = require('../lib/auth');
const { rest, eq, json, signedDownload, signedUpload, DbError } = require('../lib/supabase');
const A = require('../lib/access');

const MAX_BODY = 6 * 1024 * 1024;
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const reply = (status, body) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

class BadRequest extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}
const bad = msg => { throw new BadRequest(msg); };

const str = (v, max) => String(v === null || v === undefined ? '' : v).slice(0, max || 4000);
const code = v => {
  const s = str(v, 20).trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(s)) bad('That is not an office code.');
  return s;
};
const id = v => {
  const s = str(v, 20).trim();
  if (!/^\d{1,15}$/.test(s)) bad('That is not a project id.');
  return s;
};
const now = () => new Date().toISOString();
const safe = s => String(s).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '_').replace(/^[_.]+|_+$/g, '') || 'file';

/* ---- projects ------------------------------------------------------------ */

// av_projects column -> the name the app uses for it
const PROJECT_FIELDS = {
  title: 'project', project_number: 'projectNumber', head_contractor: 'headContractor',
  recipient_address: 'recipientAddress', attention: 'attention', issued_by: 'issuedBy',
  position: 'position', pm_email: 'pmEmail', folder_path: 'folderPath', site_url: 'siteUrl',
  clause_ref: 'clauseRef', rates_path: 'ratesFile', rates_name: 'ratesName'
};

function projectToApp(row) {
  const out = { id: String(row.id), state: row.state, active: row.active !== false, deleted: row.deleted === true,
                ratesUploadedAt: row.rates_uploaded_at || '', legacyId: row.legacy_id || '' };
  Object.keys(PROJECT_FIELDS).forEach(c => { out[PROJECT_FIELDS[c]] = row[c] || ''; });
  return out;
}

async function projectRow(projectId) {
  const rows = await rest('av_projects', 'id=' + eq(projectId), {}, 'read the project');
  if (!rows || !rows[0]) { const e = new Error('There is no such project.'); e.status = 404; throw e; }
  return rows[0];
}

// the rates file a project points at must be one stored for that project
const ratesPathOk = (path, projectId) => new RegExp('^rates/' + projectId + '/[A-Za-z0-9._-]+$').test(path);

function projectToRow(p, projectId) {
  const row = {};
  Object.keys(PROJECT_FIELDS).forEach(c => {
    if (p[PROJECT_FIELDS[c]] !== undefined) row[c] = str(p[PROJECT_FIELDS[c]]).trim();
  });
  if (row.title !== undefined && !row.title) bad('A project needs a name.');
  if (row.rates_path) {
    if (!projectId || !ratesPathOk(row.rates_path, projectId)) bad('That agreed schedule of rates is not one stored for this project.');
  }
  if (p.active !== undefined) row.active = !!p.active;
  if (p.ratesUploadedAt !== undefined) row.rates_uploaded_at = p.ratesUploadedAt ? str(p.ratesUploadedAt, 40) : null;
  if (p.legacyId !== undefined) row.legacy_id = p.legacyId ? str(p.legacyId, 200) : null;
  return row;
}

async function listProjects(me, params) {
  const state = code(params.state);
  if (params.all) A.needAdmin(me);
  else if (!A.canOffice(me, state)) return [];
  const rows = await rest('av_projects', 'state=' + eq(state) + '&order=title.asc', {}, 'read the projects');
  // a deleted project (Administrator settings -> Projects) is nowhere but there
  const out = rows.map(projectToApp).filter(p => !p.deleted);
  return params.all ? out : out.filter(p => A.canProject(me, state, p.id));
}

async function saveProject(me, params, user) {
  const p = params.project || {};
  if (p.id) {
    const projectId = id(p.id);
    const current = await projectRow(projectId);
    A.needEdit(me, current.state, projectId);
    // moving a project between offices is the administrator's (moveProject)
    const row = projectToRow(p, projectId);
    row.updated_at = now();
    const out = await rest('av_projects', 'id=' + eq(projectId), json('PATCH', row, 'return=representation'), 'save the project');
    return projectToApp(out[0]);
  }
  const state = code(p.state || p.stateHint);
  A.needEdit(me, state, '');
  const row = projectToRow(p, '');
  if (!row.title) bad('A project needs a name.');
  row.state = state;
  row.created_by = user.name || user.email;
  row.updated_at = now();
  const out = await rest('av_projects', '', json('POST', row, 'return=representation'), 'save the project');
  return projectToApp(out[0]);
}

async function allProjects(me) {
  A.needAdmin(me);
  const rows = await rest('av_projects', 'order=state.asc,title.asc', {}, 'read the projects');
  return rows.map(projectToApp);
}

async function variationCounts(me) {
  A.needAdmin(me);
  const rows = await rest('av_variations', 'select=project_id&deleted=eq.false', {}, 'count the variations');
  const out = {};
  rows.forEach(r => { const k = String(r.project_id); out[k] = (out[k] || 0) + 1; });
  return out;
}

async function moveProject(me, params) {
  A.needAdmin(me);
  const projectId = id(params.id), to = code(params.to);
  await projectRow(projectId);
  await rest('av_projects', 'id=' + eq(projectId), json('PATCH', { state: to, updated_at: now() }), 'move the project');
  await rest('av_variations', 'project_id=' + eq(projectId), json('PATCH', { state: to }), 'move its variations');
  return { ok: true };
}

async function setProjectDeleted(me, params, user) {
  A.needAdmin(me);
  const projectId = id(params.id), deleted = !!params.deleted;
  await rest('av_projects', 'id=' + eq(projectId), json('PATCH', { deleted: deleted, deleted_at: deleted ? now() : null,
    deleted_by: deleted ? (user.name || user.email) : '', updated_at: now() }), deleted ? 'delete the project' : 'restore the project');
  return { ok: true };
}

async function setProjectActive(me, params) {
  A.needAdmin(me);
  await rest('av_projects', 'id=' + eq(id(params.id)), json('PATCH', { active: !!params.active, updated_at: now() }), 'change the project');
  return { ok: true };
}

/* ---- the variation log ---------------------------------------------------- */

const LOG_FIELDS = {
  variationRef: 'variation_ref', baseRef: 'base_ref', revision: 'revision', project: 'project',
  projectNumber: 'project_number', variationDescription: 'variation_description',
  headContractor: 'head_contractor', recipientAddress: 'recipient_address', attention: 'attention',
  issuedBy: 'issued_by', position: 'position', pmEmail: 'pm_email',
  siteInstructionRef: 'site_instruction_ref', clauseRef: 'clause_ref', aconexRef: 'aconex_ref',
  contractorDirection: 'contractor_direction', emailRef: 'email_ref',
  descriptionOfWorks: 'description_of_works', notes: 'notes', drawingsText: 'drawings_text',
  daySheetsText: 'day_sheets_text', folderPath: 'folder_path', status: 'status',
  builderCommentary: 'builder_commentary', deletedBy: 'deleted_by'
};
const num = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? null : Number(v);
const variationFilePathFor = (state, projectId, ref) => ['variation-files', safe(state), projectId, safe(ref) + '.json'].join('/');

function variationToApp(r) {
  return {
    variationRef: r.variation_ref, projectId: String(r.project_id), state: r.state, project: r.project,
    variationDescription: r.variation_description, headContractor: r.head_contractor,
    issuedBy: r.issued_by, updatedAt: r.updated_at, downloadedAt: r.downloaded_at || '',
    status: r.status, valueExGst: r.value_ex_gst, approvedValue: r.approved_value,
    approvedDate: r.approved_date || '', folderPath: r.folder_path,
    payload: r.payload ? JSON.stringify(r.payload) : '',
    variationFilePath: r.variation_file_path || ''
  };
}

async function listVariations(me, params) {
  const state = code(params.state);
  const projectId = params.projectId ? id(params.projectId) : '';
  if (!A.canOffice(me, state) || (projectId && !A.canProject(me, state, projectId))) return [];
  const q = 'state=' + eq(state) + (projectId ? '&project_id=' + eq(projectId) : '') + '&order=updated_at.desc';
  const rows = await rest('av_variations', q, {}, 'read the variation log');
  return rows.map(variationToApp).filter(v => A.canProject(me, state, v.projectId));
}

// insert or update by office + project + reference
async function saveVariation(me, params, user) {
  const p = params.variation || {};
  const state = code(p.state);
  const projectId = id(p.projectId);
  const ref = str(p.variationRef, 200).trim();
  if (!ref) bad('A variation needs an office, a project and a reference to be saved.');
  A.needEdit(me, state, projectId);
  // the project has to be in the office the variation claims, or access to
  // one office would let someone write into another office's project
  const project = await projectRow(projectId);
  if (project.state !== state) bad('That project is not in ' + state + '.');

  const row = { state: state, project_id: Number(projectId), variation_ref: ref };
  Object.keys(LOG_FIELDS).forEach(k => {
    if (k !== 'variationRef' && p[k] !== undefined) row[LOG_FIELDS[k]] = p[k] === null ? '' : str(p[k], 100000);
  });
  if (p.valueExGst !== undefined) row.value_ex_gst = num(p.valueExGst);
  if (p.approvedValue !== undefined) row.approved_value = num(p.approvedValue);
  if (p.approvedDate !== undefined) row.approved_date = p.approvedDate ? str(p.approvedDate, 10) : null;
  if (p.deleted !== undefined) row.deleted = !!p.deleted;
  if (p.deletedAt !== undefined) row.deleted_at = p.deletedAt ? str(p.deletedAt, 40) : null;
  if (p.downloadedAt) row.downloaded_at = str(p.downloadedAt, 40);
  if (p.payload !== undefined) {
    try { row.payload = typeof p.payload === 'string' ? JSON.parse(p.payload) : p.payload; }
    catch (e) { row.payload = null; }
  }
  // the variation file goes up first, through uploadUrl, to the one path this
  // row may point at
  if (p.variationFilePath) {
    if (p.variationFilePath !== variationFilePathFor(state, projectId, ref)) bad('That variation file is not the one stored for this variation.');
    row.variation_file_path = p.variationFilePath;
  }
  row.updated_at = now();
  // who did it, from the token -- never from the request
  row.updated_by = user.email;

  const upsert = body => rest('av_variations', 'on_conflict=state,project_id,variation_ref',
    json('POST', body, 'resolution=merge-duplicates,return=minimal'), 'save the variation');
  try {
    await upsert(row);
  } catch (e) {
    // updated_by is added by supabase/security_lockdown.sql; until that has
    // run, save without it rather than failing every variation
    if (!(e instanceof DbError) || !/updated_by/.test(e.message)) throw e;
    delete row.updated_by;
    await upsert(row);
  }
  return { ok: true };
}

/* ---- files ---------------------------------------------------------------- */

// which project a stored file belongs to, from its path
function ownerOf(path) {
  let m = /^rates\/(\d+)\/[A-Za-z0-9._-]+$/.exec(path);
  if (m) return { projectId: m[1] };
  m = /^variation-files\/([A-Za-z0-9_-]+)\/(\d+)\/[A-Za-z0-9._-]+\.json$/.exec(path);
  if (m) return { state: m[1], projectId: m[2] };
  return null;
}

async function fileUrl(me, params) {
  const path = str(params.path, 500);
  const owner = ownerOf(path);
  if (!owner) bad('That is not a file this app stores.');
  // checked against the office the project is in now: a variation file keeps
  // the office it was saved under, and the project may have moved since
  const project = await projectRow(owner.projectId);
  A.needSee(me, project.state, owner.projectId);
  return { url: await signedDownload(path, 300) };
}

async function variationFileUrl(me, params) {
  const state = code(params.state), projectId = id(params.projectId);
  const ref = str(params.variationRef, 200).trim();
  A.needSee(me, state, projectId);
  const rows = await rest('av_variations', 'select=variation_file_path&state=' + eq(state) + '&project_id=' + eq(projectId) +
    '&variation_ref=' + eq(ref), {}, 'find the variation');
  const path = rows[0] && rows[0].variation_file_path;
  if (!path) {
    const e = new Error('There is no variation file saved with ' + ref + '.');
    e.status = 404;
    throw e;
  }
  return { url: await signedDownload(path, 300) };
}

// where a file may go is decided here, never by the browser
async function uploadUrl(me, params) {
  if (params.kind === 'rates') {
    const projectId = id(params.projectId);
    const project = await projectRow(projectId);
    A.needEdit(me, project.state, projectId);
    const path = ['rates', projectId, Date.now() + '-' + safe(str(params.name, 200))].join('/');
    return { path: path, url: await signedUpload(path) };
  }
  if (params.kind === 'variation') {
    const state = code(params.state), projectId = id(params.projectId);
    const ref = str(params.variationRef, 200).trim();
    if (!ref) bad('A variation file needs the variation reference.');
    A.needEdit(me, state, projectId);
    const project = await projectRow(projectId);
    if (project.state !== state) bad('That project is not in ' + state + '.');
    const path = variationFilePathFor(state, projectId, ref);
    return { path: path, url: await signedUpload(path) };
  }
  bad('Unknown kind of file.');
}

/* ---- people, settings and offices ------------------------------------------ */

async function listUsers(me) {
  A.needAdmin(me);
  const rows = await rest('av_users', 'select=' + A.USER_COLS + '&order=name.asc', {}, 'read the people');
  return rows.map(A.userToApp);
}

async function saveUser(me, params, user) {
  A.needAdmin(me);
  const u = params.user || {};
  const email = str(u.email, 320).trim().toLowerCase();
  if (!email) bad('No person named.');
  if (A.LEVELS.indexOf(u.level) === -1) bad('That is not a level.');
  const offices = Array.isArray(u.offices) ? u.offices.map(o => str(o, 20)).filter(o => o === '*' || /^[A-Za-z0-9_-]{1,20}$/.test(o)) : [];
  const projects = {};
  if (u.projects && typeof u.projects === 'object' && !Array.isArray(u.projects)) {
    Object.keys(u.projects).forEach(k => {
      if (!/^[A-Za-z0-9_-]{1,20}$/.test(k)) return;
      const v = u.projects[k];
      if (v === '*') projects[k] = '*';
      else if (Array.isArray(v)) projects[k] = v.map(x => str(x, 20)).filter(x => /^\d+$/.test(x));
    });
  }
  await rest('av_users', 'email=' + eq(email), json('PATCH', { level: u.level, offices: offices, projects: projects,
    updated_by: user.name || user.email, updated_at: now() }), 'save the permissions');
  return { ok: true };
}

const SETTINGS = ['new_user'];

async function getSetting(me, params) {
  const key = str(params.key, 60);
  if (SETTINGS.indexOf(key) === -1) bad('Unknown setting.');
  const rows = await rest('av_settings', 'select=value&key=' + eq(key), {}, 'read the settings');
  return rows[0] ? rows[0].value : null;
}

async function setSetting(me, params, user) {
  A.needAdmin(me);
  const key = str(params.key, 60);
  if (SETTINGS.indexOf(key) === -1) bad('Unknown setting.');
  let value = params.value;
  if (key === 'new_user') {
    const v = value || {};
    // a first sign-in is never made an administrator automatically
    const level = ['editor', 'viewer', 'none'].indexOf(v.level) !== -1 ? v.level : 'none';
    value = { level: level, offices: Array.isArray(v.offices) ? v.offices.map(o => str(o, 20)) : [] };
  }
  await rest('av_settings', 'on_conflict=key', json('POST', { key: key, value: value, updated_by: user.name || user.email,
    updated_at: now() }, 'resolution=merge-duplicates,return=minimal'), 'save the settings');
  return { ok: true };
}

async function listOffices() {
  const rows = await rest('av_offices', 'select=code,details', {}, 'read the office register');
  return rows.map(r => Object.assign({}, r.details || {}, { code: r.code }));
}

async function saveOffices(me, params, user) {
  A.needAdmin(me);
  const list = Array.isArray(params.list) ? params.list : bad('No offices sent.');
  const stamp = now();
  const body = list.map(o => ({ code: code(o.code), details: o.details && typeof o.details === 'object' ? o.details : {},
    updated_by: user.name || user.email, updated_at: stamp }));
  await rest('av_offices', 'on_conflict=code', json('POST', body, 'resolution=merge-duplicates,return=minimal'), 'save the office register');
  return { ok: true };
}

/* ---- the actions ----------------------------------------------------------- */

const ACTIONS = {
  getMyProfile: async me => me,
  listProjects, saveProject, allProjects, variationCounts, moveProject, setProjectDeleted, setProjectActive,
  listVariations, saveVariation,
  fileUrl, variationFileUrl, uploadUrl,
  listUsers, saveUser, getSetting, setSetting,
  listOffices: async () => listOffices(),
  saveOffices
};
// what someone with no access yet may still ask: who they are
const OPEN_TO_NO_ACCESS = ['getMyProfile'];

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { Allow: 'POST, OPTIONS' }, body: '' };
  try {
    // who is calling, before anything else
    const user = await requireUser(event);
    if (event.httpMethod !== 'POST') return reply(405, { error: 'Use POST.' });
    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
    if (raw.length > MAX_BODY) return reply(413, { error: 'That is too large to send.' });
    let req;
    try { req = JSON.parse(raw || '{}'); } catch (e) { return reply(400, { error: 'The request is not JSON.' }); }
    const action = String((req && req.action) || '');
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) return reply(400, { error: 'Unknown action.' });

    const me = await A.profileOf(user, action === 'getMyProfile');
    if (OPEN_TO_NO_ACCESS.indexOf(action) === -1) A.needAccess(me);
    const result = await ACTIONS[action](me, (req.params && typeof req.params === 'object') ? req.params : {}, user);
    return reply(200, { ok: true, result: result === undefined ? null : result });
  } catch (e) {
    // our own errors carry a status and a message meant for the person; anything
    // else is unexpected and its detail stays in the function log
    const known = e && Number.isInteger(e.status);
    if (!known || e.status >= 500) console.error('data:', e && e.message);
    return reply(known ? e.status : 500, { error: known ? e.message : 'Something went wrong on the server.' });
  }
};

// for the tests
exports._internal = { ownerOf, variationFilePathFor, ratesPathOk };
