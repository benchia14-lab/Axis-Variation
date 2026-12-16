/* ============================================================================
   ACCESS — who is signed in, and what they may see and do
   ============================================================================
   Everyone who signs in gets a profile (av_users), keyed by their Microsoft
   email. The administrator gives each one, in Administrator settings →
   Permissions:

     level     admin    everything, every office, and the settings
               editor   creates, edits and issues variations and sets up
                        projects, in their offices and projects
               viewer   sees them, changes nothing
               none     nothing yet: the app tells them to ask

     offices   every office ("*"), or a chosen few
     projects  per office: every project in it ("*"), or a chosen few

   THE SERVER DECIDES. netlify/lib/access.js holds the same rules and is the
   one that counts: every request to the data and flow functions is checked
   there against the profile found by the email on the person's verified
   Microsoft token. The profile here is the server's answer to "who am I", and
   this copy of the rules only decides which buttons and screens to show.
   Changing anything in this file in a browser changes what that browser
   shows, never what the server lets it do.

   Administrators are the profiles set to admin, plus everyone named in the
   ADMIN_EMAILS environment variable on Netlify.

   A copy opened from the disk has no server and no data, and is not
   restricted.
============================================================================ */

const Access = (function(){

  const LEVELS = ['admin', 'editor', 'viewer', 'none'];
  const LABELS = { admin: 'Administrator', editor: 'Editor', viewer: 'View only', none: 'No access' };

  let me = null;          // the profile, or null when nothing is enforced
  let enforced = false;
  let problem = '';

  const email = () => String((window.AXIS_USER && window.AXIS_USER.username) || '').trim().toLowerCase();
  const dbOn = () => typeof AxisDb !== 'undefined' && AxisDb.on();

  // called once, by boot.js, before the app starts
  async function load(){
    me = null; enforced = false; problem = '';
    if(!email() || !dbOn()) return;      // a copy with no sign-in or no server: nothing to enforce against
    enforced = true;
    try {
      me = await AxisDb.myProfile();
    } catch(err){
      console.error(err);
      // the profile could not be read: show nothing rather than everything
      problem = err.message || 'Your access could not be checked.';
      me = { email: email(), level: 'none', offices: [], projects: {} };
    }
  }

  const level = () => !enforced ? 'admin' : (me ? me.level : 'none');
  const isAdmin = () => level() === 'admin';

  function canOffice(code){
    if(!enforced || isAdmin()) return true;
    if(level() === 'none' || !me) return false;
    return me.offices.indexOf('*') !== -1 || me.offices.indexOf(code) !== -1;
  }

  function canProject(code, projectId){
    if(!enforced || isAdmin()) return true;
    if(!canOffice(code)) return false;
    const rule = me.projects[code];
    if(rule === undefined || rule === '*') return true;
    return Array.isArray(rule) && rule.map(String).indexOf(String(projectId)) !== -1;
  }

  // a change: an editor, in an office (and project) they have; with no
  // office known, being an editor somewhere is as far as it can be checked
  function canEdit(code, projectId){
    if(!enforced || isAdmin()) return true;
    if(level() !== 'editor') return false;
    if(!code) return true;
    return projectId ? canProject(code, projectId) : canOffice(code);
  }

  // what the page shows: body classes the stylesheet hides buttons by
  function apply(){
    const l = level();
    document.body.classList.toggle('perm-view', enforced && l === 'viewer');
    document.body.classList.toggle('perm-noadmin', enforced && l !== 'admin');
  }

  return {
    load: load, apply: apply, level: level, isAdmin: isAdmin, canOffice: canOffice, canProject: canProject,
    canEdit: canEdit, enforced: () => enforced, me: () => me, problem: () => problem,
    LEVELS: LEVELS, LABELS: LABELS
  };
})();
