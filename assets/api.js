/* ============================================================================
   THE APP'S API: every call to the server goes through here
   ============================================================================
   The app has exactly two server endpoints, both Netlify functions that check
   the caller's Microsoft sign-in on every request:

     /.netlify/functions/data   projects, the variation log, offices, people,
                                settings and stored files (netlify/functions/data.js)
     /.netlify/functions/flow   the Power Automate flows (netlify/functions/flow.js)

   apiFetch adds "Authorization: Bearer <access token>" to each call. A 401
   means the token was refused: it gets a fresh one and tries once more, then
   sends the person back to sign in.

   The browser holds no flow URLs and no database key. A copy opened from the
   disk has no server, so it has no data and no flows.
============================================================================ */

const Api = (function(){

  // a page served by a web server can reach the functions; one opened from
  // the disk cannot
  const available = () => location.protocol === 'http:' || location.protocol === 'https:';
  const signedIn = () => typeof AxisAuth !== 'undefined' && !!window.AXIS_USER && !!window.AXIS_USER.username;

  async function withToken(options, fresh){
    const o = Object.assign({}, options || {});
    o.headers = Object.assign({}, o.headers || {});
    // served from this machine for testing, boot.js skips the sign-in, so
    // there is no token to send
    if(signedIn()) o.headers.Authorization = 'Bearer ' + await AxisAuth.getToken(!!fresh);
    o.cache = 'no-store';
    return o;
  }

  async function apiFetch(path, options){
    let res = await fetch(path, await withToken(options, false));
    if(res.status === 401 && signedIn()){
      res = await fetch(path, await withToken(options, true));
      if(res.status === 401){
        location.replace('login.html');
        return new Promise(() => {});
      }
    }
    return res;
  }

  async function failure(res){
    let message = '';
    try { const body = await res.json(); message = body && body.error; } catch(e){}
    const err = new Error(message || ('The server answered ' + res.status + '.'));
    err.status = res.status;
    return err;
  }

  // one named action of the data function: resolves to its result
  async function data(action, params){
    if(!available()) throw new Error('This copy is not connected to the server, so it has no data.');
    let res;
    try {
      res = await apiFetch('/.netlify/functions/data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: action, params: params || {} })
      });
    } catch(e){
      throw new Error('The server could not be reached — check the connection and try again.');
    }
    if(!res.ok) throw await failure(res);
    const body = await res.json();
    return body ? body.result : null;
  }

  return { apiFetch: apiFetch, data: data, available: available, failure: failure };
})();

const apiFetch = Api.apiFetch;

/* Trigger URLs and a Settings unlock used to be kept in this browser. Neither
   is used any more, and a stored trigger URL is a credential, so they are
   cleared on load. The column mapping saved beside the URLs is kept. */
(function forgetOldSecrets(){
  try {
    const KEY = 'variationCoverSheet:flows';
    const raw = localStorage.getItem(KEY);
    if(raw){
      const old = JSON.parse(raw) || {};
      const keep = old.columnMap && typeof old.columnMap === 'object' ? { columnMap: old.columnMap } : null;
      if(keep) localStorage.setItem(KEY, JSON.stringify(keep));
      else localStorage.removeItem(KEY);
    }
    localStorage.removeItem('variationCoverSheet:blindFlows');
  } catch(e){}
  try { sessionStorage.removeItem('vcs-settings-unlocked'); } catch(e){}
})();
