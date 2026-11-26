// assets/js/api.js – Complete Supabase data layer using exact SQL schema column names
import { supabase } from './config.js';

// ----- Audit Logging -----
export async function logAudit(action, details = {}) {
  try {
    const { error } = await supabase.from('eventflow_audit_logs').insert({ action, details });
    if (error) console.warn('Audit log failed:', error.message);
  } catch (err) {
    console.warn('Audit log failed:', err?.message || err);
  }
}

// ----- Categories -----
export async function fetchCategories() {
  const { data, error } = await supabase
    .from('eventflow_event_categories')
    .select('id, name, created_at')
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function createCategory(name) {
  const { data, error } = await supabase
    .from('eventflow_event_categories')
    .insert({ name: name.trim() })
    .select()
    .single();
  if (error) throw error;
  await logAudit('category_created', { category_id: data.id, name: data.name });
  return data;
}

export async function deleteCategory(id) {
  const { error } = await supabase.from('eventflow_event_categories').delete().eq('id', id);
  if (error) throw error;
  await logAudit('category_deleted', { category_id: id });
}

// ----- Events -----
export async function fetchPublishedEvents({
  search = '',
  categoryId = '',
  department = '',
  dateFilter = '',
  timing = '',
  feeType = '',
  featuredOnly = false,
  sortBy = 'date',
} = {}) {
  let query = supabase
    .from('eventflow_events')
    .select('*, eventflow_event_categories(id, name), eventflow_profiles(id, full_name)')
    .eq('status', 'published');

  if (sortBy === 'recent') {
    query = query.order('created_at', { ascending: false });
  } else {
    query = query.order('start_timestamp', { ascending: true });
  }

  if (categoryId) query = query.eq('category_id', categoryId);
  if (department) query = query.ilike('department', `%${department}%`);
  if (featuredOnly) query = query.eq('is_featured', true);
  if (feeType === 'free') query = query.eq('fee', 0);
  if (feeType === 'paid') query = query.gt('fee', 0);
  if (search) query = query.or(`title.ilike.%${search}%,venue.ilike.%${search}%,short_description.ilike.%${search}%,department.ilike.%${search}%`);

  const nowIso = new Date().toISOString();
  if (dateFilter === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    query = query.gte('start_timestamp', start.toISOString()).lte('start_timestamp', end.toISOString());
  } else if (dateFilter === 'week') {
    const now = new Date();
    const weekEnd = new Date(now.getTime() + 7 * 86400000);
    query = query.gte('start_timestamp', now.toISOString()).lte('start_timestamp', weekEnd.toISOString());
  } else if (dateFilter === 'upcoming' || timing === 'upcoming') {
    query = query.gte('start_timestamp', nowIso);
  } else if (timing === 'ongoing') {
    query = query.lte('start_timestamp', nowIso).gte('end_timestamp', nowIso);
  } else if (timing === 'completed') {
    query = query.lt('end_timestamp', nowIso);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function fetchAllEventsAdmin() {
  const { data, error } = await supabase
    .from('eventflow_events')
    .select('*, eventflow_event_categories(id, name), eventflow_profiles(id, full_name)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchOrganizerEvents(organizerProfileId) {
  const { data, error } = await supabase
    .from('eventflow_events')
    .select('*, eventflow_event_categories(id, name)')
    .eq('organizer_id', organizerProfileId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchEventById(id) {
  const { data, error } = await supabase
    .from('eventflow_events')
    .select('*, eventflow_event_categories(id, name), eventflow_profiles(id, full_name)')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
}

export async function fetchEventRegistrationCount(eventId) {
  const { data, error } = await supabase.rpc('eventflow_get_registration_count', {
    p_event_id: eventId,
  });
  if (error) throw error;
  return data || 0;
}

export async function createEvent(payload) {
  const { data, error } = await supabase
    .from('eventflow_events')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  await logAudit('event_created', { event_id: data.id, title: data.title });
  return data;
}

export async function updateEvent(eventId, patches) {
  const { data, error } = await supabase
    .from('eventflow_events')
    .update(patches)
    .eq('id', eventId)
    .select()
    .single();
  if (error) throw error;
  await logAudit('event_updated', { event_id: eventId, patches });
  return data;
}

export async function deleteEvent(eventId) {
  const { error } = await supabase.from('eventflow_events').delete().eq('id', eventId);
  if (error) throw error;
  await logAudit('event_deleted', { event_id: eventId });
}

// ----- Event Schedules -----
export async function fetchSchedulesForEvent(eventId) {
  const { data, error } = await supabase
    .from('eventflow_event_schedules')
    .select('*')
    .eq('event_id', eventId)
    .order('start_timestamp', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function createSchedule(payload) {
  const { data, error } = await supabase
    .from('eventflow_event_schedules')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteSchedule(scheduleId) {
  const { error } = await supabase.from('eventflow_event_schedules').delete().eq('id', scheduleId);
  if (error) throw error;
}

// ----- Registrations -----
export async function registerForEvent(eventId, participantProfileId, { allowWaitlist = false } = {}) {
  const event = await fetchEventById(eventId);
  if (event.status !== 'published') {
    throw new Error('Registration is only open for published events.');
  }
  if (event.end_timestamp && new Date(event.end_timestamp) <= new Date()) {
    throw new Error('This event has already ended.');
  }
  if (event.registration_deadline && new Date(event.registration_deadline) < new Date()) {
    throw new Error('Registration deadline has passed.');
  }
  const activeCount = await fetchEventRegistrationCount(eventId);
  const isFull = event.capacity !== null && event.capacity !== undefined && activeCount >= event.capacity;
  if (isFull && !allowWaitlist) {
    throw new Error('This event has reached maximum capacity.');
  }

  // Check if user already has a registration row (active, waitlisted, or cancelled)
  const { data: existing, error: exErr } = await supabase
    .from('eventflow_event_registrations')
    .select('id, status, registration_token')
    .eq('event_id', eventId)
    .eq('participant_id', participantProfileId)
    .maybeSingle();
  if (exErr) throw exErr;
  if (existing && existing.status !== 'cancelled') {
    if (existing.status === 'registered') {
      throw new Error('You are already registered for this event.');
    }
    throw new Error('You are already on the waitlist for this event.');
  }

  const targetStatus = isFull && allowWaitlist ? 'waitlisted' : 'registered';
  const registrationQuery = supabase.from('eventflow_event_registrations');
  const { data, error } = existing
    ? await registrationQuery
        .update({ status: targetStatus })
        .eq('id', existing.id)
        .eq('status', 'cancelled')
        .select()
        .single()
    : await registrationQuery
        .insert({
          event_id: eventId,
          participant_id: participantProfileId,
          status: targetStatus,
        })
        .select()
        .single();
  if (error) throw error;

  await createNotification(
    participantProfileId,
    targetStatus === 'waitlisted' ? `Waitlisted: ${event.title}` : `Registration Confirmed: ${event.title}`,
    targetStatus === 'waitlisted'
      ? `You are on the waitlist for ${event.title}.`
      : `Your registration for ${event.title} is confirmed. Ticket token: ${data.registration_token}`,
    eventId
  );
  await logAudit(targetStatus === 'waitlisted' ? 'event_waitlisted' : 'event_registered', {
    event_id: eventId,
    registration_id: data.id,
  });
  return data;
}

export async function notifyEventParticipants(eventId, title, body) {
  try {
    const regs = await fetchEventRegistrations(eventId);
    const active = regs.filter((r) => r.status === 'registered' || r.status === 'waitlisted');
    for (const r of active) {
      await createNotification(r.participant_id, title, body, eventId);
    }
  } catch (err) {
    console.warn('Could not notify participants:', err?.message || err);
  }
}

export async function fetchRegistrationsByParticipant(participantProfileId) {
  const { data, error } = await supabase
    .from('eventflow_event_registrations')
    .select('*, eventflow_events(*, eventflow_event_categories(name)), eventflow_attendance(id, timestamp), eventflow_certificates(id, certificate_url, issued_at)')
    .eq('participant_id', participantProfileId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchRegistrationById(regId) {
  const { data, error } = await supabase
    .from('eventflow_event_registrations')
    .select('*, eventflow_events(*), eventflow_profiles(id, full_name)')
    .eq('id', regId)
    .single();
  if (error) throw error;
  return data;
}

export async function fetchEventRegistrations(eventId) {
  const { data, error } = await supabase
    .from('eventflow_event_registrations')
    .select('*, eventflow_profiles(id, full_name, role), eventflow_attendance(id, timestamp, verified_by), eventflow_certificates(id, issued_at)')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function cancelRegistration(regId) {
  const { data, error } = await supabase
    .from('eventflow_event_registrations')
    .update({ status: 'cancelled' })
    .eq('id', regId)
    .select()
    .single();
  if (error) throw error;
  await logAudit('registration_cancelled', { registration_id: regId });
  return data;
}

// ----- Attendance & QR Verification -----
export async function verifyAttendanceByToken(regToken) {
  const { data: reg, error: regErr } = await supabase
    .from('eventflow_event_registrations')
    .select('id, event_id, status, participant_id, eventflow_events(title), eventflow_profiles(full_name)')
    .eq('registration_token', regToken.trim())
    .maybeSingle();

  if (regErr) throw regErr;
  if (!reg) throw new Error('Invalid QR token or you are not authorized to verify this event.');
  if (reg.status !== 'registered') throw new Error('This registration has been cancelled.');

  const { data: existing, error: existErr } = await supabase
    .from('eventflow_attendance')
    .select('id, timestamp')
    .eq('registration_id', reg.id)
    .maybeSingle();
  if (existErr) throw existErr;
  if (existing) {
    throw new Error(`Attendance already marked at ${new Date(existing.timestamp).toLocaleString()}.`);
  }

  const { data: att, error: insErr } = await supabase
    .from('eventflow_attendance')
    .insert({ registration_id: reg.id })
    .select()
    .single();
  if (insErr) throw insErr;

  await logAudit('attendance_verified', { registration_id: reg.id, event_id: reg.event_id });
  return { attendance: att, registration: reg };
}

export async function fetchAttendanceForOrganizerEvents(organizerProfileId) {
  const { data, error } = await supabase
    .from('eventflow_attendance')
    .select('*, eventflow_event_registrations!inner(id, registration_token, event_id, eventflow_profiles(full_name), eventflow_events!inner(title, organizer_id))')
    .eq('eventflow_event_registrations.eventflow_events.organizer_id', organizerProfileId)
    .order('timestamp', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchVolunteerAttendanceActivity(profileId) {
  const { data, error } = await supabase
    .from('eventflow_attendance')
    .select('*, eventflow_event_registrations(id, registration_token, eventflow_profiles(full_name), eventflow_events(title))')
    .eq('verified_by', profileId)
    .order('timestamp', { ascending: false });
  if (error) throw error;
  return data || [];
}

// ----- Volunteers & Tasks -----
export async function fetchVolunteerProfiles() {
  const { data, error } = await supabase
    .from('eventflow_profiles')
    .select('id, full_name, role')
    .eq('role', 'volunteer')
    .eq('is_active', true)
    .order('full_name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function ensureVolunteerRecord(profileId) {
  const { data: existing, error: selErr } = await supabase
    .from('eventflow_volunteers')
    .select('id, profile_id')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (selErr) throw selErr;
  if (existing) return existing;

  const { data: created, error: insErr } = await supabase
    .from('eventflow_volunteers')
    .insert({ profile_id: profileId })
    .select()
    .single();
  if (insErr) throw insErr;
  return created;
}

export async function assignVolunteerTask({ eventId, volunteerProfileId, title, description, deadline }) {
  const vol = await ensureVolunteerRecord(volunteerProfileId);
  const { data, error } = await supabase
    .from('eventflow_volunteer_tasks')
    .insert({
      event_id: eventId,
      volunteer_id: vol.id,
      title,
      description,
      deadline: deadline || null,
      status: 'pending',
    })
    .select()
    .single();
  if (error) throw error;
  await createNotification(
    volunteerProfileId,
    `New Volunteer Task: ${title}`,
    `You have been assigned a task${deadline ? ` (due ${new Date(deadline).toLocaleString()})` : ''}.`,
    eventId
  );
  await logAudit('volunteer_task_assigned', { task_id: data.id, event_id: eventId, volunteer_id: vol.id });
  return data;
}

export async function fetchOrganizerTasks(eventId) {
  const { data, error } = await supabase
    .from('eventflow_volunteer_tasks')
    .select('*, eventflow_volunteers(id, profile_id, eventflow_profiles(full_name))')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchVolunteerTasks(profileId) {
  const { data: vol, error: volErr } = await supabase
    .from('eventflow_volunteers')
    .select('id')
    .eq('profile_id', profileId)
    .maybeSingle();
  if (volErr) throw volErr;
  if (!vol) return [];

  const { data, error } = await supabase
    .from('eventflow_volunteer_tasks')
    .select('*, eventflow_events(id, title, venue, start_timestamp)')
    .eq('volunteer_id', vol.id)
    .order('deadline', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function updateTaskStatus(taskId, newStatus) {
  const { data, error } = await supabase
    .from('eventflow_volunteer_tasks')
    .update({ status: newStatus })
    .eq('id', taskId)
    .select()
    .single();
  if (error) throw error;
  await logAudit('volunteer_task_updated', { task_id: taskId, status: newStatus });
  return data;
}

// ----- Announcements -----
export async function fetchAnnouncementsForEvent(eventId) {
  const { data, error } = await supabase
    .from('eventflow_announcements')
    .select('*, eventflow_profiles(full_name)')
    .eq('event_id', eventId)
    .order('published_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchPlatformAnnouncements() {
  const { data, error } = await supabase
    .from('eventflow_announcements')
    .select('*, eventflow_events(title), eventflow_profiles(full_name)')
    .order('published_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createAnnouncement(eventId, authorProfileId, title, body) {
  const { data, error } = await supabase
    .from('eventflow_announcements')
    .insert({
      event_id: eventId || null,
      author_id: authorProfileId,
      title,
      body,
      published_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw error;
  await logAudit('announcement_created', { announcement_id: data.id, event_id: eventId });
  return data;
}

export async function deleteAnnouncement(id) {
  const { error } = await supabase.from('eventflow_announcements').delete().eq('id', id);
  if (error) throw error;
}

// ----- Notifications -----
export async function fetchNotifications(profileId) {
  const { data, error } = await supabase
    .from('eventflow_notifications')
    .select('*')
    .eq('recipient_id', profileId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createNotification(recipientProfileId, title, body, eventId = null) {
  const { error } = await supabase.from('eventflow_notifications').insert({
    recipient_id: recipientProfileId,
    event_id: eventId,
    title,
    body,
    is_read: false,
  });
  if (error) console.warn('Notification insert skipped/failed:', error.message);
}

export async function markNotificationRead(notificationId) {
  const { error } = await supabase
    .from('eventflow_notifications')
    .update({ is_read: true })
    .eq('id', notificationId);
  if (error) throw error;
}

// ----- Certificates -----
export async function issueCertificate(registrationId, participantProfileId, eventTitle) {
  const { data: registration, error: registrationError } = await supabase
    .from('eventflow_event_registrations')
    .select('event_id')
    .eq('id', registrationId)
    .single();
  if (registrationError) throw registrationError;
  const certCode = `CERT-${registrationId.slice(0, 8).toUpperCase()}`;
  const { data, error } = await supabase
    .from('eventflow_certificates')
    .insert({
      registration_id: registrationId,
      certificate_url: certCode,
      issued_at: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw error;
  await createNotification(
    participantProfileId,
    `Certificate Issued: ${eventTitle}`,
    `Your participation certificate (${certCode}) is now available in your dashboard.`,
    registration.event_id
  );
  await logAudit('certificate_issued', { certificate_id: data.id, registration_id: registrationId });
  return data;
}

export async function fetchCertificates(profileId) {
  const { data, error } = await supabase
    .from('eventflow_certificates')
    .select('*, eventflow_event_registrations!inner(id, event_id, participant_id, registration_token, eventflow_events(title, start_timestamp, venue), eventflow_profiles(full_name))')
    .eq('eventflow_event_registrations.participant_id', profileId)
    .order('issued_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

// ----- Admin Management -----
export async function updateUserRole(profileId, newRole) {
  const { data, error } = await supabase.rpc('eventflow_set_profile_role', {
    p_profile_id: profileId,
    p_role: newRole,
  });
  if (error) throw error;
  await logAudit('user_role_updated', { target_profile_id: profileId, new_role: newRole });
  return data;
}

export async function fetchAuditLogsAdmin() {
  const { data, error } = await supabase
    .from('eventflow_audit_logs')
    .select('*, eventflow_profiles(full_name, role)')
    .order('performed_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

export async function fetchAllRegistrationsAdmin() {
  const { data, error } = await supabase
    .from('eventflow_event_registrations')
    .select('*, eventflow_events(id, title), eventflow_profiles(full_name), eventflow_attendance(id)')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

export async function fetchAdminOverviewCounts() {
  const roles = ['member', 'organizer', 'volunteer', 'admin', 'super_admin'];
  const results = await Promise.all([
    supabase.from('eventflow_profiles').select('id', { count: 'exact', head: true }),
    supabase.from('eventflow_events').select('id', { count: 'exact', head: true }),
    supabase.from('eventflow_event_registrations').select('id', { count: 'exact', head: true }),
    ...roles.map((role) => supabase.from('eventflow_profiles').select('id', { count: 'exact', head: true }).eq('role', role)),
  ]);
  const failed = results.find((result) => result.error);
  if (failed) throw failed.error;
  return {
    users: results[0].count || 0,
    events: results[1].count || 0,
    registrations: results[2].count || 0,
    roles: Object.fromEntries(roles.map((role, index) => [role, results[index + 3].count || 0])),
  };
}

// ----- Schema Missing Detection -----
export function isSchemaMissingError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('schema cache') ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

// ----- Profile Self Update -----
export async function updateOwnProfile(profileId, patches) {
  const payload = typeof patches === 'string' ? { full_name: patches.trim() } : patches;
  const { data, error } = await supabase
    .from('eventflow_profiles')
    .update(payload)
    .eq('id', profileId)
    .select('id, full_name, role, is_active, created_at')
    .single();
  if (error) throw error;
  await logAudit('profile_updated', { profile_id: profileId });
  return data;
}

export async function toggleUserActiveAdmin(profileId, isActive) {
  const { data, error } = await supabase.rpc('eventflow_set_profile_active', {
    p_profile_id: profileId,
    p_is_active: isActive,
  });
  if (error) throw error;
  await logAudit(isActive ? 'user_activated' : 'user_suspended', { target_profile_id: profileId });
  return data;
}

export async function fetchAllProfilesAdmin() {
  const { data, error } = await supabase
    .from('eventflow_profiles')
    .select('id, full_name, role, is_active, created_at')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

// ----- Platform Settings -----
export async function fetchPlatformSettings() {
  const { data, error } = await supabase
    .from('eventflow_platform_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();
  if (error) return { require_event_approval: false, allow_public_registration: true, support_email: 'campus-events@eventflow.edu' };
  return data || { require_event_approval: false, allow_public_registration: true, support_email: 'campus-events@eventflow.edu' };
}

export async function updatePlatformSettings(patches) {
  const { data, error } = await supabase
    .from('eventflow_platform_settings')
    .upsert({ id: 1, ...patches, updated_at: new Date().toISOString() })
    .select()
    .single();
  if (error) throw error;
  await logAudit('platform_settings_updated', patches);
  return data;
}

// ----- Feedback & Attendance Finalization -----
export async function finalizeEventAttendance(eventId) {
  const { data, error } = await supabase
    .from('eventflow_events')
    .update({ attendance_finalized: true, status: 'completed' })
    .eq('id', eventId)
    .select()
    .single();
  if (error) throw error;
  await logAudit('attendance_finalized', { event_id: eventId });
  return data;
}

export async function fetchEventFeedback(eventId) {
  const { data, error } = await supabase
    .from('eventflow_event_feedback')
    .select('*, eventflow_profiles(full_name)')
    .eq('event_id', eventId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function submitEventFeedback(eventId, participantId, rating, comment) {
  const { data, error } = await supabase
    .from('eventflow_event_feedback')
    .insert({
      event_id: eventId,
      participant_id: participantId,
      rating: parseInt(rating, 10),
      comment: comment.trim() || null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function fetchAllAttendanceAdmin() {
  const { data, error } = await supabase
    .from('eventflow_attendance')
    .select('*, eventflow_event_registrations(registration_token, eventflow_profiles(full_name), eventflow_events(title))')
    .order('timestamp', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

export async function fetchAllCertificatesAdmin() {
  const { data, error } = await supabase
    .from('eventflow_certificates')
    .select('*, eventflow_event_registrations(registration_token, eventflow_profiles(full_name), eventflow_events(title))')
    .order('issued_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

// ----- Saved / Bookmarked Events -----
export async function fetchSavedEvents(participantProfileId) {
  const { data, error } = await supabase
    .from('eventflow_saved_events')
    .select('*, eventflow_events(*, eventflow_event_categories(name))')
    .eq('participant_id', participantProfileId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function saveEvent(eventId, participantProfileId) {
  const { data, error } = await supabase
    .from('eventflow_saved_events')
    .upsert({ event_id: eventId, participant_id: participantProfileId }, { onConflict: 'event_id,participant_id' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function unsaveEvent(eventId, participantProfileId) {
  const { error } = await supabase
    .from('eventflow_saved_events')
    .delete()
    .eq('event_id', eventId)
    .eq('participant_id', participantProfileId);
  if (error) throw error;
}

// ----- Event Reminders -----
export async function fetchReminders(participantProfileId) {
  const { data, error } = await supabase
    .from('eventflow_event_reminders')
    .select('*, eventflow_events(id, title, start_timestamp, venue)')
    .eq('participant_id', participantProfileId)
    .order('remind_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function upsertReminder(eventId, participantProfileId, remindAtIso, note = '') {
  const { data, error } = await supabase
    .from('eventflow_event_reminders')
    .upsert(
      {
        event_id: eventId,
        participant_id: participantProfileId,
        remind_at: remindAtIso,
        note: note.trim() || null,
        is_sent: false,
      },
      { onConflict: 'event_id,participant_id' }
    )
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteReminder(reminderId) {
  const { error } = await supabase.from('eventflow_event_reminders').delete().eq('id', reminderId);
  if (error) throw error;
}

export async function syncDueRemindersToNotifications(participantProfileId) {
  try {
    const reminders = await fetchReminders(participantProfileId);
    const now = new Date();
    const due = reminders.filter((r) => !r.is_sent && new Date(r.remind_at) <= now);
    for (const r of due) {
      await supabase
        .from('eventflow_event_reminders')
        .update({ is_sent: true })
        .eq('id', r.id);
    }
    return due;
  } catch {
    return [];
  }
}

// ----- Event Reports / Flags -----
export async function reportEvent(eventId, reporterProfileId, reason, details = '') {
  const { data, error } = await supabase
    .from('eventflow_event_reports')
    .insert({
      event_id: eventId,
      reporter_id: reporterProfileId,
      reason: reason.trim(),
      details: details.trim() || null,
      status: 'open',
    })
    .select()
    .single();
  if (error) throw error;
  await logAudit('event_reported', { event_id: eventId, report_id: data.id, reason });
  return data;
}

export async function fetchEventReportsAdmin() {
  const { data, error } = await supabase
    .from('eventflow_event_reports')
    .select('*, eventflow_events(id, title, status), eventflow_profiles(full_name)')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function updateReportStatusAdmin(reportId, status) {
  const { data, error } = await supabase
    .from('eventflow_event_reports')
    .update({ status })
    .eq('id', reportId)
    .select()
    .single();
  if (error) throw error;
  await logAudit('report_status_updated', { report_id: reportId, status });
  return data;
}
