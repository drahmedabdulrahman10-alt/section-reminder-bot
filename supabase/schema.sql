-- ============================================================================
-- Medical section reminder bot — full database schema
--
-- How to use: open the Supabase dashboard -> SQL Editor -> New query, paste
-- this whole file, and run it once on a fresh project. It is safe to re-run.
--
-- Tables:  admins, members, rotations, rotation_members, tasks, task_assignees,
--          day_overrides, rotation_assignments, exams, settings, send_log, wa_auth
-- Views:   public_week_schedule, public_upcoming_exams (anon-safe, no phones)
-- RPC:     commit_rotation_assignments (service role only, atomic)
-- ============================================================================

create extension if not exists pgcrypto;

-- ── enums ───────────────────────────────────────────────────────────────────
do $$
begin
  create type public.task_category as enum (
    'clinical_round', 'lecture', 'practical', 'assignment', 'exam', 'bring_item', 'other'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.rotation_assignment_status as enum (
    'scheduled', 'overridden', 'committed', 'skipped'
  );
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.send_run_type as enum ('evening', 'morning', 'manual');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.send_status as enum ('sent', 'skipped', 'failed');
exception when duplicate_object then null;
end $$;

-- ── updated_at helper ───────────────────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ── admins ──────────────────────────────────────────────────────────────────
create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

-- ── members ─────────────────────────────────────────────────────────────────
create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  -- International format, digits only (201012345678). Nullable on purpose:
  -- a student without a saved number still appears in the rotation by name.
  phone text check (phone is null or phone ~ '^[0-9]{8,15}$'),
  nickname text,
  list_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists members_list_order_idx on public.members (list_order);

-- ── rotations ───────────────────────────────────────────────────────────────
create table if not exists public.rotations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- null = the shared/default queue for the whole section
  subject_key text unique,
  students_per_slot smallint not null default 2 check (students_per_slot between 1 and 20),
  next_index integer not null default 0 check (next_index >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rotation_members (
  id uuid primary key default gen_random_uuid(),
  rotation_id uuid not null references public.rotations (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  position integer not null,
  active boolean not null default true,
  unique (rotation_id, member_id)
);
create index if not exists rotation_members_order_idx
  on public.rotation_members (rotation_id, position);

-- ── tasks ───────────────────────────────────────────────────────────────────
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  task_date date not null,
  title text not null check (length(btrim(title)) > 0),
  subject_key text,
  category public.task_category not null default 'other',
  start_time time,
  end_time time,
  location text,
  details text,
  needs_case_prep boolean not null default false,
  -- explicit rotation override; when null the bot matches subject_key, then
  -- falls back to the default queue (subject_key is null)
  rotation_id uuid references public.rotations (id) on delete set null,
  recurring_weekday smallint check (recurring_weekday between 0 and 6),
  recurring_until date,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_date_idx on public.tasks (task_date);
create index if not exists tasks_recurring_idx on public.tasks (recurring_weekday)
  where recurring_weekday is not null;

create table if not exists public.task_assignees (
  task_id uuid not null references public.tasks (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  primary key (task_id, member_id)
);

-- ── day overrides (holidays / cancelled days) ───────────────────────────────
create table if not exists public.day_overrides (
  override_date date primary key,
  is_cancelled boolean not null default true,
  reason text,
  send_cancellation_notice boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ── rotation assignments ────────────────────────────────────────────────────
create table if not exists public.rotation_assignments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  rotation_id uuid not null references public.rotations (id) on delete cascade,
  target_date date not null,
  member_ids uuid[] not null,
  status public.rotation_assignment_status not null default 'scheduled',
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- one row per task per day: this is what makes retries idempotent and stops
  -- the pointer from advancing twice
  unique (task_id, target_date)
);
create index if not exists rotation_assignments_date_idx
  on public.rotation_assignments (target_date);

-- ── exams ───────────────────────────────────────────────────────────────────
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  exam_date date not null,
  show_in_reminder boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- ── settings (single row) ───────────────────────────────────────────────────
create table if not exists public.settings (
  id smallint primary key default 1 check (id = 1),
  group_jid text,
  group_name text,
  section_label text,
  evening_enabled boolean not null default true,
  morning_enabled boolean not null default false,
  -- Cairo wall-clock hours. The workflow fires every hour and the bot exits
  -- unless the current Cairo hour matches one of these, so DST needs no edit.
  evening_send_hour smallint not null default 21 check (evening_send_hour between 0 and 23),
  morning_send_hour smallint not null default 6 check (morning_send_hour between 0 and 23),
  -- The daily hour the scheduled run composes the draft at, Cairo wall clock.
  -- Configurable from the dashboard; the workflow fires hourly at :07 and
  -- exits unless the current Cairo hour is inside this hour + the catch-up.
  send_hour_cairo smallint not null default 14 check (send_hour_cairo between 0 and 23),
  send_catchup_hours smallint not null default 2 check (send_catchup_hours between 0 and 12),
  header_text text not null default 'السلام عليكم ورحمة الله وبركاته 👋',
  footer_text text not null default 'اللي عليه تحضير حالة يرد بـ 👍',
  send_empty_day boolean not null default false,
  show_exam_countdowns boolean not null default true,
  public_view_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.settings (id) values (1) on conflict (id) do nothing;

-- Existing databases: the daily hour is now editable from the dashboard, so add
-- the column to a table that is already there without touching its row.
alter table public.settings add column if not exists send_hour_cairo smallint not null default 14;
do $$
begin
  alter table public.settings add constraint settings_send_hour_cairo_check
    check (send_hour_cairo between 0 and 23);
exception when duplicate_object then null;
end $$;

-- ── send log ────────────────────────────────────────────────────────────────
create table if not exists public.send_log (
  id uuid primary key default gen_random_uuid(),
  run_type public.send_run_type not null,
  target_date date not null,
  status public.send_status not null,
  message_text text,
  error text,
  created_at timestamptz not null default now()
);
-- the duplicate-send guard: a second cron fire cannot send twice
create unique index if not exists send_log_sent_once_idx
  on public.send_log (run_type, target_date)
  where status = 'sent';

-- ── WhatsApp session storage (service role only) ────────────────────────────
create table if not exists public.wa_auth (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- ── triggers ────────────────────────────────────────────────────────────────
drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at before update on public.tasks
  for each row execute function public.set_updated_at();

drop trigger if exists rotations_set_updated_at on public.rotations;
create trigger rotations_set_updated_at before update on public.rotations
  for each row execute function public.set_updated_at();

drop trigger if exists rotation_assignments_set_updated_at on public.rotation_assignments;
create trigger rotation_assignments_set_updated_at before update on public.rotation_assignments
  for each row execute function public.set_updated_at();

drop trigger if exists day_overrides_set_updated_at on public.day_overrides;
create trigger day_overrides_set_updated_at before update on public.day_overrides
  for each row execute function public.set_updated_at();

drop trigger if exists settings_set_updated_at on public.settings;
create trigger settings_set_updated_at before update on public.settings
  for each row execute function public.set_updated_at();

-- ============================================================================
-- Admin check
-- SECURITY DEFINER so reading `admins` inside a policy on `admins` does not
-- recurse, and so anon can never satisfy it.
-- ============================================================================
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- ============================================================================
-- Row level security
-- ============================================================================
alter table public.admins enable row level security;
alter table public.members enable row level security;
alter table public.rotations enable row level security;
alter table public.rotation_members enable row level security;
alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.day_overrides enable row level security;
alter table public.rotation_assignments enable row level security;
alter table public.exams enable row level security;
alter table public.settings enable row level security;
alter table public.send_log enable row level security;
alter table public.wa_auth enable row level security;

-- admins: can see the admin list
drop policy if exists admins_select on public.admins;
create policy admins_select on public.admins
  for select to authenticated using (public.is_admin());

-- full CRUD for admins on the working tables
drop policy if exists members_admin_all on public.members;
create policy members_admin_all on public.members
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists rotations_admin_all on public.rotations;
create policy rotations_admin_all on public.rotations
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists rotation_members_admin_all on public.rotation_members;
create policy rotation_members_admin_all on public.rotation_members
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists tasks_admin_all on public.tasks;
create policy tasks_admin_all on public.tasks
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists task_assignees_admin_all on public.task_assignees;
create policy task_assignees_admin_all on public.task_assignees
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists day_overrides_admin_all on public.day_overrides;
create policy day_overrides_admin_all on public.day_overrides
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists rotation_assignments_admin_all on public.rotation_assignments;
create policy rotation_assignments_admin_all on public.rotation_assignments
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists exams_admin_all on public.exams;
create policy exams_admin_all on public.exams
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists settings_admin_all on public.settings;
create policy settings_admin_all on public.settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- send_log: admins read it (the bot writes with the service role)
drop policy if exists send_log_admin_read on public.send_log;
create policy send_log_admin_read on public.send_log
  for select to authenticated using (public.is_admin());

-- wa_auth: no policy at all -> nobody but the service role can touch it
revoke all on table public.wa_auth from anon, authenticated;

-- Explicit table grants (Supabase's defaults already do most of this; being
-- explicit means the schema behaves the same on a plain Postgres project).
grant select, insert, update, delete on
  public.members, public.rotations, public.rotation_members, public.tasks,
  public.task_assignees, public.day_overrides, public.rotation_assignments,
  public.exams, public.settings
  to authenticated;

grant select on public.send_log, public.admins to authenticated;

-- The bot connects as the service role. It bypasses RLS, but it still needs
-- table privileges, and a project whose tables were created through the
-- Management API does not always inherit Supabase's default grants.
grant select, insert, update, delete on
  public.admins, public.members, public.rotations, public.rotation_members,
  public.tasks, public.task_assignees, public.day_overrides,
  public.rotation_assignments, public.exams, public.settings, public.send_log,
  public.wa_auth
  to service_role;

grant usage, select on all sequences in schema public to service_role;
grant select on public.public_week_schedule, public.public_upcoming_exams to service_role;

-- ============================================================================
-- Public views (anon-safe: names only, never phones)
-- ============================================================================
create or replace view public.public_week_schedule as
select
  t.id,
  t.task_date,
  t.title,
  t.category,
  t.subject_key,
  t.start_time,
  t.end_time,
  t.location,
  t.details,
  t.needs_case_prep,
  coalesce(students.names, '[]'::jsonb) as case_prep_students,
  coalesce(o.is_cancelled, false) as is_cancelled,
  o.reason as cancel_reason
from public.tasks t
left join lateral (
  select jsonb_agg(jsonb_build_object('name', m.name) order by ord.ord) as names
  from public.rotation_assignments ra
  cross join lateral unnest(ra.member_ids) with ordinality as ord (member_id, ord)
  join public.members m on m.id = ord.member_id
  where ra.task_id = t.id
    and ra.target_date = t.task_date
) students on true
left join public.day_overrides o on o.override_date = t.task_date
where exists (select 1 from public.settings s where s.id = 1 and s.public_view_enabled)
  and t.task_date >= (now() at time zone 'Africa/Cairo')::date
  and t.task_date < (now() at time zone 'Africa/Cairo')::date + 14;

create or replace view public.public_upcoming_exams as
select
  e.id,
  e.title,
  e.exam_date,
  (e.exam_date - (now() at time zone 'Africa/Cairo')::date) as days_left,
  e.sort_order
from public.exams e
where exists (select 1 from public.settings s where s.id = 1 and s.public_view_enabled)
  and e.show_in_reminder
  and e.exam_date >= (now() at time zone 'Africa/Cairo')::date
order by e.sort_order, e.exam_date;

grant select on public.public_week_schedule to anon, authenticated;
grant select on public.public_upcoming_exams to anon, authenticated;

-- ============================================================================
-- Atomic rotation commit
--
-- The bot calls this once, right after WhatsApp accepted the message. Each item
-- inserts a `committed` assignment (or does nothing when the row already
-- exists) and advances the pointer only for rows it actually inserted, so a
-- retry can never skip a student.
-- ============================================================================
create or replace function public.commit_rotation_assignments(
  p_target_date date,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  v_member_ids uuid[];
  v_rotation_id uuid;
  v_inserted boolean;
  v_total integer;
  v_committed integer := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'p_items must be a JSON array';
  end if;

  for item in select * from jsonb_array_elements(p_items)
  loop
    v_rotation_id := (item ->> 'rotation_id')::uuid;

    select array_agg(value::uuid order by ordinality)
      into v_member_ids
      from jsonb_array_elements_text(item -> 'member_ids') with ordinality as t (value, ordinality);

    if v_member_ids is null or array_length(v_member_ids, 1) = 0 then
      continue;
    end if;

    insert into public.rotation_assignments as ra
      (task_id, rotation_id, target_date, member_ids, status)
    values
      ((item ->> 'task_id')::uuid, v_rotation_id, p_target_date, v_member_ids, 'committed')
    on conflict (task_id, target_date) do nothing
    returning true into v_inserted;

    if coalesce(v_inserted, false) then
      v_committed := v_committed + 1;

      select count(*)
        into v_total
        from public.rotation_members rm
        join public.members m on m.id = rm.member_id
        where rm.rotation_id = v_rotation_id
          and rm.active
          and m.active;

      update public.rotations
        set next_index = (next_index + array_length(v_member_ids, 1)) % greatest(v_total, 1),
            updated_at = now()
        where id = v_rotation_id;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'committed', v_committed);
end;
$$;

revoke all on function public.commit_rotation_assignments(date, jsonb) from public;
revoke all on function public.commit_rotation_assignments(date, jsonb) from anon, authenticated;
grant execute on function public.commit_rotation_assignments(date, jsonb) to service_role;

-- ============================================================================
-- Bootstrap: after creating your admin user (Authentication -> Users -> Add
-- user), run this with the user's UUID:
--
--   insert into public.admins (user_id, display_name)
--   values ('00000000-0000-0000-0000-000000000000', 'أحمد')
--   on conflict (user_id) do nothing;
-- ============================================================================

-- ============================================================================
-- Approval gate
--
-- The scheduled job never sends on its own. It composes the message and stores
-- it here as 'pending'. A human approves that exact row in the dashboard (or
-- with `npm run send -- --approve=<id>`), and only an 'approved' row is ever
-- delivered to the group.
-- ============================================================================
create table if not exists public.pending_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  target_date date not null,
  run_type text not null check (run_type in ('evening', 'morning', 'manual')),
  message_text text not null,
  parts jsonb not null default '[]'::jsonb,
  mentions jsonb not null default '[]'::jsonb,
  commit_payload jsonb not null default '[]'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'sent', 'failed')),
  decided_at timestamptz,
  decided_by uuid,
  sent_at timestamptz,
  send_error text
);

-- One open message per run and date: two hourly fires cannot queue the same one twice.
create unique index if not exists pending_one_open_per_day
  on public.pending_messages (run_type, target_date)
  where status in ('pending', 'approved');

create index if not exists pending_status_created_idx
  on public.pending_messages (status, created_at desc);

alter table public.pending_messages enable row level security;

drop policy if exists pending_messages_admin_all on public.pending_messages;
create policy pending_messages_admin_all on public.pending_messages
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.pending_messages to authenticated;
grant select, insert, update, delete on public.pending_messages to service_role;

drop trigger if exists pending_messages_set_updated_at on public.pending_messages;
create trigger pending_messages_set_updated_at
  before update on public.pending_messages
  for each row execute function public.set_updated_at();

-- ============================================================================
-- group_participants: read-only snapshot of the WhatsApp group members,
-- used by the dashboard's phone-mapping page. Holds no credentials and is
-- never written by the bot's send path; the page only reads it.
-- ============================================================================
create table if not exists public.group_participants (
  jid text primary key,
  lid text,
  phone text,
  wa_name text,
  is_admin boolean not null default false,
  is_super_admin boolean not null default false,
  group_jid text not null default '120363405508356114@g.us',
  fetched_at timestamptz not null default now()
);

alter table public.group_participants enable row level security;

drop policy if exists group_participants_admin_all on public.group_participants;
create policy group_participants_admin_all on public.group_participants
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

grant select, insert, update, delete on public.group_participants to authenticated;
grant select, insert, update, delete on public.group_participants to service_role;
