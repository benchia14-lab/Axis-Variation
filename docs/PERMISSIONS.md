# Permissions

Who can see and do what in Axis Variations.

## Profiles

Everyone who signs in with Microsoft gets a profile, keyed by their email
(Supabase table `av_users`). **Administrator settings → Profiles** lists them:
name, email, level, offices, first and last sign-in.

## Levels

| Level | Can |
|---|---|
| **Administrator** | Everything, in every office, including Settings and Administrator settings |
| **Editor** | Create, edit, save and issue variations; set up projects — in their offices and projects |
| **View only** | Open the offices, projects, dashboards and variations they are given; nothing is saved |
| **No access** | Nothing: the app says to ask the administrator |

Each person is also given **offices** (every office, or chosen ones) and, per
office, **projects** (every project, or chosen ones). Projects and variations
outside that are not shown, and a save to them is refused.

Settings (the office register) and Administrator settings are for
administrators only.

## Setting it up

1. Put your email in the Netlify environment variable `ADMIN_EMAILS`
   (comma-separated for more than one) and redeploy. Anyone listed there is
   always an administrator, so nobody can be locked out.
2. Sign in, open **Settings → Administrator settings → Permissions**.
3. Everyone else appears once they have signed in. Pick each one, give them a
   level, offices and projects, and save. They get it the next time they open
   or reload the app.
4. Under **Someone signing in for the first time**, choose what a new profile
   starts with (default: No access, until you set them up).

## How far it goes

The server enforces these permissions. Every request goes through a Netlify
function that checks the person's Microsoft token and their profile before it
reads or writes anything. The browser can't get around this, because the
database refuses everyone except that function. Hiding buttons in the app is
only for convenience. See [SECURITY.md](SECURITY.md).

Nobody becomes an administrator automatically. The setting for people signing
in for the first time can only be editor, view only or no access.
