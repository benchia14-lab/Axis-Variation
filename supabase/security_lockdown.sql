-- Axis Variations: close the database to everyone but the server.
--
-- RUN THIS ONLY AFTER the new functions are deployed and the app works signed in
-- (netlify/functions/data.js reaching Supabase with SUPABASE_SECRET_KEY). Run it
-- before that and the live app loses its data until the deploy.
--
-- Until now every av_ table and the av-files bucket had policies of
-- "using (true)" for the anon role, so anyone holding the publishable key (it
-- was in the page source and the public repository) could read and change
-- everything. After this, row-level security is on with NO policies and the
-- public roles have no privileges, so only the secret key -- held by the
-- Netlify functions and nowhere else -- can read or write.
--
-- Safe to run more than once.

-- who saved a variation, set by the server from the sign-in token
alter table public.av_variations add column if not exists updated_by text not null default '';

drop policy if exists "av read projects"     on public.av_projects;
drop policy if exists "av add projects"      on public.av_projects;
drop policy if exists "av update projects"   on public.av_projects;
drop policy if exists "av read variations"   on public.av_variations;
drop policy if exists "av add variations"    on public.av_variations;
drop policy if exists "av update variations" on public.av_variations;
drop policy if exists "av read offices"      on public.av_offices;
drop policy if exists "av add offices"       on public.av_offices;
drop policy if exists "av update offices"    on public.av_offices;
drop policy if exists "av read users"        on public.av_users;
drop policy if exists "av add users"         on public.av_users;
drop policy if exists "av update users"      on public.av_users;
drop policy if exists "av read settings"     on public.av_settings;
drop policy if exists "av add settings"      on public.av_settings;
drop policy if exists "av update settings"   on public.av_settings;

alter table public.av_projects   enable row level security;
alter table public.av_variations enable row level security;
alter table public.av_offices    enable row level security;
alter table public.av_users      enable row level security;
alter table public.av_settings   enable row level security;

revoke all on public.av_projects, public.av_variations, public.av_offices,
              public.av_users, public.av_settings from anon, authenticated;

-- Storage: no access to the bucket for the public roles, and the bucket private.
-- The server hands out short-lived signed links for single files instead.
drop policy if exists "av read files"   on storage.objects;
drop policy if exists "av write files"  on storage.objects;
drop policy if exists "av update files" on storage.objects;
update storage.buckets set public = false where id = 'av-files';
