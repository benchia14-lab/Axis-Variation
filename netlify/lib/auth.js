/* Who is calling: checks the Microsoft access token the browser sends with
   every request to /.netlify/functions/*.

   The browser signs in with MSAL and asks for a token addressed to this app's
   own API (api://<client id>/access_as_user). That token is signed by
   Microsoft; checking its signature against the tenant's published keys, and
   its issuer, audience, tenant, scope and expiry, is what proves the caller is
   a signed-in Axis account. Nothing the browser says about itself is trusted.

   Environment variables (neither is secret):
     ENTRA_TENANT_ID       e52a9a87-78f1-4048-b915-d974ad3d98ac
     ENTRA_API_CLIENT_ID   7485bf02-3fbf-478b-a4d0-05ddcc3b1c1e

   Lives outside netlify/functions so Netlify does not take it for a function;
   the functions require it and the bundler carries it with them. */

const { createRemoteJWKSet, jwtVerify } = require('jose');

class AuthError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

let jwks = null;
let jwksTenant = '';
function keysFor(tenant) {
  // made once per warm function and reused: jose caches the keys and refetches
  // them only when a token names a key it has not seen
  if (!jwks || jwksTenant !== tenant) {
    jwks = createRemoteJWKSet(new URL('https://login.microsoftonline.com/' + tenant + '/discovery/v2.0/keys'));
    jwksTenant = tenant;
  }
  return jwks;
}

function bearer(event) {
  const h = (event && event.headers) || {};
  const value = h.authorization || h.Authorization || '';
  const m = /^Bearer\s+(\S+)$/i.exec(value);
  return m ? m[1] : '';
}

async function requireUser(event) {
  const TENANT = (process.env.ENTRA_TENANT_ID || '').trim();
  const CLIENT = (process.env.ENTRA_API_CLIENT_ID || '').trim();
  if (!TENANT || !CLIENT) throw new AuthError(500, 'Sign-in is not configured on the server.');
  const token = bearer(event);
  if (!token) throw new AuthError(401, 'Not signed in.');
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keysFor(TENANT), {
      issuer: ['https://login.microsoftonline.com/' + TENANT + '/v2.0', 'https://sts.windows.net/' + TENANT + '/'],
      audience: [CLIENT, 'api://' + CLIENT],
      algorithms: ['RS256'],
      clockTolerance: 60
    }));
  } catch (e) {
    throw new AuthError(401, 'Sign-in token is not valid or has expired.');
  }
  if (payload.tid !== TENANT) throw new AuthError(403, 'Not an Axis account.');
  const scopes = String(payload.scp || '').split(' ');
  if (scopes.indexOf('access_as_user') === -1) throw new AuthError(403, 'Token is not for this app.');
  const email = String(payload.preferred_username || payload.upn || payload.email || '').trim().toLowerCase();
  if (!email) throw new AuthError(403, 'No email on the sign-in token.');
  return { email: email, name: String(payload.name || email), oid: payload.oid || '' };
}

module.exports = { requireUser, AuthError };
