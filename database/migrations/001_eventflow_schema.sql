# EventFlow Database Schema

-- All tables are prefixed with eventflow_ to keep them separate from the existing Jataka Matrimony tables.
-- UUID is used for primary keys.

create extension if not exists "uuid-ossp";

-- Profiles (linked to Supabase auth users)
create table if not exists eventflow_profiles (
  id uuid primary key default uuid_generate_v4(),
  auth_uid uuid not null unique,
  full_name text,
  role text check (role in ('participant','organizer','volunteer','admin')) default 'participant',
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Event categories (static lookup)
create table if not exists eventflow_event_categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null unique,
  created_at timestamp with time zone default now()
);

-- Events
create table if not exists eventflow_events (
  id uuid primary key default uuid_generate_v4(),
  organizer_id uuid references eventflow_profiles(id) on delete cascade,
  title text not null,
  short_description text,
  description text,
  category_id uuid references eventflow_event_categories(id),
  banner_url text,
  venue text,
  start_timestamp timestamp with time zone,
  end_timestamp timestamp with time zone,
  registration_deadline timestamp with time zone,
  capacity integer check (capacity > 0),
  fee numeric(10,2) default 0,
  eligibility text,
  status text check (status in ('draft','pending','published','completed','cancelled')) default 'draft',
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Event registrations
create table if not exists eventflow_event_registrations (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid references eventflow_events(id) on delete cascade,
  participant_id uuid references eventflow_profiles(id) on delete cascade,
  registration_token text not null unique,
  status text check (status in ('registered','cancelled')) default 'registered',
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Event schedules (sessions)
create table if not exists eventflow_event_schedules (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid references eventflow_events(id) on delete cascade,
  title text not null,
  description text,
  start_timestamp timestamp with time zone,
  end_timestamp timestamp with time zone,
  venue text,
  speaker text,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Volunteers (users with volunteer role)
create table if not exists eventflow_volunteers (
  id uuid primary key default uuid_generate_v4(),
  profile_id uuid references eventflow_profiles(id) on delete cascade,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Volunteer tasks
create table if not exists eventflow_volunteer_tasks (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid references eventflow_events(id) on delete cascade,
  volunteer_id uuid references eventflow_volunteers(id) on delete set null,
  title text not null,
  description text,
  status text check (status in ('pending','in_progress','completed')) default 'pending',
  deadline timestamp with time zone,
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Announcements
create table if not exists eventflow_announcements (
  id uuid primary key default uuid_generate_v4(),
  event_id uuid references eventflow_events(id) on delete cascade,
  author_id uuid references eventflow_profiles(id) on delete cascade,
  title text not null,
  body text,
  published_at timestamp with time zone default now(),
  created_at timestamp with time zone default now(),
  updated_at timestamp with time zone default now()
);

-- Attendance records
create table if not exists eventflow_attendance (
  id uuid primary key default uuid_generate_v4(),
  registration_id uuid references eventflow_event_registrations(id) on delete cascade,
  verified_by uuid references eventflow_profiles(id),
  timestamp timestamp with time zone default now(),
  created_at timestamp with time zone default now()
);

-- Certificates
create table if not exists eventflow_certificates (
  id uuid primary key default uuid_generate_v4(),
  registration_id uuid references eventflow_event_registrations(id) on delete cascade,
  certificate_url text,
  issued_at timestamp with time zone default now(),
  created_at timestamp with time zone default now()
);

-- Notifications
create table if not exists eventflow_notifications (
  id uuid primary key default uuid_generate_v4(),
  recipient_id uuid references eventflow_profiles(id) on delete cascade,
  title text not null,
  body text,
  is_read boolean default false,
  created_at timestamp with time zone default now()
);

-- Audit logs
create table if not exists eventflow_audit_logs (
  id uuid primary key default uuid_generate_v4(),
  actor_id uuid references eventflow_profiles(id) on delete set null,
  action text not null,
  details jsonb,
  performed_at timestamp with time zone default now()
);

-- Triggers to keep created_at / updated_at in sync
create or replace function set_timestamp()
returns trigger as $$
begin
  new.updated_at = now();
  if (tg_op = 'INSERT') then
    new.created_at = now();
  end if;
  return new;
end;
$$ language plpgsql;

-- Apply trigger to all tables (excluding audit_logs which already have timestamps)
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'eventflow_%' LOOP
    EXECUTE format('CREATE TRIGGER %I_before_update BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_timestamp();', r.tablename, r.tablename);
  END LOOP;
END $$;

-- Row Level Security policies (example for participants)

-- Enable RLS on all EventFlow tables
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'eventflow_%' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', r.tablename);
  END LOOP;
END $$;

-- Policies for profiles (users can see their own profile only)
create policy "profile_self_select" on eventflow_profiles for select using (auth.uid() = auth_uid);
create policy "profile_self_update" on eventflow_profiles for update using (auth.uid() = auth_uid);

-- Policies for events (public read, organizer write)
create policy "event_public_read" on eventflow_events for select using (status = 'published');
create policy "event_organizer_write" on eventflow_events for all using (auth.uid() = (select auth_uid from eventflow_profiles where id = organizer_id));

-- Policies for registrations (participant can insert/select their own, organizer can view for own events)
create policy "registration_participant_insert" on eventflow_event_registrations for insert with check (auth.uid() = (select auth_uid from eventflow_profiles where id = participant_id));
create policy "registration_participant_select" on eventflow_event_registrations for select using (auth.uid() = (select auth_uid from eventflow_profiles where id = participant_id));
create policy "registration_organizer_select" on eventflow_event_registrations for select using (
  exists (select 1 from eventflow_events e where e.id = event_id and e.organizer_id = (select id from eventflow_profiles where auth_uid = auth.uid()))
);

-- Additional policies for other tables would follow a similar pattern (omitted for brevity).

-- Seed some categories (static data)
insert into eventflow_event_categories (name) values
  ('Technical'),('Cultural'),('Sports'),('Workshops'),('Hackathons'),('Conferences'),('Seminars'),('Other')
  on conflict do nothing;
