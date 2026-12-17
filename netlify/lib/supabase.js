/* The database and file store, from the server only.

   Talks to Supabase with the SECRET key (sb_secret_..., or the legacy
   service_role key), which bypasses row-level security. That is the point:
   the tables and the av-files bucket have no policies for the public roles at
   all (supabase/security_lockdown.sql), so this key, held here and nowhere
   else, is the only way in, and every function that uses it checks who is
   calling and what they may do first.

   Environment variables (server only, mark SUPABASE_SECRET_KEY as secret):
     SUPABASE_URL          https://oqpuorflozfssaiyvstm.supabase.co
     SUPABASE_SECRET_KEY   from Supabase -> Settings -> API keys */

const BUCKET = 'av-files';

class DbError extends Error {
  constructor(status, msg, code) { super(msg); this.status = status; this.code = code || ''; }
}

function cfg() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !key) throw new DbError(500, 'The database is not configured on the server.');
  return { url: url, key: key };
}

function headers(key, extra) {
  // a new secret key goes in apikey only; a legacy service_role key (a JWT)
  // has to be the bearer token as well
  const h = { apikey: key };
  if (/^eyJ/.test(key)) h.Authorization = 'Bearer ' + key;
  return Object.assign(h, extra || {});
}

async function failure(res, what) {
  let detail = '', code = '';
  try {
    const body = await res.json();
    detail = body.message || body.error_description || body.error || body.msg || '';
    code = body.code || '';
  } catch (e) {}
  // the detail is Supabase's own wording about the query; it names columns,
  // never keys, so it is safe to pass on and useful when something breaks
  return new DbError(res.status >= 500 ? 502 : res.status, 'The database could not ' + what +
    (detail ? ' (' + detail + ')' : '') + '.', code);
}

async function call(path, opts, what) {
  const c = cfg();
  const o = Object.assign({}, opts);
  o.headers = headers(c.key, o.headers);
  let res;
  try { res = await fetch(c.url + path, o); }
  catch (e) { throw new DbError(502, 'The database could not be reached to ' + what + '.'); }
  if (!res.ok) throw await failure(res, what);
  return res;
}

async function rest(table, query, opts, what) {
  const res = await call('/rest/v1/' + table + (query ? '?' + query : ''), opts || {}, what);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const eq = v => 'eq.' + encodeURIComponent(String(v));
const json = (method, body, prefer) => ({
  method: method, body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', Prefer: prefer || 'return=minimal' }
});

const objectPath = path => String(path).split('/').map(encodeURIComponent).join('/');

// a link that fetches one stored file for a few minutes, and nothing else
async function signedDownload(path, seconds) {
  const res = await call('/storage/v1/object/sign/' + BUCKET + '/' + objectPath(path),
    json('POST', { expiresIn: seconds || 300 }), 'find the file');
  const body = await res.json();
  if (!body || !body.signedURL) throw new DbError(502, 'The database did not hand back a link to the file.');
  return cfg().url + '/storage/v1' + body.signedURL;
}

// a link that stores one file at a path the server chose, for two hours
async function signedUpload(path) {
  const res = await call('/storage/v1/object/upload/sign/' + BUCKET + '/' + objectPath(path),
    { method: 'POST', headers: { 'x-upsert': 'true' } }, 'prepare the upload');
  const body = await res.json();
  if (!body || !body.url) throw new DbError(502, 'The database did not hand back an upload link.');
  return cfg().url + '/storage/v1' + body.url;
}

module.exports = { rest, eq, json, signedDownload, signedUpload, DbError, BUCKET };
