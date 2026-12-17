# Security: how the app protects its data and flows

Signing in with Microsoft used to happen only in the browser. The Power Automate
trigger URLs and the Supabase key were in the page, so anyone who had them
could skip the sign-in and use the flows and the database directly. That is
fixed. The browser now holds no credential of its own.

## How it works now

```
browser --(Microsoft access token)--> /.netlify/functions/data --(secret key)--> Supabase
browser --(Microsoft access token)--> /.netlify/functions/flow --(trigger URL)--> Power Automate
```

- **The token.** After sign-in the browser asks Microsoft for an access token
  for this app's own API (`api://<client id>/access_as_user`) and sends it with
  every request.
- **The checks.** Both functions check the token's signature against
  Microsoft's published keys. They also check that it was issued by the Axis
  tenant, for this app, and has not expired. A missing or bad token gets
  **401** and nothing else happens.
- **Who you are.** Your identity is the email on the token, never something
  the browser says.
- **What you may do.** The function decides this from your row in `av_users`.
  The rules are the same as before (administrator, office, projects, editor or
  viewer), but now the server enforces them. The browser only hides buttons.
- **Administrators.** The `ADMIN_EMAILS` environment variable lists people who
  are always administrators. That way the first administrator can be set up,
  and nobody can lock everyone out. Nobody becomes an administrator
  automatically: the default for new people can only be editor, viewer or no
  access.
- **The data function.** It offers a fixed list of named actions (list
  projects, save a variation, and so on). There is no "run any query" action.
- **Files.** Files in Supabase storage are private. The server hands out
  short-lived links (5 minutes) and decides where each file is stored, so a
  file can't be written into another project's folder.
- **Filing.** The filing flow always uses the SharePoint folder stored for the
  project. A folder typed into the request is ignored. Every flow request also
  carries `_caller`, the signed-in person's email, so the flow's run history
  shows who triggered it.
- **Secrets.** The trigger URLs and the Supabase secret key exist only in
  Netlify's environment variables. They are not in the repository, the page,
  the Settings screen or this guide.

The old Settings password is gone. It was a check in the browser and protected
nothing; the Administrator screen is now protected by the server.

## Setting it up

Do these in order. **Don't deploy the new code before steps 1 and 2 are done.**
Without them nobody can sign in or load data.

### 0. Make the GitHub repository private

GitHub → the repository → Settings → General → Danger zone → Change visibility.
The old URLs and keys are still in its history, which is why step 5 replaces
them.

### 1. Microsoft Entra (an Entra administrator does this)

In the Entra admin centre, open App registrations → the Axis Variations app
(client id `7485bf02-3fbf-478b-a4d0-05ddcc3b1c1e`):

1. **Expose an API** → Application ID URI → **Add** → accept
   `api://7485bf02-3fbf-478b-a4d0-05ddcc3b1c1e` → Save.
2. **Add a scope**:
   - Name: `access_as_user`
   - Who can consent: Admins and users
   - Display name: "Use Axis Variations"
   - Enabled.
3. **Manifest** → set `"accessTokenAcceptedVersion": 2` (in the newer manifest
   editor it's `"requestedAccessTokenVersion": 2` under `api`) → Save.
4. **API permissions** → Add a permission → My APIs → Axis Variations → tick
   `access_as_user` → Add. Then **Grant admin consent for Axis**.

### 2. Netlify environment variables

Netlify → the site → Site configuration → Environment variables. Set the scope
to **Functions** and tick **Contains secret values** for the last three.

| Variable | Value |
|---|---|
| `ENTRA_TENANT_ID` | `e52a9a87-78f1-4048-b915-d974ad3d98ac` (the `tenantId` in `app-config.js`) |
| `ENTRA_API_CLIENT_ID` | `7485bf02-3fbf-478b-a4d0-05ddcc3b1c1e` |
| `ADMIN_EMAILS` | comma-separated emails that are always administrators |
| `SUPABASE_URL` | `https://oqpuorflozfssaiyvstm.supabase.co` (Axis Construction) |
| `SUPABASE_SECRET_KEY` | a **new** secret key from that same project (Supabase → Axis Construction → Project settings → API keys → Secret keys → New) |

### 3. Deploy

Use the deploy folder (`python3 tools/make-deploy-folder.py`), or let Netlify
build from the repository. Either way the `netlify/` folder must go with it,
because it contains the functions. Then sign in and check that projects load.

### 4. Lock the database

Run `supabase/security_lockdown.sql` in Supabase → SQL editor. It removes
every open policy on the `av_` tables, takes away the browser roles' access to
them, and makes the `av-files` bucket private. After this, only the Netlify
function can read or write. If you run it before step 3, the live site stops
working until the deploy.

### 5. Replace the flow trigger URLs (the flow owner does this)

The old URLs were public, so they must stop working. In each of the seven
flows:

1. Open the flow.
2. Delete the **When an HTTP request is received** trigger and add it again
   with the same settings. Saving the flow gives it a new URL.
3. Put the new URL **straight into Netlify's environment variable**. Don't
   paste it in chat, email, a document or the repository.

| Flow | Environment variable |
|---|---|
| Get projects | `GET_PROJECT_URL` |
| File the PDF | `FILE_PDF_URL` |
| Variation log, read | `VARIATION_LOG_READ_URL` |
| Variation log, write | `VARIATION_LOG_WRITE_URL` |
| Write professionally | `WRITE_PROFESSIONALLY_URL` |
| Open a variation file | `OPEN_VARIATION_FILE_URL` |
| Agreed rates | `GET_AGREED_RATES_URL` |

Then redeploy so the functions pick up the new values. Check the result in
Settings → Administrator settings → Power Automate flows.

### 6. Clean up

- **Supabase keys.** In Supabase → API keys, delete the old secret key if one
  existed. Then roll or disable the old publishable and anon keys, which were
  in the page.
- **Check for tampering.** Look through each flow's run history for runs you
  don't recognise. In the database, look for unexpected rows in `av_users`
  (especially administrators), `av_projects` and `av_settings`.

### 7. Check it

Run these from any computer. Each one should be refused.

```
curl -i -X POST https://axis-variation.netlify.app/.netlify/functions/data -d '{"action":"listProjects"}'
# expect 401

curl -i "https://axis-variation.netlify.app/.netlify/functions/flow?target=projects" -X POST -d '{}'
# expect 401

curl -i "https://oqpuorflozfssaiyvstm.supabase.co/rest/v1/av_projects?select=*" -H "apikey: <the project's publishable key>"
# expect 401, or an empty list / permission denied
```

Also check:

- View the site's source and `assets/` and search for `sig=` and `sb_`. Neither
  should appear.
- `git grep -nE "sig=|sb_secret|service_role"` should only find guides, the
  build scripts' checks, and comments.
- The build scripts refuse to produce a deploy folder if a trigger URL or
  Supabase key has crept back in.

## Running the tests

```
npm install
npm test
```

The tests use locally signed tokens and an in-memory stand-in for Supabase.
They cover:

- token checks: wrong tenant, wrong app, wrong scope, expired, forged
- every permission rule
- file paths
- the filing folder override
- the 6 MB limit
