/* The Netlify functions: sign-in is required everywhere, and what each person
   may do is enforced on the server. Run with: npm test */

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { token, fakeSupabase, event, SEED, TENANT } = require('./helpers');

const data = require('../netlify/functions/data');
const flow = require('../netlify/functions/flow');

let fake;
const realFetch = global.fetch;
const flowCalls = [];
// fake trigger URLs, spelt so a search of the repository for real ones stays clean
const SIG = 'si' + 'g=';
function reset(seed) {
  fake = fakeSupabase(seed || SEED);
  flowCalls.length = 0;
  global.fetch = async (url, opts) => {
    if (String(url).startsWith(process.env.SUPABASE_URL)) return fake.fetch(url, opts);
    if (String(url).startsWith('https://flows.test/')) {
      flowCalls.push({ url: String(url), body: JSON.parse(opts.body), type: opts.headers['Content-Type'] });
      return new Response(JSON.stringify({ ok: true, echo: 'see https://flows.test/file?' + SIG + 'SECRETSECRET123' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('unexpected fetch ' + url);
  };
}
process.env.FILE_PDF_URL = 'https://flows.test/file?' + SIG + 'SECRETSECRET123';
process.env.WRITE_PROFESSIONALLY_URL = 'https://flows.test/describe?' + SIG + 'OTHERSECRET4567';

async function act(email, action, params) {
  const res = await data.handler(event('POST', { token: email && await token(email), body: { action: action, params: params || {} } }));
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

test.beforeEach(() => reset());
test.after(() => { global.fetch = realFetch; });

/* ---- sign-in -------------------------------------------------------------- */

test('no token, a junk token, or the wrong kind of token is refused', async () => {
  for (const ev of [event('POST', { body: { action: 'listOffices' } }),
                    Object.assign(event('POST', { body: { action: 'listOffices' } }), { headers: { authorization: 'Bearer abc.def.ghi' } })]) {
    assert.strictEqual((await data.handler(ev)).statusCode, 401);
  }
  const bad = [
    { aud: '00000003-0000-0000-c000-000000000000' },                              // a Graph token
    { iss: 'https://login.microsoftonline.com/other-tenant/v2.0' },
    { tid: 'other-tenant' },
    { scp: 'User.Read' },
    { exp: Math.floor(Date.now() / 1000) - 3600 },
    { key: crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey }  // not Microsoft's key
  ];
  for (const over of bad) {
    const t = await token('admin@axis.test', over);
    const res = await data.handler(event('POST', { token: t, body: { action: 'listOffices' } }));
    assert.ok([401, 403].includes(res.statusCode), JSON.stringify(over) + ' gave ' + res.statusCode);
  }
  // and nothing reached the database
  assert.strictEqual(fake.calls.length, 0);
});

test('the flow function refuses GET and POST without a sign-in', async () => {
  assert.strictEqual((await flow.handler(event('GET'))).statusCode, 401);
  assert.strictEqual((await flow.handler(event('POST', { query: { target: 'logRead' }, body: {} }))).statusCode, 401);
  assert.strictEqual(flowCalls.length, 0);
});

/* ---- who am I ------------------------------------------------------------- */

test('a first sign-in gets a profile, keyed by the email on the token, never admin', async () => {
  const r = await act('new@axis.test', 'getMyProfile');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.result.email, 'new@axis.test');
  assert.strictEqual(r.body.result.level, 'viewer');
  assert.ok(fake.db.av_users.find(u => u.email === 'new@axis.test'));
});

test('ADMIN_EMAILS are administrators whatever their row says', async () => {
  process.env.ADMIN_EMAILS = 'Vi@axis.test, someone@else.test';
  try {
    assert.strictEqual((await act('vi@axis.test', 'getMyProfile')).body.result.level, 'admin');
    assert.strictEqual((await act('vi@axis.test', 'listUsers')).status, 200);
  } finally { delete process.env.ADMIN_EMAILS; }
  assert.strictEqual((await act('vi@axis.test', 'listUsers')).status, 403);
});

test('someone with no access can ask who they are, and nothing else', async () => {
  assert.strictEqual((await act('no@axis.test', 'getMyProfile')).status, 200);
  assert.strictEqual((await act('no@axis.test', 'listOffices')).status, 403);
  assert.strictEqual((await act('no@axis.test', 'listProjects', { state: 'VIC' })).status, 403);
});

/* ---- administrators only --------------------------------------------------- */

test('only an administrator can change permissions or settings', async () => {
  for (const who of ['ed@axis.test', 'vi@axis.test']) {
    assert.strictEqual((await act(who, 'saveUser', { user: { email: who, level: 'admin', offices: ['*'] } })).status, 403);
    assert.strictEqual((await act(who, 'setSetting', { key: 'new_user', value: { level: 'editor' } })).status, 403);
    assert.strictEqual((await act(who, 'saveOffices', { list: [{ code: 'VIC', details: {} }] })).status, 403);
    assert.strictEqual((await act(who, 'listUsers')).status, 403);
    assert.strictEqual((await act(who, 'allProjects')).status, 403);
    assert.strictEqual((await act(who, 'moveProject', { id: 1, to: 'NSW' })).status, 403);
  }
  assert.strictEqual(fake.db.av_users.find(u => u.email === 'ed@axis.test').level, 'editor');
  const r = await act('admin@axis.test', 'saveUser', { user: { email: 'ed@axis.test', level: 'viewer', offices: ['VIC', '<x>'], projects: { VIC: ['1', 'x'] } } });
  assert.strictEqual(r.status, 200);
  const ed = fake.db.av_users.find(u => u.email === 'ed@axis.test');
  assert.deepStrictEqual([ed.level, ed.offices, ed.projects, ed.updated_by], ['viewer', ['VIC'], { VIC: ['1'] }, 'admin']);
});

test('new people can never be set up as administrators automatically', async () => {
  await act('admin@axis.test', 'setSetting', { key: 'new_user', value: { level: 'admin', offices: ['*'] } });
  assert.strictEqual(fake.db.av_settings[0].value.level, 'none');
  assert.strictEqual((await act('admin@axis.test', 'getSetting', { key: 'secret_thing' })).status, 400);
});

/* ---- projects and variations ------------------------------------------------ */

test('people see only the offices and projects they are given', async () => {
  const ed = await act('ed@axis.test', 'listProjects', { state: 'VIC' });
  assert.deepStrictEqual(ed.body.result.map(p => p.id), ['1']);
  assert.deepStrictEqual((await act('ed@axis.test', 'listProjects', { state: 'NSW' })).body.result, []);
  assert.strictEqual((await act('ed@axis.test', 'listProjects', { state: 'VIC', all: true })).status, 403);
  const vi = await act('vi@axis.test', 'listProjects', { state: 'VIC' });
  assert.deepStrictEqual(vi.body.result.map(p => p.id).sort(), ['1', '2']);
  assert.deepStrictEqual((await act('ed@axis.test', 'listVariations', { state: 'NSW' })).body.result, []);
});

test('a viewer cannot save; an editor only in their own office and projects', async () => {
  assert.strictEqual((await act('vi@axis.test', 'saveProject', { project: { state: 'VIC', project: 'New' } })).status, 403);
  assert.strictEqual((await act('ed@axis.test', 'saveProject', { project: { state: 'NSW', project: 'New' } })).status, 403);
  assert.strictEqual((await act('ed@axis.test', 'saveProject', { project: { id: 2, project: 'Renamed' } })).status, 403);
  const made = await act('ed@axis.test', 'saveProject', { project: { state: 'VIC', project: 'New one', createdBy: 'spoofed' } });
  assert.strictEqual(made.status, 200);
  assert.strictEqual(fake.db.av_projects.find(p => p.title === 'New one').created_by, 'ed');
  // an existing project cannot be moved to another office by saving it
  await act('ed@axis.test', 'saveProject', { project: { id: 1, project: 'Austin', state: 'NSW' } });
  assert.strictEqual(fake.db.av_projects.find(p => p.id === 1).state, 'VIC');
});

test('a project can only point at a rates file stored for it', async () => {
  const r = await act('ed@axis.test', 'saveProject', { project: { id: 1, ratesFile: 'variation-files/NSW/3/VAR-001.json' } });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await act('ed@axis.test', 'saveProject', { project: { id: 1, ratesFile: 'rates/1/2-x.xlsx' } })).status, 200);
});

test('saving a variation records who did it, from the token', async () => {
  const r = await act('ed@axis.test', 'saveVariation', { variation: { state: 'VIC', projectId: '1', variationRef: 'VAR-002', updatedBy: 'someone else', status: 'Draft' } });
  assert.strictEqual(r.status, 200);
  const row = fake.db.av_variations.find(v => v.variation_ref === 'VAR-002');
  assert.strictEqual(row.updated_by, 'ed@axis.test');
  assert.strictEqual(row.project_id, 1);
});

test('saving a variation still works before updated_by exists', async () => {
  reset(Object.assign({}, SEED, { _noUpdatedBy: true }));
  const r = await act('ed@axis.test', 'saveVariation', { variation: { state: 'VIC', projectId: '1', variationRef: 'VAR-003' } });
  assert.strictEqual(r.status, 200);
  assert.ok(fake.db.av_variations.find(v => v.variation_ref === 'VAR-003'));
});

test('a variation cannot be written into a project in another office', async () => {
  // admin, so access is not what stops it: the project is in NSW
  const r = await act('admin@axis.test', 'saveVariation', { variation: { state: 'VIC', projectId: '3', variationRef: 'VAR-009' } });
  assert.strictEqual(r.status, 400);
  assert.strictEqual((await act('ed@axis.test', 'saveVariation', { variation: { state: 'VIC', projectId: '2', variationRef: 'VAR-1' } })).status, 403);
});

/* ---- files ---------------------------------------------------------------- */

test('upload paths are decided by the server', async () => {
  const r = await act('ed@axis.test', 'uploadUrl', { kind: 'rates', projectId: '1', name: '../../variation-files/x.json' });
  assert.strictEqual(r.status, 200);
  assert.match(r.body.result.path, /^rates\/1\/\d+-variation-files_x\.json$/);
  assert.match(r.body.result.url, /^http:\/\/fake-supabase\.test\/storage\/v1\/object\/upload\/sign\/av-files\//);
  const v = await act('ed@axis.test', 'uploadUrl', { kind: 'variation', state: 'VIC', projectId: '1', variationRef: 'VAR 7/../x' });
  assert.strictEqual(v.body.result.path, 'variation-files/VIC/1/VAR_7___x.json');
  assert.strictEqual((await act('vi@axis.test', 'uploadUrl', { kind: 'rates', projectId: '1', name: 'x.xlsx' })).status, 403);
  // and a variation may only point at its own file
  const bad = await act('ed@axis.test', 'saveVariation', { variation: { state: 'VIC', projectId: '1', variationRef: 'VAR-001', variationFilePath: 'rates/1/1-rates.xlsx' } });
  assert.strictEqual(bad.status, 400);
});

test('a file link is only given for a file of a project you can see', async () => {
  fake.files['rates/1/1-rates.xlsx'] = 'x';
  fake.files['variation-files/NSW/3/VAR-001.json'] = 'x';
  const ok = await act('vi@axis.test', 'fileUrl', { path: 'rates/1/1-rates.xlsx' });
  assert.strictEqual(ok.status, 200);
  assert.match(ok.body.result.url, /token=down$/);
  assert.strictEqual((await act('ed@axis.test', 'fileUrl', { path: 'variation-files/NSW/3/VAR-001.json' })).status, 403);
  for (const path of ['../secret', 'other/1/x', 'rates/1/../../x', '']) {
    assert.strictEqual((await act('admin@axis.test', 'fileUrl', { path: path })).status, 400, path);
  }
  assert.strictEqual((await act('ed@axis.test', 'variationFileUrl', { state: 'NSW', projectId: '3', variationRef: 'VAR-001' })).status, 403);
});

test('there is no generic query action', async () => {
  for (const action of ['rest', 'query', 'sql', '__proto__', 'constructor', 'toString']) {
    assert.strictEqual((await act('admin@axis.test', action, {})).status, 400, action);
  }
});

/* ---- flows ---------------------------------------------------------------- */

async function callFlow(email, target, body) {
  const res = await flow.handler(event('POST', { token: await token(email), query: { target: target }, body: body }));
  return { status: res.statusCode, text: res.body };
}

test('filing goes to the folder stored for the project, not the one in the request', async () => {
  const r = await callFlow('ed@axis.test', 'file', { state: 'VIC', projectId: '1', fileName: 'a.pdf', pdfBase64: 'AAAA',
    folderPath: '/Shared Documents/Someone Else', siteUrl: 'https://evil.example/sites/x', _caller: 'spoof@x' });
  assert.strictEqual(r.status, 200);
  const sent = flowCalls[0];
  assert.strictEqual(sent.type, 'text/plain');
  assert.strictEqual(sent.body.folderPath, '/Shared Documents/15.Projects_VIC/1507V');
  assert.strictEqual(sent.body.siteUrl, 'https://axisplumbingptyltd.sharepoint.com/sites/AXPVIC');
  assert.strictEqual(sent.body._caller, 'ed@axis.test');
  // the trigger URL never comes back
  assert.ok(!/SECRETSECRET123/.test(r.text));
});

test('a project with no site falls back to the office site only if it is Axis SharePoint', async () => {
  await callFlow('vi@axis.test', 'describe', { notes: 'x' });
  const admin = 'admin@axis.test';
  await callFlow(admin, 'file', { state: 'VIC', projectId: '2', siteUrl: 'https://evil.example/sites/x' });
  assert.strictEqual(flowCalls[1].body.siteUrl, '');
  await callFlow(admin, 'file', { state: 'VIC', projectId: '2', siteUrl: 'https://axisplumbingptyltd.sharepoint.com/sites/AXPVIC' });
  assert.strictEqual(flowCalls[2].body.siteUrl, 'https://axisplumbingptyltd.sharepoint.com/sites/AXPVIC');
});

test('a viewer cannot file, and nobody can file into a project they lack', async () => {
  assert.strictEqual((await callFlow('vi@axis.test', 'file', { state: 'VIC', projectId: '1' })).status, 403);
  assert.strictEqual((await callFlow('ed@axis.test', 'file', { state: 'VIC', projectId: '2' })).status, 403);
  assert.strictEqual((await callFlow('ed@axis.test', 'file', { state: 'NSW', projectId: '3' })).status, 403);
  assert.strictEqual((await callFlow('no@axis.test', 'describe', { notes: 'x' })).status, 403);
  assert.strictEqual((await callFlow('ed@axis.test', 'file', { projectId: '1' })).status, 400);
  assert.strictEqual(flowCalls.length, 0);
});

test('flow GET says yes or no per flow, never the URL', async () => {
  const res = await flow.handler(event('GET', { token: await token('vi@axis.test') }));
  assert.strictEqual(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.strictEqual(body.configured.file, true);
  assert.strictEqual(body.configured.rates, false);
  assert.ok(!/flows\.test/.test(res.body));
});

test('an oversized body is refused before anything else happens', async () => {
  const big = { state: 'VIC', projectId: '1', pdfBase64: 'A'.repeat(6 * 1024 * 1024 + 10) };
  assert.strictEqual((await callFlow('admin@axis.test', 'file', big)).status, 413);
  assert.strictEqual(flowCalls.length, 0);
});
