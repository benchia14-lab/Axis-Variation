/* ============================================================================
   THE DATABASE — projects, the variation log, offices, people and files
   ============================================================================
   Everything is kept in Supabase, but the browser never talks to Supabase
   itself and holds no key for it. Each function here asks the server's data
   function (netlify/functions/data.js) to do one named thing, with the
   person's Microsoft sign-in attached (assets/api.js). The server checks who
   they are and what they may do, every time; the screens hiding buttons is
   only a convenience on top of that.

   Files go up and down through short-lived signed links the server hands
   out for one path it chose, so a big variation file does not have to pass
   through the function.

   The names and shapes here are what they were when this file talked to
   Supabase directly, so the rest of the app did not have to change.
============================================================================ */

const AxisDb = (function(){

  const on = () => typeof Api !== 'undefined' && Api.available();
  const call = (action, params) => Api.data(action, params);
  // who did something is never sent: the server takes it from the sign-in

  /* ---- projects ------------------------------------------------------------ */

  // every project for an office the person may see (opts.all: every one, for
  // the permissions screen; administrators only)
  const listProjects = (state, opts) => call('listProjects', { state: state, all: !!(opts && opts.all) });

  // new when it has no id; returns the project as saved
  const saveProject = p => call('saveProject', { project: p });

  const allProjects = () => call('allProjects');
  const variationCounts = () => call('variationCounts');
  const moveProject = (id, to) => call('moveProject', { id: id, to: to });
  const setProjectDeleted = (id, deleted) => call('setProjectDeleted', { id: id, deleted: !!deleted });
  const setProjectActive = (id, active) => call('setProjectActive', { id: id, active: !!active });

  /* ---- files ---------------------------------------------------------------- */

  function base64Bytes(b64){
    const bin = atob(String(b64).replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for(let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // to a signed link from uploadUrl
  async function put(url, bytes, type){
    let res;
    try {
      res = await fetch(url, { method: 'PUT', body: bytes,
        headers: { 'Content-Type': type || 'application/octet-stream', 'x-upsert': 'true' } });
    } catch(e){ throw new Error('The file could not be stored — check the connection and try again.'); }
    if(!res.ok) throw new Error('The file could not be stored (' + res.status + ').');
  }

  async function fromSignedUrl(url){
    let res;
    try { res = await fetch(url, { cache: 'no-store' }); }
    catch(e){ throw new Error('The file could not be fetched — check the connection and try again.'); }
    if(!res.ok){
      const err = new Error('The file could not be fetched (' + res.status + ').');
      if(res.status === 400 || res.status === 404) err.status = 404;
      throw err;
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  // a stored file, by the path a project or variation points at
  async function download(path){
    const out = await call('fileUrl', { path: path });
    return fromSignedUrl(out.url);
  }

  // a project's agreed schedule of rates: stored, and the project pointed at it
  async function saveRates(projectId, bytes, name){
    const up = await call('uploadUrl', { kind: 'rates', projectId: projectId, name: name });
    await put(up.url, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return saveProject({ id: projectId, ratesFile: up.path, ratesName: name, ratesUploadedAt: new Date().toISOString() });
  }

  /* ---- the variation log ---------------------------------------------------- */

  const listVariations = (state, projectId) => call('listVariations', { state: state, projectId: projectId || '' });

  // insert or update by office + project + reference; a file sent with it is
  // stored first and the row points at it
  async function writeVariation(p){
    if(!p.state || !p.projectId || !p.variationRef) throw new Error('A variation needs an office, a project and a reference to be saved.');
    const row = Object.assign({}, p);
    delete row.attachment;
    if(p.attachment && p.attachment.contentBase64){
      const up = await call('uploadUrl', { kind: 'variation', state: p.state, projectId: p.projectId, variationRef: p.variationRef });
      await put(up.url, base64Bytes(p.attachment.contentBase64), 'application/json');
      row.variationFilePath = up.path;
    }
    await call('saveVariation', { variation: row });
    return { ok: true };
  }

  // the variation file stored with a row, parsed
  async function variationFile(state, projectId, variationRef){
    const out = await call('variationFileUrl', { state: state, projectId: projectId, variationRef: variationRef });
    return JSON.parse(new TextDecoder().decode(await fromSignedUrl(out.url)));
  }

  /* ---- people and what they may do ----------------------------------------- */

  // the person signed in: made on their first sign-in, level as the server sees it
  const myProfile = () => call('getMyProfile');
  const listUsers = () => call('listUsers');
  const saveUser = u => call('saveUser', { user: u });
  const getSetting = key => call('getSetting', { key: key });
  const setSetting = (key, value) => call('setSetting', { key: key, value: value });

  /* ---- the office register ------------------------------------------------- */

  // [{ code, ...fields changed from assets/state-register.js }]
  const listOffices = () => call('listOffices');
  // one row per office, replaced whole: list is [{ code, details }]
  const saveOffices = list => call('saveOffices', { list: list });

  return { on: on, listProjects: listProjects, saveProject: saveProject, saveRates: saveRates,
           listVariations: listVariations, writeVariation: writeVariation, variationFile: variationFile,
           download: download, listOffices: listOffices, saveOffices: saveOffices,
           myProfile: myProfile, listUsers: listUsers, saveUser: saveUser, getSetting: getSetting, setSetting: setSetting,
           allProjects: allProjects, variationCounts: variationCounts, moveProject: moveProject,
           setProjectDeleted: setProjectDeleted, setProjectActive: setProjectActive };
})();
