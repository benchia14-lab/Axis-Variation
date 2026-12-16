/* Forwards a call to one of the Power Automate flows. The trigger URLs live
   here, in Netlify's environment variables, and nowhere else.
   ==========================================================================

   A Power Automate trigger URL ends in a sig= value and that value IS the
   authentication: anyone holding the whole URL can run the flow. So the
   browser never holds one. It names the flow it wants (?target=file), sends
   its Microsoft access token, and this function

     1. checks the token (netlify/lib/auth.js) -- GET and POST alike; no token,
        no answer,
     2. looks the caller up (netlify/lib/access.js) and checks they may do this
        to the office and project in the request,
     3. calls the flow, adding _caller (the email on the token) so a flow can
        record who did it.

   For filing, the SharePoint folder and site come from the project as stored
   in the database, not from the request, so a signed-in person cannot point
   the filing flow at some other folder.

   The flow to call is named, never passed. A proxy that forwards to whatever
   URL the caller supplies is an open relay, which is worth more to an attacker
   than the flows are.

   Environment variables (Functions scope; mark the URLs as secret):

       ENTRA_TENANT_ID, ENTRA_API_CLIENT_ID   who may call (netlify/lib/auth.js)
       SUPABASE_URL, SUPABASE_SECRET_KEY      who they are and what they may do
       GET_PROJECT_URL            the project register for a state
       FILE_PDF_URL               files the finished PDF into SharePoint
       VARIATION_LOG_READ_URL     reads the variation log
       VARIATION_LOG_WRITE_URL    creates or updates a log row
       WRITE_PROFESSIONALLY_URL   optional; tidies the description
       OPEN_VARIATION_FILE_URL    optional; reads a saved variation file back
       GET_AGREED_RATES_URL       optional; reads a project's agreed schedule of rates

   Any that are missing report themselves as unconfigured. */

const { requireUser } = require('../lib/auth');
const { rest, eq } = require('../lib/supabase');
const A = require('../lib/access');

const TARGETS = {
  projects: 'GET_PROJECT_URL',
  file: 'FILE_PDF_URL',
  logRead: 'VARIATION_LOG_READ_URL',
  logWrite: 'VARIATION_LOG_WRITE_URL',
  describe: 'WRITE_PROFESSIONALLY_URL',
  openFile: 'OPEN_VARIATION_FILE_URL',
  rates: 'GET_AGREED_RATES_URL'
};

// Netlify's own limit on a request to a function
const MAX_BODY = 6 * 1024 * 1024;
// the only SharePoint the filing flow may be pointed at
const SHAREPOINT = /^https:\/\/axisplumbingptyltd\.sharepoint\.com\/(sites|teams)\/[A-Za-z0-9_.-]+\/?$/i;

const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function reply(statusCode, body) {
  return { statusCode: statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) };
}

class Refused extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

// Belt and braces: no response this function sends may carry a trigger URL,
// whatever an upstream error decided to quote back at us.
function scrub(text) {
  let out = String(text == null ? '' : text);
  for (const name of Object.values(TARGETS)) {
    const url = process.env[name];
    if (url) out = out.split(url).join('[flow url removed]');
  }
  // and any stray signature, in case only part of a URL came back
  return out.replace(/([?&]sig=)[^&\s"']+/gi, '$1[removed]');
}

const office = v => {
  const s = String(v == null ? '' : v).trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(s)) throw new Refused(400, 'The request does not say which office it is for.');
  return s;
};
const project = v => {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d{1,15}$/.test(s)) throw new Refused(400, 'The request does not say which project it is for.');
  return s;
};

// "/sites/AXPVIC/Shared Documents/x" -> the folder Create file wants and the site
function splitSitePath(full) {
  const m = /^(\/sites\/[^/]+|\/teams\/[^/]+)(\/.*)?$/i.exec(full || '');
  if (!m) return { sitePath: '', folder: full || '' };
  return { sitePath: m[1], folder: m[2] || '/' };
}

/* What this person may ask of each flow, and what is put right in the body
   before it goes. Returns the body to send. */
async function permit(target, me, body) {
  A.needAccess(me);
  if (target === 'describe') return body;
  const state = office(body.state);
  if (target === 'projects') { A.needSee(me, state, ''); return body; }
  const projectId = project(body.projectId);
  if (target === 'logRead' || target === 'openFile' || target === 'rates') {
    A.needSee(me, state, projectId);
    return body;
  }
  // logWrite and file change things
  A.needEdit(me, state, projectId);
  if (target === 'file') {
    const rows = await rest('av_projects', 'select=state,folder_path,site_url&id=' + eq(projectId), {}, 'read the project');
    const p = rows && rows[0];
    if (!p) throw new Refused(404, 'There is no such project.');
    if (p.state !== state) throw new Refused(400, 'That project is not in ' + state + '.');
    const full = String(p.folder_path || '');
    const parts = splitSitePath(full);
    body.folderPath = parts.folder;
    body.folderServerPath = full;
    body.sitePath = parts.sitePath;
    // the project's own site; else the one the browser worked out from the
    // office, but only if it is an Axis SharePoint site
    const site = String(p.site_url || '').trim();
    body.siteUrl = site || (SHAREPOINT.test(String(body.siteUrl || '')) ? String(body.siteUrl) : '');
  }
  return body;
}

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: { Allow: 'GET, POST, OPTIONS' }, body: '' };
  }
  try {
    // who is calling, before anything else -- for GET too
    const user = await requireUser(event);

    // A GET says which flows this deployment can serve, so the app can decide
    // what to ask for and Administrator settings can show it. Yes or no only.
    if (event.httpMethod === 'GET') {
      const configured = {};
      for (const [target, name] of Object.entries(TARGETS)) {
        configured[target] = !!(process.env[name] || '').trim();
      }
      return reply(200, { ok: true, configured: configured });
    }

    if (event.httpMethod !== 'POST') {
      return reply(405, { error: 'Use POST to call a flow, or GET to ask which are configured.' });
    }

    const target = ((event.queryStringParameters || {}).target || '').trim();
    if (!Object.prototype.hasOwnProperty.call(TARGETS, target)) {
      return reply(400, { error: 'Unknown flow.', known: Object.keys(TARGETS) });
    }

    const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
    if (raw.length > MAX_BODY) return reply(413, { error: 'That is too large to send to the flow.' });
    let body;
    try { body = JSON.parse(raw || '{}'); } catch (e) { return reply(400, { error: 'The request is not JSON.' }); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400, { error: 'The request is not a JSON object.' });

    const me = await A.profileOf(user, false);
    body = await permit(target, me, body);
    body._caller = user.email;

    const url = (process.env[TARGETS[target]] || '').trim();
    if (!url) {
      return reply(503, { error: 'The ' + TARGETS[target] + ' environment variable is not set on this site.', unconfigured: true });
    }

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        // text/plain deliberately: the flows parse their input with
        // json(triggerBody()), which expects a string. Sending
        // application/json would hand them an object and every flow would
        // start failing.
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(body)
      });
    } catch (e) {
      return reply(502, { error: 'Could not reach Power Automate: ' + scrub(e && e.message) });
    }

    const type = response.headers.get('content-type') || 'application/json';
    const bytes = Buffer.from(await response.arrayBuffer());
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
    // A file (the agreed rates flow sends the workbook itself) goes back as it
    // came; read as text it would be mangled
    const isFile = (bytes[0] === 0x50 && bytes[1] === 0x4B) ||
                   (bytes[0] === 0xD0 && bytes[1] === 0xCF) ||
                   /octet-stream|spreadsheet|ms-excel|zip/i.test(type);
    if (isFile) {
      return { statusCode: response.status, headers: headers, body: bytes.toString('base64'), isBase64Encoded: true };
    }
    return { statusCode: response.status, headers: headers, body: scrub(bytes.toString('utf8')) };
  } catch (e) {
    const known = e && Number.isInteger(e.status);
    if (!known || e.status >= 500) console.error('flow:', scrub(e && e.message));
    return reply(known ? e.status : 500, { error: known ? scrub(e.message) : 'Something went wrong on the server.' });
  }
};

exports._internal = { permit, splitSitePath };
