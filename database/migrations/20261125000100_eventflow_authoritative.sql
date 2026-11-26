-- EventFlow authoritative schema and security baseline.
-- This migration creates/updates only public objects whose names begin with eventflow_.
-- It never creates extensions, touches auth.users, or creates Storage buckets/policies.
-- Review the preflight notes in README.md before applying to any database with existing data.

BEGIN;

-- Core profile and event objects. Existing EventFlow rows are retained.
CREATE TABLE IF NOT EXISTS public.eventflow_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_uid uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text,
  role text NOT NULL DEFAULT 'member',
  phone text,
  student_id text,
  department text,
  course text,
  year_semester text,
  avatar_url text,
  interests text,
  notification_prefs jsonb NOT NULL DEFAULT '{"email":true,"in_app":true,"reminders":true}'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  deactivation_requested boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $eventflow$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_attribute a
    ON a.attrelid = c.conrelid AND a.attname = 'auth_uid'
    WHERE c.conrelid = 'public.eventflow_profiles'::regclass
      AND c.contype = 'f' AND c.confrelid = 'auth.users'::regclass AND a.attnum = ANY(c.conkey)) THEN
    ALTER TABLE public.eventflow_profiles ADD CONSTRAINT eventflow_profiles_auth_user_fkey
      FOREIGN KEY (auth_uid) REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;
END
$eventflow$;

ALTER TABLE public.eventflow_profiles
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS student_id text,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS course text,
  ADD COLUMN IF NOT EXISTS year_semester text,
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS interests text,
  ADD COLUMN IF NOT EXISTS notification_prefs jsonb NOT NULL DEFAULT '{"email":true,"in_app":true,"reminders":true}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deactivation_requested boolean NOT NULL DEFAULT false;

-- Normalize the legacy public-registration role before installing the new role constraint.
DO $eventflow$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.eventflow_profiles'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.eventflow_profiles DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$eventflow$;
UPDATE public.eventflow_profiles SET role = 'member' WHERE role = 'participant' OR role IS NULL;
ALTER TABLE public.eventflow_profiles
  ADD CONSTRAINT eventflow_profiles_role_check
  CHECK (role IN ('member','organizer','volunteer','admin','super_admin'));
ALTER TABLE public.eventflow_profiles ALTER COLUMN role SET DEFAULT 'member';
ALTER TABLE public.eventflow_profiles ALTER COLUMN role SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS eventflow_single_super_admin_idx
  ON public.eventflow_profiles(role) WHERE role = 'super_admin';

CREATE TABLE IF NOT EXISTS public.eventflow_event_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id uuid REFERENCES public.eventflow_profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  short_description text,
  description text,
  category_id uuid REFERENCES public.eventflow_event_categories(id) ON DELETE SET NULL,
  banner_url text,
  venue text,
  start_timestamp timestamptz,
  end_timestamp timestamptz,
  registration_deadline timestamptz,
  capacity integer CHECK (capacity IS NULL OR capacity > 0),
  registered_count integer NOT NULL DEFAULT 0 CHECK (registered_count >= 0),
  fee numeric(10,2) NOT NULL DEFAULT 0 CHECK (fee >= 0),
  eligibility text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','published','completed','cancelled')),
  is_featured boolean NOT NULL DEFAULT false,
  department text,
  attendance_finalized boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.eventflow_events
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS attendance_finalized boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS registered_count integer NOT NULL DEFAULT 0;
DO $eventflow$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'eventflow_events_registered_count_check'
    AND conrelid = 'public.eventflow_events'::regclass) THEN
    ALTER TABLE public.eventflow_events ADD CONSTRAINT eventflow_events_registered_count_check CHECK (registered_count >= 0);
  END IF;
END
$eventflow$;
ALTER TABLE public.eventflow_events DROP CONSTRAINT IF EXISTS eventflow_events_organizer_id_fkey;
ALTER TABLE public.eventflow_events ADD CONSTRAINT eventflow_events_organizer_id_fkey
  FOREIGN KEY (organizer_id) REFERENCES public.eventflow_profiles(id) ON DELETE SET NULL;
ALTER TABLE public.eventflow_events DROP CONSTRAINT IF EXISTS eventflow_events_category_id_fkey;
ALTER TABLE public.eventflow_events ADD CONSTRAINT eventflow_events_category_id_fkey
  FOREIGN KEY (category_id) REFERENCES public.eventflow_event_categories(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.eventflow_event_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  registration_token text NOT NULL UNIQUE DEFAULT ('EF-' || gen_random_uuid()::text),
  status text NOT NULL DEFAULT 'registered',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.eventflow_event_registrations
  ALTER COLUMN registration_token SET DEFAULT ('EF-' || gen_random_uuid()::text);
DO $eventflow$
BEGIN
  IF EXISTS (SELECT 1 FROM public.eventflow_event_registrations WHERE event_id IS NULL OR participant_id IS NULL) THEN
    RAISE EXCEPTION 'EventFlow registrations contain null event/profile references; reconcile those rows before migration.';
  END IF;
END
$eventflow$;
ALTER TABLE public.eventflow_event_registrations ALTER COLUMN event_id SET NOT NULL;
ALTER TABLE public.eventflow_event_registrations ALTER COLUMN participant_id SET NOT NULL;
UPDATE public.eventflow_events AS e SET registered_count = (
  SELECT count(*)::integer FROM public.eventflow_event_registrations r
  WHERE r.event_id = e.id AND r.status = 'registered'
);
DO $eventflow$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.eventflow_event_registrations'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE public.eventflow_event_registrations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END
$eventflow$;
ALTER TABLE public.eventflow_event_registrations
  ADD CONSTRAINT eventflow_event_registrations_status_check
  CHECK (status IN ('registered','waitlisted','cancelled'));
CREATE UNIQUE INDEX IF NOT EXISTS eventflow_reg_unique_idx
  ON public.eventflow_event_registrations(event_id, participant_id);
CREATE INDEX IF NOT EXISTS eventflow_registrations_participant_created_idx
  ON public.eventflow_event_registrations(participant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_registrations_event_status_idx
  ON public.eventflow_event_registrations(event_id, status);

CREATE TABLE IF NOT EXISTS public.eventflow_event_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  start_timestamp timestamptz,
  end_timestamp timestamptz,
  venue text,
  speaker text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_volunteers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS eventflow_volunteers_profile_idx
  ON public.eventflow_volunteers(profile_id);

CREATE TABLE IF NOT EXISTS public.eventflow_volunteer_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  volunteer_id uuid REFERENCES public.eventflow_volunteers(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed')),
  deadline timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  published_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES public.eventflow_event_registrations(id) ON DELETE CASCADE,
  verified_by uuid REFERENCES public.eventflow_profiles(id) ON DELETE SET NULL,
  timestamp timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.eventflow_attendance DROP CONSTRAINT IF EXISTS eventflow_attendance_verified_by_fkey;
ALTER TABLE public.eventflow_attendance ADD CONSTRAINT eventflow_attendance_verified_by_fkey
  FOREIGN KEY (verified_by) REFERENCES public.eventflow_profiles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.eventflow_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES public.eventflow_event_registrations(id) ON DELETE CASCADE,
  certificate_url text,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS eventflow_attendance_reg_idx
  ON public.eventflow_attendance(registration_id);
CREATE UNIQUE INDEX IF NOT EXISTS eventflow_certificates_reg_idx
  ON public.eventflow_certificates(registration_id);
CREATE TABLE IF NOT EXISTS public.eventflow_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  event_id uuid REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.eventflow_notifications
  ADD COLUMN IF NOT EXISTS event_id uuid REFERENCES public.eventflow_events(id) ON DELETE CASCADE;

CREATE TABLE IF NOT EXISTS public.eventflow_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.eventflow_profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  performed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_saved_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, participant_id)
);

CREATE TABLE IF NOT EXISTS public.eventflow_event_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  remind_at timestamptz NOT NULL,
  note text,
  is_sent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, participant_id)
);

CREATE TABLE IF NOT EXISTS public.eventflow_event_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  reason text NOT NULL,
  details text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','resolved','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_platform_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  require_event_approval boolean NOT NULL DEFAULT false,
  allow_public_registration boolean NOT NULL DEFAULT true,
  support_email text NOT NULL DEFAULT 'campus-events@eventflow.edu',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.eventflow_event_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.eventflow_events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.eventflow_profiles(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, participant_id)
);

CREATE INDEX IF NOT EXISTS eventflow_events_public_listing_idx
  ON public.eventflow_events(status, start_timestamp);
CREATE INDEX IF NOT EXISTS eventflow_events_organizer_created_idx
  ON public.eventflow_events(organizer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_events_category_idx
  ON public.eventflow_events(category_id);
CREATE INDEX IF NOT EXISTS eventflow_schedules_event_start_idx
  ON public.eventflow_event_schedules(event_id, start_timestamp);
CREATE INDEX IF NOT EXISTS eventflow_tasks_volunteer_deadline_idx
  ON public.eventflow_volunteer_tasks(volunteer_id, deadline);
CREATE INDEX IF NOT EXISTS eventflow_announcements_event_published_idx
  ON public.eventflow_announcements(event_id, published_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_notifications_recipient_created_idx
  ON public.eventflow_notifications(recipient_id, created_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_audit_logs_performed_idx
  ON public.eventflow_audit_logs(performed_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_reports_created_idx
  ON public.eventflow_event_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS eventflow_reminders_due_idx
  ON public.eventflow_event_reminders(is_sent, remind_at);
CREATE INDEX IF NOT EXISTS eventflow_feedback_event_created_idx
  ON public.eventflow_event_feedback(event_id, created_at DESC);

-- Helpers use only EventFlow objects and have a fixed search_path.
CREATE OR REPLACE FUNCTION public.eventflow_get_my_profile()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT to_jsonb(p) FROM public.eventflow_profiles AS p
  WHERE p.auth_uid = auth.uid()
$$;

CREATE OR REPLACE FUNCTION public.eventflow_current_profile_id()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.id FROM public.eventflow_profiles AS p
  WHERE p.auth_uid = auth.uid() AND p.is_active
$$;

CREATE OR REPLACE FUNCTION public.eventflow_current_role()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p.role FROM public.eventflow_profiles AS p
  WHERE p.auth_uid = auth.uid() AND p.is_active
$$;

CREATE OR REPLACE FUNCTION public.eventflow_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(public.eventflow_current_role() IN ('admin','super_admin'), false)
$$;

CREATE OR REPLACE FUNCTION public.eventflow_is_super_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(public.eventflow_current_role() = 'super_admin', false)
$$;

CREATE OR REPLACE FUNCTION public.eventflow_get_registration_count(p_event_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(e.registered_count, 0) FROM public.eventflow_events AS e WHERE e.id = p_event_id
$$;

-- Lock the parent event while enforcing deadline/status/capacity. The unique index
-- separately prevents a second registration row, including after cancellation.
CREATE OR REPLACE FUNCTION public.eventflow_validate_registration()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
DECLARE
  ev public.eventflow_events%ROWTYPE;
BEGIN
  -- Serialize status transitions for this event. The conditional UPDATE remains
  -- the final capacity guard; the lock keeps waitlist decisions current.
  SELECT * INTO ev FROM public.eventflow_events WHERE id = NEW.event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event does not exist.'; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = NEW.status THEN RETURN NEW; END IF;
    IF OLD.status = 'registered' AND NEW.status = 'cancelled' THEN
      UPDATE public.eventflow_events SET registered_count = GREATEST(registered_count - 1, 0)
        WHERE id = OLD.event_id;
      RETURN NEW;
    END IF;
    IF OLD.status = 'registered' AND NEW.status = 'waitlisted' THEN
      RAISE EXCEPTION 'A registered participant cannot move directly to the waitlist.';
    END IF;
  END IF;
  IF NEW.status IN ('registered','waitlisted') AND ev.status <> 'published' THEN
    RAISE EXCEPTION 'Registrations are only open for published events.';
  END IF;
  IF NEW.status IN ('registered','waitlisted') AND ev.end_timestamp IS NOT NULL AND ev.end_timestamp <= now() THEN
    RAISE EXCEPTION 'This event has already ended.';
  END IF;
  IF NEW.status IN ('registered','waitlisted') AND ev.registration_deadline IS NOT NULL AND ev.registration_deadline < now() THEN
    RAISE EXCEPTION 'Registration deadline has passed.';
  END IF;
  IF NEW.status = 'waitlisted' THEN
    IF ev.capacity IS NULL OR ev.registered_count < ev.capacity THEN
      RAISE EXCEPTION 'Waitlisting is available only when event capacity is full.';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = 'registered' THEN
    UPDATE public.eventflow_events SET registered_count = registered_count + 1
      WHERE id = NEW.event_id AND status = 'published'
        AND (end_timestamp IS NULL OR end_timestamp > now())
        AND (registration_deadline IS NULL OR registration_deadline >= now())
        AND (capacity IS NULL OR registered_count < capacity);
    IF NOT FOUND THEN RAISE EXCEPTION 'Event capacity has been reached or registration is closed.'; END IF;
  END IF;
  RETURN NEW;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_decrement_registration_count()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
BEGIN
  IF OLD.status = 'registered' THEN
    UPDATE public.eventflow_events SET registered_count = GREATEST(registered_count - 1, 0)
      WHERE id = OLD.event_id;
  END IF;
  RETURN OLD;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $eventflow$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_enforce_event_approval()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $eventflow$
BEGIN
  IF NEW.status = 'published'
    AND public.eventflow_current_role() = 'organizer'
    AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published')
    AND EXISTS (SELECT 1 FROM public.eventflow_platform_settings
      WHERE id = 1 AND require_event_approval) THEN
    NEW.status := 'pending';
  END IF;
  RETURN NEW;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_set_attendance_verifier()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
BEGIN
  NEW.verified_by := public.eventflow_current_profile_id();
  NEW.timestamp := now();
  RETURN NEW;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_set_audit_actor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
BEGIN
  NEW.actor_id := public.eventflow_current_profile_id();
  RETURN NEW;
END
$eventflow$;

-- Only a trusted database owner can run this once after review. It requires a
-- confirmed Auth account and an existing EventFlow profile; no credentials are stored.
CREATE OR REPLACE FUNCTION public.eventflow_bootstrap_super_admin(p_email text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
DECLARE target_uid uuid; target_profile uuid;
BEGIN
  -- Serialize concurrent bootstrap calls; the unique partial index is the final guard.
  PERFORM pg_catalog.pg_advisory_xact_lock(1163283526, 1);
  IF EXISTS (SELECT 1 FROM public.eventflow_profiles WHERE role = 'super_admin') THEN
    RAISE EXCEPTION 'A Super Admin is already designated.';
  END IF;
  SELECT u.id INTO target_uid FROM auth.users AS u
    WHERE lower(u.email) = lower(trim(p_email)) AND u.email_confirmed_at IS NOT NULL;
  IF target_uid IS NULL THEN RAISE EXCEPTION 'No confirmed Auth user matches that email.'; END IF;
  SELECT p.id INTO target_profile FROM public.eventflow_profiles AS p
    WHERE p.auth_uid = target_uid AND p.is_active;
  IF target_profile IS NULL THEN RAISE EXCEPTION 'The account has no active EventFlow profile; sign up, confirm email, and resolve account status first.'; END IF;
  UPDATE public.eventflow_profiles SET role = 'super_admin', updated_at = now() WHERE id = target_profile;
  RETURN target_profile;
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_set_profile_role(p_profile_id uuid, p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
DECLARE actor_role text; target public.eventflow_profiles%ROWTYPE;
BEGIN
  actor_role := public.eventflow_current_role();
  IF actor_role IS NULL OR actor_role NOT IN ('admin','super_admin') THEN RAISE EXCEPTION 'Admin authorization required.'; END IF;
  IF p_profile_id = public.eventflow_current_profile_id() THEN RAISE EXCEPTION 'Self role changes are not allowed.'; END IF;
  IF p_role NOT IN ('member','organizer','volunteer','admin') THEN RAISE EXCEPTION 'Invalid assignable role.'; END IF;
  SELECT * INTO target FROM public.eventflow_profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile does not exist.'; END IF;
  IF target.role = 'super_admin' THEN RAISE EXCEPTION 'The bootstrap Super Admin role cannot be changed here.'; END IF;
  IF actor_role <> 'super_admin' AND (target.role = 'admin' OR p_role = 'admin') THEN
    RAISE EXCEPTION 'Only the Super Admin can authorize or revoke Admins.';
  END IF;
  UPDATE public.eventflow_profiles SET role = p_role, updated_at = now()
    WHERE id = p_profile_id RETURNING * INTO target;
  RETURN jsonb_build_object('id', target.id, 'full_name', target.full_name, 'role', target.role,
    'is_active', target.is_active, 'created_at', target.created_at);
END
$eventflow$;

CREATE OR REPLACE FUNCTION public.eventflow_set_profile_active(p_profile_id uuid, p_is_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $eventflow$
DECLARE actor_role text; target public.eventflow_profiles%ROWTYPE;
BEGIN
  actor_role := public.eventflow_current_role();
  IF actor_role IS NULL OR actor_role NOT IN ('admin','super_admin') THEN RAISE EXCEPTION 'Admin authorization required.'; END IF;
  IF p_profile_id = public.eventflow_current_profile_id() THEN RAISE EXCEPTION 'Self deactivation is not allowed.'; END IF;
  SELECT * INTO target FROM public.eventflow_profiles WHERE id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile does not exist.'; END IF;
  IF target.role = 'super_admin' THEN RAISE EXCEPTION 'The Super Admin cannot be deactivated here.'; END IF;
  IF actor_role <> 'super_admin' AND target.role = 'admin' THEN
    RAISE EXCEPTION 'Only the Super Admin can deactivate an Admin.';
  END IF;
  UPDATE public.eventflow_profiles SET is_active = p_is_active, updated_at = now()
    WHERE id = p_profile_id RETURNING * INTO target;
  RETURN jsonb_build_object('id', target.id, 'full_name', target.full_name, 'role', target.role,
    'is_active', target.is_active, 'created_at', target.created_at);
END
$eventflow$;

-- Registration and audit triggers are attached only to EventFlow tables.
DROP TRIGGER IF EXISTS registration_validate_before_insert ON public.eventflow_event_registrations;
DROP TRIGGER IF EXISTS eventflow_registration_validate ON public.eventflow_event_registrations;
CREATE TRIGGER eventflow_registration_validate
  BEFORE INSERT ON public.eventflow_event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_validate_registration();
DROP TRIGGER IF EXISTS eventflow_registration_status_validate ON public.eventflow_event_registrations;
CREATE TRIGGER eventflow_registration_status_validate
  BEFORE UPDATE OF status ON public.eventflow_event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_validate_registration();
DROP TRIGGER IF EXISTS eventflow_registration_count_on_delete ON public.eventflow_event_registrations;
CREATE TRIGGER eventflow_registration_count_on_delete
  AFTER DELETE ON public.eventflow_event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_decrement_registration_count();
DROP TRIGGER IF EXISTS eventflow_event_approval_guard ON public.eventflow_events;
CREATE TRIGGER eventflow_event_approval_guard
  BEFORE INSERT OR UPDATE OF status ON public.eventflow_events
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_enforce_event_approval();
DROP TRIGGER IF EXISTS attendance_set_verified_by ON public.eventflow_attendance;
DROP TRIGGER IF EXISTS eventflow_attendance_set_verifier ON public.eventflow_attendance;
CREATE TRIGGER eventflow_attendance_set_verifier
  BEFORE INSERT ON public.eventflow_attendance
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_set_attendance_verifier();
DROP TRIGGER IF EXISTS audit_set_actor ON public.eventflow_audit_logs;
DROP TRIGGER IF EXISTS eventflow_audit_set_actor ON public.eventflow_audit_logs;
CREATE TRIGGER eventflow_audit_set_actor
  BEFORE INSERT ON public.eventflow_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.eventflow_set_audit_actor();

-- Remove legacy EventFlow policies so permissive policies cannot combine with these.
DO $eventflow$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'eventflow_profiles','eventflow_event_categories','eventflow_events',
    'eventflow_event_registrations','eventflow_event_schedules','eventflow_volunteers',
    'eventflow_volunteer_tasks','eventflow_announcements','eventflow_attendance',
    'eventflow_certificates','eventflow_notifications','eventflow_audit_logs',
    'eventflow_saved_events','eventflow_event_reminders','eventflow_event_reports',
    'eventflow_platform_settings','eventflow_event_feedback'
  ] LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
        EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
      END LOOP;
    END IF;
  END LOOP;
END
$eventflow$;

-- RLS policies.
ALTER TABLE public.eventflow_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_profiles_select ON public.eventflow_profiles FOR SELECT TO authenticated
  USING (auth_uid = auth.uid() OR public.eventflow_is_admin()
    OR (role = 'volunteer' AND public.eventflow_current_role() = 'organizer')
    OR EXISTS (SELECT 1 FROM public.eventflow_event_registrations r
      JOIN public.eventflow_events e ON e.id = r.event_id
      WHERE r.participant_id = public.eventflow_profiles.id AND e.organizer_id = public.eventflow_current_profile_id())
    OR EXISTS (SELECT 1 FROM public.eventflow_volunteers v JOIN public.eventflow_volunteer_tasks vt ON vt.volunteer_id = v.id
      JOIN public.eventflow_events e ON e.id = vt.event_id
      WHERE v.profile_id = public.eventflow_profiles.id AND e.organizer_id = public.eventflow_current_profile_id()));
CREATE POLICY eventflow_profiles_public_event_name ON public.eventflow_profiles FOR SELECT TO anon, authenticated
  USING (role IN ('organizer','admin','super_admin') AND EXISTS (
    SELECT 1 FROM public.eventflow_events e WHERE e.organizer_id = public.eventflow_profiles.id AND e.status = 'published'));
CREATE POLICY eventflow_profiles_insert_member ON public.eventflow_profiles FOR INSERT TO authenticated
  WITH CHECK (auth_uid = auth.uid() AND role = 'member');
CREATE POLICY eventflow_profiles_update_self ON public.eventflow_profiles FOR UPDATE TO authenticated
  USING (auth_uid = auth.uid()) WITH CHECK (auth_uid = auth.uid());

ALTER TABLE public.eventflow_event_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_categories_read ON public.eventflow_event_categories FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY eventflow_categories_admin ON public.eventflow_event_categories FOR ALL TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());

ALTER TABLE public.eventflow_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_events_read ON public.eventflow_events FOR SELECT TO anon, authenticated
  USING (status = 'published' OR organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin());
CREATE POLICY eventflow_events_insert ON public.eventflow_events FOR INSERT TO authenticated
  WITH CHECK (
    public.eventflow_current_role() IN ('organizer','admin','super_admin')
    AND (organizer_id = public.eventflow_current_profile_id() OR (public.eventflow_is_admin() AND EXISTS (
      SELECT 1 FROM public.eventflow_profiles p WHERE p.id = organizer_id AND p.role IN ('organizer','admin','super_admin'))))
  );
CREATE POLICY eventflow_events_update ON public.eventflow_events FOR UPDATE TO authenticated
  USING (organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin())
  WITH CHECK (organizer_id = public.eventflow_current_profile_id() OR (public.eventflow_is_admin() AND EXISTS (
    SELECT 1 FROM public.eventflow_profiles p WHERE p.id = organizer_id AND p.role IN ('organizer','admin','super_admin'))));
CREATE POLICY eventflow_events_delete ON public.eventflow_events FOR DELETE TO authenticated
  USING (organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin());

ALTER TABLE public.eventflow_event_registrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_registrations_read ON public.eventflow_event_registrations FOR SELECT TO authenticated
  USING (
    participant_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin()
    OR EXISTS (SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id())
    OR EXISTS (SELECT 1 FROM public.eventflow_volunteer_tasks vt JOIN public.eventflow_volunteers v ON v.id = vt.volunteer_id
      WHERE vt.event_id = public.eventflow_event_registrations.event_id AND v.profile_id = public.eventflow_current_profile_id())
  );
CREATE POLICY eventflow_registrations_insert_member ON public.eventflow_event_registrations FOR INSERT TO authenticated
  WITH CHECK (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member'
    AND status IN ('registered','waitlisted'));
CREATE POLICY eventflow_registrations_cancel_self ON public.eventflow_event_registrations FOR UPDATE TO authenticated
  USING (participant_id = public.eventflow_current_profile_id())
  WITH CHECK (participant_id = public.eventflow_current_profile_id()
    AND status IN ('registered','waitlisted','cancelled'));
CREATE POLICY eventflow_registrations_admin ON public.eventflow_event_registrations FOR ALL TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());

ALTER TABLE public.eventflow_event_schedules ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_schedules_read ON public.eventflow_event_schedules FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND
    (e.status = 'published' OR e.organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin())));
CREATE POLICY eventflow_schedules_manage ON public.eventflow_event_schedules FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND
    (e.organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND
    (e.organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin())));

ALTER TABLE public.eventflow_volunteers ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_volunteers_read ON public.eventflow_volunteers FOR SELECT TO authenticated
  USING (profile_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin()
    OR public.eventflow_current_role() = 'organizer');
CREATE POLICY eventflow_volunteers_manage ON public.eventflow_volunteers FOR ALL TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());
CREATE POLICY eventflow_volunteers_assign ON public.eventflow_volunteers FOR INSERT TO authenticated
  WITH CHECK (public.eventflow_current_role() = 'organizer' AND EXISTS (
    SELECT 1 FROM public.eventflow_profiles p WHERE p.id = profile_id AND p.role = 'volunteer' AND p.is_active));

ALTER TABLE public.eventflow_volunteer_tasks ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_tasks_volunteer_read ON public.eventflow_volunteer_tasks FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.eventflow_volunteers v WHERE v.id = volunteer_id AND v.profile_id = public.eventflow_current_profile_id()));
CREATE POLICY eventflow_tasks_manage ON public.eventflow_volunteer_tasks FOR ALL TO authenticated
  USING (public.eventflow_is_admin() OR EXISTS (SELECT 1 FROM public.eventflow_events e
    WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id()))
  WITH CHECK (public.eventflow_is_admin() OR EXISTS (SELECT 1 FROM public.eventflow_events e
    WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id()));
CREATE POLICY eventflow_tasks_volunteer_update ON public.eventflow_volunteer_tasks FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.eventflow_volunteers v WHERE v.id = volunteer_id AND v.profile_id = public.eventflow_current_profile_id()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.eventflow_volunteers v WHERE v.id = volunteer_id AND v.profile_id = public.eventflow_current_profile_id()));

ALTER TABLE public.eventflow_announcements ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_announcements_read ON public.eventflow_announcements FOR SELECT TO anon, authenticated
  USING (event_id IS NULL OR EXISTS (SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id
    AND (e.status = 'published' OR e.organizer_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin())));
CREATE POLICY eventflow_announcements_manage ON public.eventflow_announcements FOR ALL TO authenticated
  USING (public.eventflow_is_admin() OR (author_id = public.eventflow_current_profile_id() AND EXISTS (
    SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id())))
  WITH CHECK (public.eventflow_is_admin() OR (author_id = public.eventflow_current_profile_id() AND EXISTS (
    SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id())));

ALTER TABLE public.eventflow_attendance ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_attendance_read ON public.eventflow_attendance FOR SELECT TO authenticated
  USING (public.eventflow_is_admin() OR EXISTS (
    SELECT 1 FROM public.eventflow_event_registrations r JOIN public.eventflow_events e ON e.id = r.event_id
    WHERE r.id = registration_id AND (r.participant_id = public.eventflow_current_profile_id()
      OR e.organizer_id = public.eventflow_current_profile_id()
      OR EXISTS (SELECT 1 FROM public.eventflow_volunteer_tasks vt JOIN public.eventflow_volunteers v ON v.id = vt.volunteer_id
        WHERE vt.event_id = e.id AND v.profile_id = public.eventflow_current_profile_id()))));
CREATE POLICY eventflow_attendance_insert ON public.eventflow_attendance FOR INSERT TO authenticated
  WITH CHECK (public.eventflow_is_admin() OR EXISTS (
    SELECT 1 FROM public.eventflow_event_registrations r JOIN public.eventflow_events e ON e.id = r.event_id
    WHERE r.id = registration_id AND r.status = 'registered' AND
      (e.organizer_id = public.eventflow_current_profile_id() OR EXISTS (
        SELECT 1 FROM public.eventflow_volunteer_tasks vt JOIN public.eventflow_volunteers v ON v.id = vt.volunteer_id
        WHERE vt.event_id = e.id AND v.profile_id = public.eventflow_current_profile_id()))));
CREATE POLICY eventflow_attendance_admin ON public.eventflow_attendance FOR ALL TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());

ALTER TABLE public.eventflow_certificates ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_certificates_read ON public.eventflow_certificates FOR SELECT TO authenticated
  USING (public.eventflow_is_admin() OR EXISTS (SELECT 1 FROM public.eventflow_event_registrations r
    JOIN public.eventflow_events e ON e.id = r.event_id WHERE r.id = registration_id
      AND (r.participant_id = public.eventflow_current_profile_id() OR e.organizer_id = public.eventflow_current_profile_id())));
CREATE POLICY eventflow_certificates_insert ON public.eventflow_certificates FOR INSERT TO authenticated
  WITH CHECK (public.eventflow_is_admin() OR EXISTS (SELECT 1 FROM public.eventflow_event_registrations r
    JOIN public.eventflow_events e ON e.id = r.event_id JOIN public.eventflow_attendance a ON a.registration_id = r.id
    WHERE r.id = public.eventflow_certificates.registration_id AND e.organizer_id = public.eventflow_current_profile_id()));

ALTER TABLE public.eventflow_notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_notifications_read ON public.eventflow_notifications FOR SELECT TO authenticated
  USING (recipient_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin());
CREATE POLICY eventflow_notifications_insert ON public.eventflow_notifications FOR INSERT TO authenticated
  WITH CHECK (recipient_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin() OR EXISTS (
    SELECT 1 FROM public.eventflow_events e WHERE e.id = event_id AND e.organizer_id = public.eventflow_current_profile_id()
      AND (EXISTS (SELECT 1 FROM public.eventflow_event_registrations r WHERE r.event_id = e.id AND r.participant_id = recipient_id)
        OR EXISTS (SELECT 1 FROM public.eventflow_volunteer_tasks vt JOIN public.eventflow_volunteers v ON v.id = vt.volunteer_id
          WHERE vt.event_id = e.id AND v.profile_id = recipient_id))));
CREATE POLICY eventflow_notifications_update_self ON public.eventflow_notifications FOR UPDATE TO authenticated
  USING (recipient_id = public.eventflow_current_profile_id()) WITH CHECK (recipient_id = public.eventflow_current_profile_id());

ALTER TABLE public.eventflow_audit_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_audit_read ON public.eventflow_audit_logs FOR SELECT TO authenticated USING (public.eventflow_is_admin());
CREATE POLICY eventflow_audit_insert ON public.eventflow_audit_logs FOR INSERT TO authenticated
  WITH CHECK (actor_id = public.eventflow_current_profile_id() AND (
    public.eventflow_is_admin() OR (
      public.eventflow_current_role() IN ('organizer','volunteer')
      AND action IN ('event_created','event_updated','event_deleted','attendance_verified',
        'volunteer_task_assigned','volunteer_task_updated','announcement_created','certificate_issued')
    )
  ));

ALTER TABLE public.eventflow_saved_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_saved_self ON public.eventflow_saved_events FOR ALL TO authenticated
  USING (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member')
  WITH CHECK (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member');

ALTER TABLE public.eventflow_event_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_reminders_self ON public.eventflow_event_reminders FOR ALL TO authenticated
  USING (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member')
  WITH CHECK (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member');

ALTER TABLE public.eventflow_event_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_reports_read ON public.eventflow_event_reports FOR SELECT TO authenticated
  USING (reporter_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin());
CREATE POLICY eventflow_reports_insert ON public.eventflow_event_reports FOR INSERT TO authenticated
  WITH CHECK (reporter_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member' AND status = 'open');
CREATE POLICY eventflow_reports_update ON public.eventflow_event_reports FOR UPDATE TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());

ALTER TABLE public.eventflow_platform_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_settings_read ON public.eventflow_platform_settings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY eventflow_settings_admin ON public.eventflow_platform_settings FOR ALL TO authenticated
  USING (public.eventflow_is_admin()) WITH CHECK (public.eventflow_is_admin());

ALTER TABLE public.eventflow_event_feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY eventflow_feedback_read ON public.eventflow_event_feedback FOR SELECT TO authenticated
  USING (participant_id = public.eventflow_current_profile_id() OR public.eventflow_is_admin());
CREATE POLICY eventflow_feedback_insert ON public.eventflow_event_feedback FOR INSERT TO authenticated
  WITH CHECK (participant_id = public.eventflow_current_profile_id() AND public.eventflow_current_role() = 'member'
    AND EXISTS (SELECT 1 FROM public.eventflow_attendance a JOIN public.eventflow_event_registrations r ON r.id = a.registration_id
      WHERE r.event_id = public.eventflow_event_feedback.event_id AND r.participant_id = public.eventflow_current_profile_id()));

-- Updated-at triggers on tables that have an updated_at column.
DO $eventflow$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eventflow_profiles','eventflow_events','eventflow_event_registrations',
    'eventflow_event_schedules','eventflow_volunteers','eventflow_volunteer_tasks','eventflow_announcements',
    'eventflow_event_reports','eventflow_platform_settings'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_before_update', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_touch_updated_at', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.eventflow_touch_updated_at()',
      t || '_touch_updated_at', t);
  END LOOP;
END
$eventflow$;

-- Lock down table grants first, then grant only the operations used by the app.
REVOKE ALL ON TABLE public.eventflow_profiles, public.eventflow_event_categories, public.eventflow_events,
  public.eventflow_event_registrations, public.eventflow_event_schedules, public.eventflow_volunteers,
  public.eventflow_volunteer_tasks, public.eventflow_announcements, public.eventflow_attendance,
  public.eventflow_certificates, public.eventflow_notifications, public.eventflow_audit_logs,
  public.eventflow_saved_events, public.eventflow_event_reminders, public.eventflow_event_reports,
  public.eventflow_platform_settings, public.eventflow_event_feedback FROM PUBLIC, anon, authenticated;
GRANT INSERT (auth_uid, full_name, phone, student_id, department, course, year_semester,
  avatar_url, interests, notification_prefs) ON public.eventflow_profiles TO authenticated;
GRANT SELECT (id, full_name) ON public.eventflow_profiles TO anon;
GRANT SELECT (id, full_name, role, is_active, created_at) ON public.eventflow_profiles TO authenticated;
GRANT UPDATE (full_name, phone, student_id, department, course, year_semester, avatar_url, interests,
  notification_prefs, deactivation_requested) ON public.eventflow_profiles TO authenticated;
GRANT SELECT ON public.eventflow_event_categories, public.eventflow_events, public.eventflow_event_schedules,
  public.eventflow_announcements, public.eventflow_platform_settings TO anon, authenticated;
GRANT SELECT ON public.eventflow_event_feedback TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.eventflow_event_categories,
  public.eventflow_event_schedules, public.eventflow_announcements, public.eventflow_platform_settings TO authenticated;
GRANT INSERT (organizer_id, title, short_description, description, category_id, banner_url, venue,
  start_timestamp, end_timestamp, registration_deadline, capacity, fee, eligibility, status,
  is_featured, department, attendance_finalized) ON public.eventflow_events TO authenticated;
GRANT UPDATE (organizer_id, title, short_description, description, category_id, banner_url, venue,
  start_timestamp, end_timestamp, registration_deadline, capacity, fee, eligibility, status,
  is_featured, department, attendance_finalized) ON public.eventflow_events TO authenticated;
GRANT DELETE ON public.eventflow_events TO authenticated;
GRANT SELECT, DELETE ON public.eventflow_event_registrations TO authenticated;
GRANT INSERT (event_id, participant_id, status) ON public.eventflow_event_registrations TO authenticated;
GRANT UPDATE (status) ON public.eventflow_event_registrations TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.eventflow_volunteers,
  public.eventflow_attendance, public.eventflow_certificates, public.eventflow_audit_logs,
  public.eventflow_saved_events, public.eventflow_event_reminders, public.eventflow_event_reports TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.eventflow_volunteer_tasks TO authenticated;
GRANT UPDATE (status) ON public.eventflow_volunteer_tasks TO authenticated;
GRANT SELECT, INSERT ON public.eventflow_notifications TO authenticated;
GRANT UPDATE (is_read) ON public.eventflow_notifications TO authenticated;
GRANT SELECT, INSERT ON public.eventflow_event_feedback TO authenticated;

REVOKE ALL ON FUNCTION public.eventflow_current_profile_id(), public.eventflow_get_my_profile(),
  public.eventflow_current_role(), public.eventflow_is_admin(), public.eventflow_is_super_admin(),
  public.eventflow_get_registration_count(uuid), public.eventflow_validate_registration(),
  public.eventflow_decrement_registration_count(), public.eventflow_touch_updated_at(),
  public.eventflow_enforce_event_approval(), public.eventflow_set_attendance_verifier(),
  public.eventflow_set_audit_actor(), public.eventflow_bootstrap_super_admin(text),
  public.eventflow_set_profile_role(uuid, text), public.eventflow_set_profile_active(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.eventflow_current_profile_id(), public.eventflow_current_role(),
  public.eventflow_is_admin(), public.eventflow_is_super_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eventflow_get_my_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.eventflow_get_registration_count(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eventflow_set_profile_role(uuid, text),
  public.eventflow_set_profile_active(uuid, boolean) TO authenticated;

INSERT INTO public.eventflow_event_categories(name)
VALUES ('Technical'),('Cultural'),('Sports'),('Workshops'),('Hackathons'),('Conferences'),('Seminars'),('Other')
ON CONFLICT (name) DO NOTHING;
INSERT INTO public.eventflow_platform_settings(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- One-time designation after this migration is approved and applied:
-- Run as the trusted database owner in the Supabase SQL Editor, substituting only
-- the email you selected. This function is not executable by API roles. It accepts
-- only an already-confirmed Auth account with an existing EventFlow profile, and
-- refuses to run once any Super Admin exists:
-- SELECT public.eventflow_bootstrap_super_admin('your-chosen-email@example.com');
