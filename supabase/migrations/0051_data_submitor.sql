-- The web Data Submitter (/data_submitor), owner 29 Nov 2026.
--
-- A second way to file every bot report, from a shared device: each employee
-- logs in with their bot name and password, and is logged out after 2 minutes
-- without activity. New tables only; nothing existing is changed. Safe to re-run.

-- One row per login on the web app. The server refuses a session idle for more
-- than 2 minutes, ended, or whose user's session_epoch has moved on (an admin
-- revoking the user logs them out here too).
create table if not exists submitor_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references telegram_users(id) on delete cascade,
  session_epoch integer not null,
  ip            text,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  ended_at      timestamptz,
  ended_reason  text
);
create index if not exists submitor_sessions_user_idx on submitor_sessions (user_id, created_at desc);
alter table submitor_sessions enable row level security;

-- The report someone was filling in when they were logged out: one per person,
-- kept 24 hours, so they can pick it up again after the next login. Nothing is
-- kept on the shared device itself.
create table if not exists submitor_drafts (
  user_id    uuid primary key references telegram_users(id) on delete cascade,
  kind       text not null,
  state      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table submitor_drafts enable row level security;

-- Failed web logins per IP address: a second throttle on top of the per-account
-- lock the bot already has (5 wrong passwords, 15 minutes), so guessing many
-- different names from one device is stopped too.
create table if not exists submitor_login_attempts (
  id  bigserial primary key,
  ip  text not null,
  at  timestamptz not null default now()
);
create index if not exists submitor_login_attempts_ip_idx on submitor_login_attempts (ip, at desc);
alter table submitor_login_attempts enable row level security;

-- A finished report is saved once: a second tap of Submit with the same id is
-- answered with the first save instead of filing it twice.
create table if not exists submitor_saves (
  submission_id text primary key,
  user_id       uuid not null references telegram_users(id) on delete cascade,
  kind          text not null,
  saved_table   text,
  saved_id      text,
  created_at    timestamptz not null default now()
);
alter table submitor_saves enable row level security;
