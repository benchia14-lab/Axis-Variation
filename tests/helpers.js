/* Test helpers for the Netlify functions: signed tokens the real
   netlify/lib/auth.js accepts, and an in-memory stand-in for Supabase.

   jose's createRemoteJWKSet is swapped, in the require cache, for a local key
   set before auth.js loads, so tokens are verified exactly as in production
   (signature, issuer, audience, tenant, scope, expiry) without the network.
   Nothing in the production code knows about this. */

const jose = require('jose');
const crypto = require('crypto');

const TENANT = 'e52a9a87-78f1-4048-b915-d974ad3d98ac';
const CLIENT = '7485bf02-3fbf-478b-a4d0-05ddcc3b1c1e';
const SB = 'http://fake-supabase.test';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'test-key';
const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: KID, alg: 'RS256', use: 'sig' });
const localSet = jose.createLocalJWKSet({ keys: [jwk] });
require.cache[require.resolve('jose')].exports = Object.assign({}, jose, { createRemoteJWKSet: () => localSet });

process.env.ENTRA_TENANT_ID = TENANT;
process.env.ENTRA_API_CLIENT_ID = CLIENT;
process.env.SUPABASE_URL = SB;
process.env.SUPABASE_SECRET_KEY = 'sb_secret_test';

async function token(email, over) {
  const o = Object.assign({ tid: TENANT, scp: 'access_as_user', aud: CLIENT,
    iss: 'https://login.microsoftonline.com/' + TENANT + '/v2.0', exp: Math.floor(Date.now() / 1000) + 3600, key: privateKey }, over || {});
  const claims = { tid: o.tid, scp: o.scp, preferred_username: email, name: email.split('@')[0], oid: 'oid-' + email };
  return new jose.SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(o.iss).setAudience(o.aud).setIssuedAt().setExpirationTime(o.exp).sign(o.key);
}

/* ---- a small PostgREST + storage, enough for what the functions ask ------- */

function fakeSupabase(seed) {
  const db = JSON.parse(JSON.stringify(seed || {}));
  ['av_projects', 'av_variations', 'av_offices', 'av_users', 'av_settings'].forEach(t => { db[t] = db[t] || []; });
  const files = {};
  const calls = [];
  let nextId = 1000;

  const parse = q => {
    const out = { filters: [], params: {} };
    new URLSearchParams(q).forEach((v, k) => {
      if (/^eq\./.test(v)) out.filters.push([k, v.slice(3)]);
      else out.params[k] = v;
    });
    return out;
  };
  const match = (row, filters) => filters.every(([k, v]) => String(row[k]) === v);

  async function fetchFake(url, opts) {
    opts = opts || {};
    const u = new URL(url);
    const method = (opts.method || 'GET').toUpperCase();
    const headers = opts.headers || {};
    calls.push({ method: method, path: u.pathname, search: u.search, headers: headers, body: opts.body });
    const send = (status, body) => new Response(body === undefined ? '' : JSON.stringify(body), { status: status, headers: { 'Content-Type': 'application/json' } });

    let m = /^\/rest\/v1\/(\w+)$/.exec(u.pathname);
    if (m) {
      if (headers.apikey !== process.env.SUPABASE_SECRET_KEY) return send(401, { message: 'no key' });
      const table = db[m[1]];
      if (!table) return send(404, { message: 'no table' });
      const q = parse(u.search.slice(1));
      const prefer = String(headers.Prefer || '');
      const wantRows = /return=representation/.test(prefer);
      if (method === 'GET') {
        let rows = table.filter(r => match(r, q.filters));
        if (q.params.limit) rows = rows.slice(0, Number(q.params.limit));
        if (q.params.select) {
          const cols = q.params.select.split(',');
          rows = rows.map(r => { const o = {}; cols.forEach(c => { o[c] = r[c]; }); return o; });
        }
        return send(200, rows);
      }
      const body = JSON.parse(opts.body);
      if (method === 'PATCH') {
        if (m[1] === 'av_variations' && 'updated_by' in body && db._noUpdatedBy) return send(400, { message: "Could not find the 'updated_by' column", code: 'PGRST204' });
        const rows = table.filter(r => match(r, q.filters));
        rows.forEach(r => Object.assign(r, body));
        return send(200, wantRows ? rows : undefined);
      }
      if (method === 'POST') {
        const list = Array.isArray(body) ? body : [body];
        if (m[1] === 'av_variations' && list.some(r => 'updated_by' in r) && db._noUpdatedBy) return send(400, { message: "Could not find the 'updated_by' column of 'av_variations'", code: 'PGRST204' });
        const keys = q.params.on_conflict ? q.params.on_conflict.split(',') : null;
        const out = [];
        list.forEach(r => {
          const found = keys && table.find(x => keys.every(k => String(x[k]) === String(r[k])));
          if (found) {
            if (/merge-duplicates/.test(prefer)) Object.assign(found, r);
            out.push(found);
          } else {
            const row = Object.assign({}, r);
            if (m[1] === 'av_projects' || m[1] === 'av_variations') row.id = row.id || nextId++;
            table.push(row);
            out.push(row);
          }
        });
        return send(201, wantRows ? out : undefined);
      }
    }
    m = /^\/storage\/v1\/object\/(upload\/)?sign\/av-files\/(.+)$/.exec(u.pathname);
    if (m && method === 'POST') {
      if (headers.apikey !== process.env.SUPABASE_SECRET_KEY) return send(401, { message: 'no key' });
      const path = decodeURIComponent(m[2]);
      if (m[1]) return send(200, { url: '/object/upload/sign/av-files/' + m[2] + '?token=up', token: 'up' });
      if (!files[path]) return send(400, { message: 'Object not found' });
      return send(200, { signedURL: '/object/sign/av-files/' + m[2] + '?token=down' });
    }
    return send(404, { message: 'not faked: ' + method + ' ' + u.pathname });
  }

  return { db: db, files: files, calls: calls, fetch: fetchFake };
}

function event(method, opts) {
  opts = opts || {};
  return { httpMethod: method, headers: opts.token ? { authorization: 'Bearer ' + opts.token } : {},
           queryStringParameters: opts.query || {}, body: opts.body === undefined ? '' : JSON.stringify(opts.body), isBase64Encoded: false };
}

const SEED = {
  av_users: [
    { email: 'admin@axis.test', name: 'Admin', level: 'admin', offices: ['*'], projects: {} },
    { email: 'ed@axis.test', name: 'Ed', level: 'editor', offices: ['VIC'], projects: { VIC: ['1'] } },
    { email: 'vi@axis.test', name: 'Vi', level: 'viewer', offices: ['VIC'], projects: {} },
    { email: 'no@axis.test', name: 'No', level: 'none', offices: [], projects: {} }
  ],
  av_settings: [{ key: 'new_user', value: { level: 'viewer', offices: ['VIC'] } }],
  av_projects: [
    { id: 1, state: 'VIC', title: 'Austin Hospital', folder_path: '/Shared Documents/15.Projects_VIC/1507V', site_url: 'https://axisplumbingptyltd.sharepoint.com/sites/AXPVIC', active: true, deleted: false, rates_path: 'rates/1/1-rates.xlsx' },
    { id: 2, state: 'VIC', title: 'Warrnambool', folder_path: '', site_url: '', active: true, deleted: false },
    { id: 3, state: 'NSW', title: 'Sydney Job', folder_path: '/Shared Documents/NSW/3', site_url: '', active: true, deleted: false }
  ],
  av_variations: [
    { id: 10, state: 'VIC', project_id: 1, variation_ref: 'VAR-001', variation_file_path: 'variation-files/VIC/1/VAR-001.json', updated_at: '2026-12-01' },
    { id: 11, state: 'NSW', project_id: 3, variation_ref: 'VAR-001', variation_file_path: '', updated_at: '2026-12-01' }
  ],
  av_offices: [{ code: 'VIC', details: { phone: '03 0000 0000' } }]
};

module.exports = { token, fakeSupabase, event, SEED, TENANT, CLIENT, SB };
