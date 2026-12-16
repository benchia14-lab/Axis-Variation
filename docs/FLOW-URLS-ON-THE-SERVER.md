# Keeping the flow URLs on the server

A Power Automate trigger URL contains a `sig=` value, and that value **is** the
authentication: anyone with the whole URL can run the flow. That's why the URLs
live only in Netlify's environment variables. A function on the site calls the
flows, and the browser only says which flow it wants.

There is no other route. The app no longer has a "paste the URL in Settings"
option, and no URL is built into the page.

See [SECURITY.md](SECURITY.md) for the full picture and the setup order.

---

## What protects the flows

- **Sign-in is required.** Every call to `/.netlify/functions/flow` must carry
  a Microsoft access token for this app. Without one, the function returns
  **401** and the flow never runs.
- **Permission is checked.** Reading flows (projects, the log, opening a file,
  agreed rates) need access to that office or project. Writing flows (filing a
  PDF, writing the log) need editor rights on the project.
- **The filing folder comes from the database.** The function files into the
  SharePoint folder stored for the project. A folder sent by the browser is
  ignored.
- **The caller is recorded.** Every request body gets `_caller`, the signed-in
  person's email, so a flow's run history shows who triggered it. Flows that
  use **Parse JSON** ignore the extra key.
- **A flow is named, never passed.** The browser asks for `?target=projects`,
  never for a URL. A proxy that forwards to any address the caller gives is an
  open relay.
- **URLs never come back.** If a flow's reply happens to contain a trigger
  URL, the `sig=` part is removed before the reply goes back to the browser.

---

## The variables

Netlify → your site → **Site configuration → Environment variables**. Use the
Functions scope and tick **Contains secret values** on each one.

| Variable | Flow | What it does |
|---|---|---|
| `GET_PROJECT_URL` | Get projects | The project register for a state |
| `FILE_PDF_URL` | File the PDF | Files the finished PDF into SharePoint |
| `VARIATION_LOG_READ_URL` | Variation log — read | Reads the log |
| `VARIATION_LOG_WRITE_URL` | Variation log — write | Creates or updates a log row |
| `WRITE_PROFESSIONALLY_URL` | Write professionally | Optional; tidies the description |
| `OPEN_VARIATION_FILE_URL` | Open a variation file | Optional; reads a variation file back off its log row |
| `GET_AGREED_RATES_URL` | Get agreed rates | Optional; reads a project's agreed schedule of rates |

The function also needs the sign-in and database variables listed in
[SECURITY.md](SECURITY.md).

To change a URL, update the variable and redeploy. Every browser picks up the
change on its next load. Never paste a trigger URL into the repository, a
document, chat or email.

---

## Deploying it

The functions have to go up with the site:

```
python3 tools/make-deploy-folder.py
```

That builds `build/variation-coversheet/`, which holds the app plus
`netlify/functions/` and `netlify/lib/`. Drag that folder onto Netlify, or let
Netlify build from the repository. If anything that looks like a trigger URL or
a Supabase key has crept into the files, the script refuses to build.

### Checking it took

Go to **Settings → Administrator settings → Power Automate flows**. It lists
each flow as **Set up**, **Not set up**, or **Not needed — kept in the
database** (the projects, log and file flows the database has replaced).
**Check again** asks the site afresh.

---

## Limits to know about

- **Payload.** The function refuses request bodies over 6 MB. A filed PDF goes
  through as base64, and a cover sheet is well under that.
- **Time.** By default a function is cut off after about 10 seconds. If a flow
  is slow, the app reports a timeout even though the flow may still finish.
