-- Corrected EventFlow Database Schema (idempotent)
-- All database objects are prefixed with eventflow_ to stay isolated from other projects.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Profiles (linked to Supabase auth users)
CREATE TABLE IF NOT EXISTS eventflow_profiles (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  auth_uid uuid NOT NULL UNIQUE,
  full_name text,
  role text CHECK (role IN ('participant','organizer','volunteer','admin')) DEFAULT 'participant',
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- 2. Event categories (static lookup)
CREATE TABLE IF NOT EXISTS eventflow_event_categories (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL UNIQUE,
  created_at timestamp with time zone DEFAULT now()
);

-- 3. Events
CREATE TABLE IF NOT EXISTS eventflow_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  organizer_id uuid REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  short_description text,
  description text,
  category_id uuid REFERENCES eventflow_event_categories(id),
  banner_url text,
  venue text,
  start_timestamp timestamp with time zone,
  end_timestamp timestamp with time zone,
  registration_deadline timestamp with time zone,
  capacity integer CHECK (capacity > 0),
  fee numeric(10,2) DEFAULT 0,
  eligibility text,
  status text CHECK (status IN ('draft','pending','published','completed','cancelled')) DEFAULT 'draft',
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- 4. Event registrations
CREATE TABLE IF NOT EXISTS eventflow_event_registrations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid REFERENCES eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  registration_token text NOT NULL UNIQUE,
  status text CHECK (status IN ('registered','waitlisted','cancelled')) DEFAULT 'registered',
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- Ensure waitlisted status is allowed on existing tables (idempotent)
DO $$
DECLARE c_name text;
BEGIN
  SELECT conname INTO c_name
  FROM pg_constraint
  WHERE conrelid = 'eventflow_event_registrations'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%status%';
  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE eventflow_event_registrations DROP CONSTRAINT %I', c_name);
  END IF;
  ALTER TABLE eventflow_event_registrations
    ADD CONSTRAINT eventflow_event_registrations_status_check
    CHECK (status IN ('registered','waitlisted','cancelled'));
EXCEPTION WHEN undefined_table THEN NULL; END $$;

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_reg_unique_idx ON eventflow_event_registrations(event_id, participant_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

-- 5. Event schedules (sessions)
CREATE TABLE IF NOT EXISTS eventflow_event_schedules (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid REFERENCES eventflow_events(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  start_timestamp timestamp with time zone,
  end_timestamp timestamp with time zone,
  venue text,
  speaker text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- 6. Volunteers (users with volunteer role)
CREATE TABLE IF NOT EXISTS eventflow_volunteers (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  profile_id uuid REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_volunteers_profile_idx ON eventflow_volunteers(profile_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

-- 7. Volunteer tasks
CREATE TABLE IF NOT EXISTS eventflow_volunteer_tasks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid REFERENCES eventflow_events(id) ON DELETE CASCADE,
  volunteer_id uuid REFERENCES eventflow_volunteers(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  status text CHECK (status IN ('pending','in_progress','completed')) DEFAULT 'pending',
  deadline timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- 8. Announcements
CREATE TABLE IF NOT EXISTS eventflow_announcements (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid REFERENCES eventflow_events(id) ON DELETE CASCADE,
  author_id uuid REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  published_at timestamp with time zone DEFAULT now(),
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

-- 9. Attendance records
CREATE TABLE IF NOT EXISTS eventflow_attendance (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  registration_id uuid REFERENCES eventflow_event_registrations(id) ON DELETE CASCADE,
  verified_by uuid REFERENCES eventflow_profiles(id),
  timestamp timestamp with time zone DEFAULT now(),
  created_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_attendance_reg_idx ON eventflow_attendance(registration_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

-- 10. Certificates
CREATE TABLE IF NOT EXISTS eventflow_certificates (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  registration_id uuid REFERENCES eventflow_event_registrations(id) ON DELETE CASCADE,
  certificate_url text,
  issued_at timestamp with time zone DEFAULT now(),
  created_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_certificates_reg_idx ON eventflow_certificates(registration_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

-- 11. Notifications
CREATE TABLE IF NOT EXISTS eventflow_notifications (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  recipient_id uuid REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  is_read boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now()
);

-- 12. Audit logs
CREATE TABLE IF NOT EXISTS eventflow_audit_logs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id uuid REFERENCES eventflow_profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb,
  performed_at timestamp with time zone DEFAULT now()
);

-- 13. Timestamp helper (scoped to EventFlow)
CREATE OR REPLACE FUNCTION eventflow_set_timestamp() RETURNS trigger AS $$
BEGIN
  PERFORM set_config('search_path', 'public', true);
  NEW.updated_at = now();
  IF TG_OP = 'INSERT' THEN
    NEW.created_at = COALESCE(NEW.created_at, now());
  ELSE
    NEW.created_at = OLD.created_at;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 14. Apply timestamp trigger only to eventflow_% tables having both created_at and updated_at
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename LIKE 'eventflow_%'
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.tablename AND column_name = 'created_at'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.tablename AND column_name = 'updated_at'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I_before_update ON %I', r.tablename, r.tablename);
      EXECUTE format('CREATE TRIGGER %I_before_update BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION eventflow_set_timestamp()', r.tablename, r.tablename);
    END IF;
  END LOOP;
END $$;

-- 15. Enable Row Level Security on all EventFlow tables
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'eventflow_%' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.tablename);
  END LOOP;
END $$;

-- 16. Security-definer helper functions (fixed search_path, no RLS recursion)
CREATE OR REPLACE FUNCTION eventflow_current_role() RETURNS text AS $$
DECLARE user_role text;
BEGIN
  PERFORM set_config('search_path', 'public', true);
  SELECT role INTO user_role FROM eventflow_profiles WHERE auth_uid = auth.uid();
  RETURN user_role;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
REVOKE ALL ON FUNCTION eventflow_current_role() FROM public;
GRANT EXECUTE ON FUNCTION eventflow_current_role() TO authenticated, anon;

CREATE OR REPLACE FUNCTION eventflow_current_profile_id() RETURNS uuid AS $$
DECLARE prof_id uuid;
BEGIN
  PERFORM set_config('search_path', 'public', true);
  SELECT id INTO prof_id FROM eventflow_profiles WHERE auth_uid = auth.uid();
  RETURN prof_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
REVOKE ALL ON FUNCTION eventflow_current_profile_id() FROM public;
GRANT EXECUTE ON FUNCTION eventflow_current_profile_id() TO authenticated, anon;

-- Safe RPC to get active registration count for an event without exposing participant PII
CREATE OR REPLACE FUNCTION eventflow_get_registration_count(p_event_id uuid) RETURNS integer AS $$
DECLARE cnt integer;
BEGIN
  PERFORM set_config('search_path', 'public', true);
  SELECT COUNT(*)::integer INTO cnt
  FROM eventflow_event_registrations
  WHERE event_id = p_event_id AND status = 'registered';
  RETURN COALESCE(cnt, 0);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
REVOKE ALL ON FUNCTION eventflow_get_registration_count(uuid) FROM public;
GRANT EXECUTE ON FUNCTION eventflow_get_registration_count(uuid) TO authenticated, anon;

-- 17. RLS Policies

-- Profiles
DROP POLICY IF EXISTS profile_self_select ON eventflow_profiles;
CREATE POLICY profile_self_select ON eventflow_profiles FOR SELECT USING (auth.uid() = auth_uid);

DROP POLICY IF EXISTS profile_admin_select ON eventflow_profiles;
CREATE POLICY profile_admin_select ON eventflow_profiles FOR SELECT USING (eventflow_current_role() = 'admin');

DROP POLICY IF EXISTS profile_organizer_select ON eventflow_profiles;
CREATE POLICY profile_organizer_select ON eventflow_profiles FOR SELECT USING (
  eventflow_current_role() = 'organizer' AND role IN ('volunteer', 'participant')
);

DROP POLICY IF EXISTS profile_self_insert ON eventflow_profiles;
CREATE POLICY profile_self_insert ON eventflow_profiles FOR INSERT WITH CHECK (
  auth.uid() = auth_uid AND role = 'participant'
);

DROP POLICY IF EXISTS profile_self_update ON eventflow_profiles;
CREATE POLICY profile_self_update ON eventflow_profiles FOR UPDATE OF full_name
  USING (auth.uid() = auth_uid)
  WITH CHECK (auth.uid() = auth_uid);

DROP POLICY IF EXISTS profile_admin_update ON eventflow_profiles;
CREATE POLICY profile_admin_update ON eventflow_profiles FOR UPDATE
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Event categories
DROP POLICY IF EXISTS category_public_read ON eventflow_event_categories;
CREATE POLICY category_public_read ON eventflow_event_categories FOR SELECT USING (true);

DROP POLICY IF EXISTS category_admin_write ON eventflow_event_categories;
CREATE POLICY category_admin_write ON eventflow_event_categories FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Events
DROP POLICY IF EXISTS event_public_read ON eventflow_events;
CREATE POLICY event_public_read ON eventflow_events FOR SELECT USING (status = 'published');

DROP POLICY IF EXISTS event_organizer_select ON eventflow_events;
CREATE POLICY event_organizer_select ON eventflow_events FOR SELECT USING (
  organizer_id = eventflow_current_profile_id() OR eventflow_current_role() = 'admin'
);

DROP POLICY IF EXISTS event_organizer_insert ON eventflow_events;
CREATE POLICY event_organizer_insert ON eventflow_events FOR INSERT WITH CHECK (
  eventflow_current_role() IN ('organizer', 'admin')
  AND (organizer_id = eventflow_current_profile_id() OR eventflow_current_role() = 'admin')
);

DROP POLICY IF EXISTS event_organizer_update ON eventflow_events;
CREATE POLICY event_organizer_update ON eventflow_events FOR UPDATE
  USING (organizer_id = eventflow_current_profile_id() OR eventflow_current_role() = 'admin')
  WITH CHECK (organizer_id = eventflow_current_profile_id() OR eventflow_current_role() = 'admin');

DROP POLICY IF EXISTS event_organizer_delete ON eventflow_events;
CREATE POLICY event_organizer_delete ON eventflow_events FOR DELETE USING (
  organizer_id = eventflow_current_profile_id() OR eventflow_current_role() = 'admin'
);

-- Also allow old policy name cleanup
DROP POLICY IF EXISTS event_organizer_write ON eventflow_events;

-- Event registrations
DROP POLICY IF EXISTS registration_participant_insert ON eventflow_event_registrations;
CREATE POLICY registration_participant_insert ON eventflow_event_registrations FOR INSERT WITH CHECK (
  participant_id = eventflow_current_profile_id()
  AND status IN ('registered', 'waitlisted')
  AND EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.status = 'published')
);

DROP POLICY IF EXISTS registration_participant_select ON eventflow_event_registrations;
CREATE POLICY registration_participant_select ON eventflow_event_registrations FOR SELECT USING (
  participant_id = eventflow_current_profile_id()
);

DROP POLICY IF EXISTS registration_organizer_select ON eventflow_event_registrations;
CREATE POLICY registration_organizer_select ON eventflow_event_registrations FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_events e
    WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()
  )
);

DROP POLICY IF EXISTS registration_volunteer_select ON eventflow_event_registrations;
CREATE POLICY registration_volunteer_select ON eventflow_event_registrations FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_volunteer_tasks vt
    JOIN eventflow_volunteers v ON v.id = vt.volunteer_id
    WHERE vt.event_id = event_id AND v.profile_id = eventflow_current_profile_id()
  )
);

DROP POLICY IF EXISTS registration_admin_select ON eventflow_event_registrations;
DROP POLICY IF EXISTS registration_admin_all ON eventflow_event_registrations;
CREATE POLICY registration_admin_all ON eventflow_event_registrations FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

DROP POLICY IF EXISTS registration_participant_update ON eventflow_event_registrations;
CREATE POLICY registration_participant_update ON eventflow_event_registrations FOR UPDATE OF status
  USING (participant_id = eventflow_current_profile_id())
  WITH CHECK (participant_id = eventflow_current_profile_id() AND status = 'cancelled');

-- Event schedules
DROP POLICY IF EXISTS schedule_public_read ON eventflow_event_schedules;
CREATE POLICY schedule_public_read ON eventflow_event_schedules FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_events e
    WHERE e.id = event_id AND (e.status = 'published' OR e.organizer_id = eventflow_current_profile_id())
  )
);

DROP POLICY IF EXISTS schedule_organizer_write ON eventflow_event_schedules;
CREATE POLICY schedule_organizer_write ON eventflow_event_schedules FOR ALL
  USING (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()));

DROP POLICY IF EXISTS schedule_admin ON eventflow_event_schedules;
CREATE POLICY schedule_admin ON eventflow_event_schedules FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Volunteers
DROP POLICY IF EXISTS volunteers_self_select ON eventflow_volunteers;
CREATE POLICY volunteers_self_select ON eventflow_volunteers FOR SELECT USING (
  profile_id = eventflow_current_profile_id() OR eventflow_current_role() IN ('organizer', 'admin')
);

DROP POLICY IF EXISTS volunteers_admin_insert ON eventflow_volunteers;
CREATE POLICY volunteers_admin_insert ON eventflow_volunteers FOR INSERT WITH CHECK (
  eventflow_current_role() IN ('organizer', 'admin')
);

DROP POLICY IF EXISTS volunteers_admin_update ON eventflow_volunteers;
CREATE POLICY volunteers_admin_update ON eventflow_volunteers FOR UPDATE
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

DROP POLICY IF EXISTS volunteers_admin_delete ON eventflow_volunteers;
CREATE POLICY volunteers_admin_delete ON eventflow_volunteers FOR DELETE USING (
  eventflow_current_role() = 'admin'
);

-- Volunteer tasks
DROP POLICY IF EXISTS volunteer_task_volunteer_select ON eventflow_volunteer_tasks;
CREATE POLICY volunteer_task_volunteer_select ON eventflow_volunteer_tasks FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_volunteers v
    WHERE v.id = volunteer_id AND v.profile_id = eventflow_current_profile_id()
  )
);

DROP POLICY IF EXISTS volunteer_task_volunteer_update ON eventflow_volunteer_tasks;
CREATE POLICY volunteer_task_volunteer_update ON eventflow_volunteer_tasks FOR UPDATE OF status
  USING (
    EXISTS (
      SELECT 1 FROM eventflow_volunteers v
      WHERE v.id = volunteer_id AND v.profile_id = eventflow_current_profile_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM eventflow_volunteers v
      WHERE v.id = volunteer_id AND v.profile_id = eventflow_current_profile_id()
    )
  );

DROP POLICY IF EXISTS volunteer_task_organizer_manage ON eventflow_volunteer_tasks;
CREATE POLICY volunteer_task_organizer_manage ON eventflow_volunteer_tasks FOR ALL
  USING (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()));

DROP POLICY IF EXISTS volunteer_task_admin ON eventflow_volunteer_tasks;
CREATE POLICY volunteer_task_admin ON eventflow_volunteer_tasks FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Announcements
DROP POLICY IF EXISTS announcement_organizer_write ON eventflow_announcements;
CREATE POLICY announcement_organizer_write ON eventflow_announcements FOR ALL
  USING (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM eventflow_events e WHERE e.id = event_id AND e.organizer_id = eventflow_current_profile_id()) AND author_id = eventflow_current_profile_id());

DROP POLICY IF EXISTS announcement_public_read ON eventflow_announcements;
CREATE POLICY announcement_public_read ON eventflow_announcements FOR SELECT USING (
  event_id IS NULL OR EXISTS (
    SELECT 1 FROM eventflow_events e
    WHERE e.id = event_id AND e.status = 'published'
  )
);

DROP POLICY IF EXISTS announcement_admin ON eventflow_announcements;
CREATE POLICY announcement_admin ON eventflow_announcements FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Attendance
DROP POLICY IF EXISTS attendance_insert_organizer ON eventflow_attendance;
CREATE POLICY attendance_insert_organizer ON eventflow_attendance FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM eventflow_event_registrations er
    JOIN eventflow_events e ON e.id = er.event_id
    WHERE er.id = registration_id
      AND er.status = 'registered'
      AND (
        e.organizer_id = eventflow_current_profile_id()
        OR eventflow_current_role() = 'admin'
        OR EXISTS (
          SELECT 1 FROM eventflow_volunteer_tasks vt
          JOIN eventflow_volunteers v ON v.id = vt.volunteer_id
          WHERE vt.event_id = e.id AND v.profile_id = eventflow_current_profile_id()
        )
      )
  )
);

DROP POLICY IF EXISTS attendance_select_participant ON eventflow_attendance;
CREATE POLICY attendance_select_participant ON eventflow_attendance FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_event_registrations er
    JOIN eventflow_events e ON e.id = er.event_id
    WHERE er.id = registration_id AND (
      er.participant_id = eventflow_current_profile_id()
      OR e.organizer_id = eventflow_current_profile_id()
      OR EXISTS (
        SELECT 1 FROM eventflow_volunteer_tasks vt
        JOIN eventflow_volunteers v ON v.id = vt.volunteer_id
        WHERE vt.event_id = e.id AND v.profile_id = eventflow_current_profile_id()
      )
    )
  )
);

DROP POLICY IF EXISTS attendance_admin ON eventflow_attendance;
CREATE POLICY attendance_admin ON eventflow_attendance FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Certificates
DROP POLICY IF EXISTS certificate_insert_organizer ON eventflow_certificates;
CREATE POLICY certificate_insert_organizer ON eventflow_certificates FOR INSERT WITH CHECK (
  EXISTS (
    SELECT 1 FROM eventflow_event_registrations er
    JOIN eventflow_events e ON e.id = er.event_id
    WHERE er.id = registration_id AND e.organizer_id = eventflow_current_profile_id()
  )
);

DROP POLICY IF EXISTS certificate_select_participant ON eventflow_certificates;
CREATE POLICY certificate_select_participant ON eventflow_certificates FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM eventflow_event_registrations er
    JOIN eventflow_events e ON e.id = er.event_id
    WHERE er.id = registration_id AND (
      er.participant_id = eventflow_current_profile_id()
      OR e.organizer_id = eventflow_current_profile_id()
    )
  )
);

DROP POLICY IF EXISTS certificate_admin ON eventflow_certificates;
CREATE POLICY certificate_admin ON eventflow_certificates FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Notifications (uses profile ID, not auth.uid())
DROP POLICY IF EXISTS notification_user_all ON eventflow_notifications;
DROP POLICY IF EXISTS notification_user_select ON eventflow_notifications;
CREATE POLICY notification_user_select ON eventflow_notifications FOR SELECT USING (
  recipient_id = eventflow_current_profile_id()
);

DROP POLICY IF EXISTS notification_user_update ON eventflow_notifications;
CREATE POLICY notification_user_update ON eventflow_notifications FOR UPDATE OF is_read
  USING (recipient_id = eventflow_current_profile_id())
  WITH CHECK (recipient_id = eventflow_current_profile_id());

DROP POLICY IF EXISTS notification_organizer_insert ON eventflow_notifications;
CREATE POLICY notification_organizer_insert ON eventflow_notifications FOR INSERT WITH CHECK (
  eventflow_current_role() IN ('organizer', 'admin')
);

DROP POLICY IF EXISTS notification_admin_all ON eventflow_notifications;
CREATE POLICY notification_admin_all ON eventflow_notifications FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- Audit logs
DROP POLICY IF EXISTS audit_select_admin ON eventflow_audit_logs;
CREATE POLICY audit_select_admin ON eventflow_audit_logs FOR SELECT USING (eventflow_current_role() = 'admin');

DROP POLICY IF EXISTS audit_insert_any ON eventflow_audit_logs;
CREATE POLICY audit_insert_any ON eventflow_audit_logs FOR INSERT WITH CHECK (auth.uid() IS NOT NULL);

-- 18. Triggers to enforce verified_by and actor_id server-side
CREATE OR REPLACE FUNCTION eventflow_set_attendance_verified_by() RETURNS trigger AS $$
BEGIN
  PERFORM set_config('search_path', 'public', true);
  NEW.verified_by := eventflow_current_profile_id();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
REVOKE ALL ON FUNCTION eventflow_set_attendance_verified_by() FROM public;
GRANT EXECUTE ON FUNCTION eventflow_set_attendance_verified_by() TO authenticated;

DROP TRIGGER IF EXISTS attendance_set_verified_by ON eventflow_attendance;
CREATE TRIGGER attendance_set_verified_by
  BEFORE INSERT ON eventflow_attendance
  FOR EACH ROW EXECUTE FUNCTION eventflow_set_attendance_verified_by();

CREATE OR REPLACE FUNCTION eventflow_set_audit_actor() RETURNS trigger AS $$
BEGIN
  PERFORM set_config('search_path', 'public', true);
  NEW.actor_id := eventflow_current_profile_id();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
REVOKE ALL ON FUNCTION eventflow_set_audit_actor() FROM public;
GRANT EXECUTE ON FUNCTION eventflow_set_audit_actor() TO authenticated;

DROP TRIGGER IF EXISTS audit_set_actor ON eventflow_audit_logs;
CREATE TRIGGER audit_set_actor
  BEFORE INSERT ON eventflow_audit_logs
  FOR EACH ROW EXECUTE FUNCTION eventflow_set_audit_actor();

-- Seed categories (idempotent)
INSERT INTO eventflow_event_categories (name)
VALUES ('Technical'),('Cultural'),('Sports'),('Workshops'),('Hackathons'),('Conferences'),('Seminars'),('Other')
ON CONFLICT (name) DO NOTHING;

-- ============================================================================
-- 19. Extensions: Featured flag, Saved Events, Reminders, Reports, DB Validation
-- ============================================================================

ALTER TABLE eventflow_events ADD COLUMN IF NOT EXISTS is_featured boolean DEFAULT false;

-- 13b. Saved / Bookmarked Events
CREATE TABLE IF NOT EXISTS eventflow_saved_events (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL REFERENCES eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  created_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_saved_unique_idx ON eventflow_saved_events(event_id, participant_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

ALTER TABLE eventflow_saved_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS saved_events_self_all ON eventflow_saved_events;
CREATE POLICY saved_events_self_all ON eventflow_saved_events FOR ALL
  USING (participant_id = eventflow_current_profile_id())
  WITH CHECK (participant_id = eventflow_current_profile_id());

-- 14b. Event Reminders
CREATE TABLE IF NOT EXISTS eventflow_event_reminders (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL REFERENCES eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  remind_at timestamp with time zone NOT NULL,
  note text,
  is_sent boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_reminders_unique_idx ON eventflow_event_reminders(event_id, participant_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

ALTER TABLE eventflow_event_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS reminders_self_all ON eventflow_event_reminders;
CREATE POLICY reminders_self_all ON eventflow_event_reminders FOR ALL
  USING (participant_id = eventflow_current_profile_id())
  WITH CHECK (participant_id = eventflow_current_profile_id());

-- 15b. Event Reports / Flags
CREATE TABLE IF NOT EXISTS eventflow_event_reports (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL REFERENCES eventflow_events(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  reason text NOT NULL,
  details text,
  status text CHECK (status IN ('open','reviewed','resolved','dismissed')) DEFAULT 'open',
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

ALTER TABLE eventflow_event_reports ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS eventflow_event_reports_before_update ON eventflow_event_reports;
CREATE TRIGGER eventflow_event_reports_before_update
  BEFORE INSERT OR UPDATE ON eventflow_event_reports
  FOR EACH ROW EXECUTE FUNCTION eventflow_set_timestamp();

DROP POLICY IF EXISTS reports_reporter_insert ON eventflow_event_reports;
CREATE POLICY reports_reporter_insert ON eventflow_event_reports FOR INSERT WITH CHECK (
  reporter_id = eventflow_current_profile_id() AND status = 'open'
);

DROP POLICY IF EXISTS reports_reporter_select ON eventflow_event_reports;
CREATE POLICY reports_reporter_select ON eventflow_event_reports FOR SELECT USING (
  reporter_id = eventflow_current_profile_id()
);

DROP POLICY IF EXISTS reports_admin_all ON eventflow_event_reports;
CREATE POLICY reports_admin_all ON eventflow_event_reports FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

-- 16b. Server-side registration validation (prevents over-capacity and post-deadline registrations)
CREATE OR REPLACE FUNCTION eventflow_validate_registration() RETURNS trigger AS $$
DECLARE
  ev_status text;
  ev_cap integer;
  ev_deadline timestamp with time zone;
  active_cnt integer;
BEGIN
  PERFORM set_config('search_path', 'public', true);
  SELECT status, capacity, registration_deadline
    INTO ev_status, ev_cap, ev_deadline
  FROM eventflow_events
  WHERE id = NEW.event_id;

  IF ev_status IS NULL THEN
    RAISE EXCEPTION 'Event does not exist.';
  END IF;
  IF ev_status <> 'published' THEN
    RAISE EXCEPTION 'Registrations are only allowed for published events.';
  END IF;
  IF ev_deadline IS NOT NULL AND ev_deadline < now() THEN
    RAISE EXCEPTION 'Registration deadline has passed.';
  END IF;
  IF NEW.status = 'registered' AND ev_cap IS NOT NULL THEN
    SELECT COUNT(*)::integer INTO active_cnt
    FROM eventflow_event_registrations
    WHERE event_id = NEW.event_id AND status = 'registered';
    IF active_cnt >= ev_cap THEN
      RAISE EXCEPTION 'Event has reached maximum capacity. You may join the waitlist instead.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS registration_validate_before_insert ON eventflow_event_registrations;
CREATE TRIGGER registration_validate_before_insert
  BEFORE INSERT ON eventflow_event_registrations
  FOR EACH ROW EXECUTE FUNCTION eventflow_validate_registration();

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- 20. Final Role Structure Extensions (Profiles, Settings, Feedback, Lifecycle)
-- ============================================================================

-- Profile extended fields
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS student_id text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS department text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS course text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS year_semester text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS interests text;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS notification_prefs jsonb DEFAULT '{"email":true,"in_app":true,"reminders":true}'::jsonb;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
ALTER TABLE eventflow_profiles ADD COLUMN IF NOT EXISTS deactivation_requested boolean DEFAULT false;

-- Update self-update policy to permit safe profile fields only (never role, auth_uid, is_active)
DROP POLICY IF EXISTS profile_self_update ON eventflow_profiles;
CREATE POLICY profile_self_update ON eventflow_profiles FOR UPDATE OF
  full_name, phone, student_id, department, course, year_semester, avatar_url, interests, notification_prefs, deactivation_requested
  USING (auth.uid() = auth_uid)
  WITH CHECK (auth.uid() = auth_uid);

-- Event department & attendance finalization
ALTER TABLE eventflow_events ADD COLUMN IF NOT EXISTS department text;
ALTER TABLE eventflow_events ADD COLUMN IF NOT EXISTS attendance_finalized boolean DEFAULT false;

-- Platform settings (singleton config row)
CREATE TABLE IF NOT EXISTS eventflow_platform_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  require_event_approval boolean DEFAULT false,
  allow_public_registration boolean DEFAULT true,
  support_email text DEFAULT 'campus-events@eventflow.edu',
  updated_at timestamp with time zone DEFAULT now()
);

ALTER TABLE eventflow_platform_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS settings_public_read ON eventflow_platform_settings;
CREATE POLICY settings_public_read ON eventflow_platform_settings FOR SELECT USING (true);

DROP POLICY IF EXISTS settings_admin_write ON eventflow_platform_settings;
CREATE POLICY settings_admin_write ON eventflow_platform_settings FOR ALL
  USING (eventflow_current_role() = 'admin')
  WITH CHECK (eventflow_current_role() = 'admin');

INSERT INTO eventflow_platform_settings (id, require_event_approval, allow_public_registration)
VALUES (1, false, true)
ON CONFLICT (id) DO NOTHING;

-- Event feedback & ratings (only verified attendees can submit)
CREATE TABLE IF NOT EXISTS eventflow_event_feedback (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL REFERENCES eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES eventflow_profiles(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  created_at timestamp with time zone DEFAULT now()
);

DO $$ BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS eventflow_feedback_unique_idx ON eventflow_event_feedback(event_id, participant_id);
EXCEPTION WHEN duplicate_table THEN NULL; END $$;

ALTER TABLE eventflow_event_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS feedback_public_read ON eventflow_event_feedback;
CREATE POLICY feedback_public_read ON eventflow_event_feedback FOR SELECT USING (true);

DROP POLICY IF EXISTS feedback_attendee_insert ON eventflow_event_feedback;
CREATE POLICY feedback_attendee_insert ON eventflow_event_feedback FOR INSERT WITH CHECK (
  participant_id = eventflow_current_profile_id()
  AND EXISTS (
    SELECT 1 FROM eventflow_attendance a
    JOIN eventflow_event_registrations er ON er.id = a.registration_id
    WHERE er.event_id = event_id AND er.participant_id = eventflow_current_profile_id()
  )
);

NOTIFY pgrst, 'reload schema';
