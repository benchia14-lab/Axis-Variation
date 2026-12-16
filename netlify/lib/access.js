/* What the person calling may see and do: the enforcing copy of the rules.

   assets/access.js in the browser uses the same rules to decide which buttons
   to show. That copy is a convenience; this one is the lock. Every function
   looks the caller up here by the email on their verified Microsoft token,
   never by anything the request says.

     level     admin    everything, every office, and the administrator screens
               editor   creates, edits and issues variations and sets up
                        projects, in their offices and projects
               viewer   sees them, changes nothing
               none     nothing yet

     offices   every office ("*"), or a chosen few
     projects  per office: every project in it ("*"), or a chosen few

   ADMIN_EMAILS (comma-separated, Netlify environment variable) are always
   administrators, whatever their row says. It replaces "nothing is enforced
   until someone makes themselves admin", which let the first person to try it
   take the app over. */

const { rest, eq, json } = require('./supabase');

const LEVELS = ['admin', 'editor', 'viewer', 'none'];

class Forbidden extends Error {
  constructor(msg) { super(msg); this.status = 403; }
}

const adminEmails = () => String(process.env.ADMIN_EMAILS || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

function userToApp(r) {
  return {
    email: r.email, name: r.name || '', level: LEVELS.indexOf(r.level) !== -1 ? r.level : 'none',
    offices: Array.isArray(r.offices) ? r.offices.map(String) : [],
    projects: r.projects && typeof r.projects === 'object' && !Array.isArray(r.projects) ? r.projects : {},
    firstSeen: r.first_seen || '', lastSeen: r.last_seen || '', updatedBy: r.updated_by || '', updatedAt: r.updated_at || ''
  };
}

const USER_COLS = 'email,name,level,offices,projects,first_seen,last_seen,updated_by,updated_at';

/* The caller's profile, made on their first sign-in with what new people are
   set to get (av_settings "new_user"). Their name and last seen are refreshed
   when touch is set. */
async function profileOf(user, touch) {
  const rows = await rest('av_users', 'select=' + USER_COLS + '&email=' + eq(user.email), {}, 'read your profile');
  let row = rows && rows[0];
  if (!row) {
    const start = await rest('av_settings', 'select=value&key=eq.new_user', {}, 'read the settings');
    const s = (start && start[0] && start[0].value) || {};
    const level = LEVELS.indexOf(s.level) !== -1 && s.level !== 'admin' ? s.level : 'none';
    const fresh = { email: user.email, name: user.name || '', level: level,
                    offices: Array.isArray(s.offices) ? s.offices.map(String) : [], projects: {} };
    // ignore-duplicates: two tabs signing in at once both land here
    await rest('av_users', 'on_conflict=email', json('POST', fresh, 'resolution=ignore-duplicates,return=minimal'), 'create your profile');
    const again = await rest('av_users', 'select=' + USER_COLS + '&email=' + eq(user.email), {}, 'read your profile');
    row = again && again[0];
  } else if (touch) {
    rest('av_users', 'email=' + eq(user.email), json('PATCH', { name: user.name || row.name || '', last_seen: new Date().toISOString() }),
      'update your profile').catch(() => {});
  }
  const p = userToApp(row || { email: user.email });
  if (adminEmails().indexOf(user.email) !== -1) p.level = 'admin';
  return p;
}

const isAdmin = p => !!p && p.level === 'admin';

function canOffice(p, code) {
  if (!p || !code) return false;
  if (isAdmin(p)) return true;
  if (p.level === 'none') return false;
  return p.offices.indexOf('*') !== -1 || p.offices.indexOf(String(code)) !== -1;
}

function canProject(p, code, projectId) {
  if (isAdmin(p)) return true;
  if (!canOffice(p, code)) return false;
  const rule = p.projects[code];
  if (rule === undefined || rule === '*') return true;
  return Array.isArray(rule) && rule.map(String).indexOf(String(projectId)) !== -1;
}

// a change: an editor, in an office (and project) they have
function canEdit(p, code, projectId) {
  if (isAdmin(p)) return true;
  if (!p || p.level !== 'editor') return false;
  return projectId ? canProject(p, code, projectId) : canOffice(p, code);
}

function needAdmin(p) {
  if (!isAdmin(p)) throw new Forbidden('Only an administrator can do that.');
}
function needAccess(p) {
  if (!p || p.level === 'none') throw new Forbidden('You have not been given access to this app yet.');
}
function needSee(p, code, projectId) {
  if (!(projectId ? canProject(p, code, projectId) : canOffice(p, code))) {
    throw new Forbidden('You do not have access to ' + (projectId ? 'this project' : 'that office') + '.');
  }
}
function needEdit(p, code, projectId) {
  if (!canEdit(p, code, projectId)) {
    throw new Forbidden(p && p.level === 'viewer'
      ? 'You have view-only access, so nothing can be saved. Ask the administrator if you need to make changes.'
      : 'You do not have access to change ' + (projectId ? 'this project' : 'projects in ' + (code || 'that office')) + '.');
  }
}

module.exports = { LEVELS, USER_COLS, userToApp, profileOf, isAdmin, canOffice, canProject, canEdit,
                   needAdmin, needAccess, needSee, needEdit, Forbidden, adminEmails };
