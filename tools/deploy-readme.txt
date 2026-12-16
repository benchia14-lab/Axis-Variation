VARIATION COVER SHEET — THE FOLDER YOU DEPLOY
=============================================

This folder is the website, in its multi-file shape. (The site can also be
deployed as a single index.html, which is how it is published today. Either
works — see docs/DEPLOY-NETLIFY.md.)

Drag this whole folder onto Netlify:

    Netlify -> your site -> Deploys -> drag the folder onto the drop zone

New site instead: Sites -> Add new site -> Deploy manually, then drag it.

Drag the FOLDER, not the files inside it.


KEEP THIS FOLDER
----------------
There is no connection between Netlify and the repository, so the site only
ever changes when you drag this folder again. Keep this one folder as the real
one, make changes in it, and drag it after each change. Two half-updated
copies is the way this goes wrong.


WHAT CHANGES, AND WHEN YOU NEED TO RE-DRAG
------------------------------------------
assets/state-register.js      the per-office letterhead (section 1).
                              Settings -> B -> Export as file, paste the block
                              in. Re-drag.

Everything else in here is the app itself. Re-drag after any change to it.
Keep the netlify/ folder: it holds the functions every request goes through.


SECRETS ARE NOT IN THIS FOLDER, AND NEVER SHOULD BE
---------------------------------------------------
The Power Automate trigger URLs, the Supabase secret key and the sign-in
settings live only in this site's environment variables in Netlify (Site
configuration -> Environment variables, Functions scope, secret):

    ENTRA_TENANT_ID           ENTRA_API_CLIENT_ID       ADMIN_EMAILS
    SUPABASE_URL              SUPABASE_SECRET_KEY
    GET_PROJECT_URL           FILE_PDF_URL              WRITE_PROFESSIONALLY_URL
    VARIATION_LOG_READ_URL    VARIATION_LOG_WRITE_URL
    OPEN_VARIATION_FILE_URL   GET_AGREED_RATES_URL

See docs/SECURITY.md in the repository for the setup, in order.


The full guides are in the repository under docs/, and as Word documents in
docs/word/. They are deliberately not in this folder, because everything in
here is published on the public web address.
