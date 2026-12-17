-- Axis Variations: the schema applied to Supabase project jpodxbzhzgndujdaqldl
-- (migration "axis_variations"). The tables, their rows and the av-files bucket
-- were later copied to project Axis Construction (oqpuorflozfssaiyvstm), where
-- the app now keeps its data; there they were created in their final form (all
-- the migrations below, with security_lockdown.sql applied). Kept here as the record of it; it is not run
-- by any build. See docs/SUPABASE.md.
--
-- SECURITY: the "using (true)" policies for anon below are HISTORY. They left
-- the whole database open to anyone holding the publishable key, and
-- supabase/security_lockdown.sql removes them (see the end of this file). Do
-- not re-create them: the browser no longer talks to Supabase; only the
-- Netlify functions do, with the secret key.

create table public.av_projects (
  id bigint generated always as identity primary key,
  state text not null,
  title text not null,
  project_number text not null default '',
  head_contractor text not null default '',
  recipient_address text not null default '',
  attention text not null default '',
  issued_by text not null default '',
  position text not null default '',
  pm_email text not null default '',
  folder_path text not null default '',
  site_url text not null default '',
  clause_ref text not null default '',
  active boolean not null default true,
  rates_path text not null default '',
  rates_name text not null default '',
  rates_uploaded_at timestamptz,
  legacy_id text,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index av_projects_state on public.av_projects (state);

create table public.av_variations (
  id bigint generated always as identity primary key,
  state text not null,
  project_id bigint not null references public.av_projects(id),
  variation_ref text not null,
  base_ref text not null default '',
  revision text not null default '',
  project text not null default '',
  project_number text not null default '',
  variation_description text not null default '',
  head_contractor text not null default '',
  recipient_address text not null default '',
  attention text not null default '',
  issued_by text not null default '',
  position text not null default '',
  pm_email text not null default '',
  site_instruction_ref text not null default '',
  clause_ref text not null default '',
  aconex_ref text not null default '',
  contractor_direction text not null default '',
  email_ref text not null default '',
  description_of_works text not null default '',
  notes text not null default '',
  drawings_text text not null default '',
  day_sheets_text text not null default '',
  folder_path text not null default '',
  status text not null default 'Draft',
  value_ex_gst numeric,
  approved_value numeric,
  approved_date date,
  builder_commentary text not null default '',
  deleted boolean not null default false,
  deleted_at timestamptz,
  deleted_by text not null default '',
  payload jsonb,
  variation_file_path text not null default '',
  downloaded_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (state, project_id, variation_ref)
);
create index av_variations_state_project on public.av_variations (state, project_id);

alter table public.av_projects enable row level security;
alter table public.av_variations enable row level security;
create policy "av read projects" on public.av_projects for select to anon, authenticated using (true);
create policy "av add projects" on public.av_projects for insert to anon, authenticated with check (true);
create policy "av update projects" on public.av_projects for update to anon, authenticated using (true) with check (true);
create policy "av read variations" on public.av_variations for select to anon, authenticated using (true);
create policy "av add variations" on public.av_variations for insert to anon, authenticated with check (true);
create policy "av update variations" on public.av_variations for update to anon, authenticated using (true) with check (true);

insert into storage.buckets (id, name, public, file_size_limit)
values ('av-files', 'av-files', false, 52428800)
on conflict (id) do nothing;
create policy "av read files" on storage.objects for select to anon, authenticated using (bucket_id = 'av-files');
create policy "av write files" on storage.objects for insert to anon, authenticated with check (bucket_id = 'av-files');
create policy "av update files" on storage.objects for update to anon, authenticated using (bucket_id = 'av-files') with check (bucket_id = 'av-files');

-- migration "av_offices": the office register (letterhead details) edited in
-- Settings, shared by everyone. A row holds only what was changed from
-- assets/state-register.js, keyed by the office code.
create table public.av_offices (
  code text primary key,
  details jsonb not null default '{}'::jsonb,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.av_offices enable row level security;
create policy "av read offices" on public.av_offices for select to anon, authenticated using (true);
create policy "av add offices" on public.av_offices for insert to anon, authenticated with check (true);
create policy "av update offices" on public.av_offices for update to anon, authenticated using (true) with check (true);

-- migration "av_users_permissions": a profile for everyone who signs in, and
-- what they may see and do (Administrator settings → Permissions).
--   level     admin | editor | viewer | none
--   offices   ["*"] for every office, or a list of office codes
--   projects  { "VIC": "*" | ["12", "15"], ... } per office; an office missing
--             from it means every project in that office
-- Nothing is restricted until at least one profile is an admin.
create table public.av_users (
  email text primary key,
  name text not null default '',
  level text not null default 'none' check (level in ('admin','editor','viewer','none')),
  offices jsonb not null default '[]'::jsonb,
  projects jsonb not null default '{}'::jsonb,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.av_users enable row level security;
create policy "av read users" on public.av_users for select to anon, authenticated using (true);
create policy "av add users" on public.av_users for insert to anon, authenticated with check (true);
create policy "av update users" on public.av_users for update to anon, authenticated using (true) with check (true);

-- app-wide settings; "new_user" holds what a first sign-in is given
create table public.av_settings (
  key text primary key,
  value jsonb not null default 'null'::jsonb,
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.av_settings enable row level security;
create policy "av read settings" on public.av_settings for select to anon, authenticated using (true);
create policy "av add settings" on public.av_settings for insert to anon, authenticated with check (true);
create policy "av update settings" on public.av_settings for update to anon, authenticated using (true) with check (true);

-- migration "av_projects_deleted": Administrator settings → Projects deletes a
-- project by marking it, so it and its variations can be restored.
alter table public.av_projects add column deleted boolean not null default false;
alter table public.av_projects add column deleted_at timestamptz;
alter table public.av_projects add column deleted_by text not null default '';

-- migration "security_lockdown" (supabase/security_lockdown.sql): every
-- policy above for anon/authenticated is dropped, their privileges revoked and
-- the av-files bucket made private, so only the secret key used by the Netlify
-- functions can read or write. av_variations gains updated_by, the email of
-- whoever saved it, set by the server from their sign-in.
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
revoke all on public.av_projects, public.av_variations, public.av_offices,
              public.av_users, public.av_settings from anon, authenticated;
drop policy if exists "av read files"   on storage.objects;
drop policy if exists "av write files"  on storage.objects;
drop policy if exists "av update files" on storage.objects;
update storage.buckets set public = false where id = 'av-files';
