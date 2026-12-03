// assets/js/auth.js – Supabase Auth & Profile Identity
import { supabase } from './config.js';
import { classifySignupResponse, getSignupRedirectUrl } from './auth-flow.js';
import { setCachedUser, clearCachedUser, clearPendingSignupEmail } from './session.js';

export async function fetchProfileByAuthUid(authUid) {
  const { data, error } = await supabase.rpc('eventflow_get_my_profile');

  if (error) throw error;
  const profile = Array.isArray(data) ? data[0] : data;
  return profile?.auth_uid === authUid ? profile : null;
}

export async function ensureProfileForSessionUser(authUser, extraMeta = {}) {
  const existing = await fetchProfileByAuthUid(authUser.id);
  if (existing) return existing;

  const meta = { ...(authUser.user_metadata || {}), ...extraMeta };
  const fullName =
    meta.full_name ||
    (authUser.email ? authUser.email.split('@')[0] : 'Participant');

  const { error: insErr } = await supabase
    .from('eventflow_profiles')
    .insert({
      auth_uid: authUser.id,
      full_name: fullName,
      phone: meta.phone || null,
      student_id: meta.student_id || null,
      department: meta.department || null,
      course: meta.course || null,
      year_semester: meta.year_semester || null,
      avatar_url: meta.avatar_url || null,
      interests: meta.interests || null,
    });

  if (insErr) {
    if (insErr.code === '23505') {
      const createdByConcurrentSession = await fetchProfileByAuthUid(authUser.id);
      if (createdByConcurrentSession) return createdByConcurrentSession;
    }
    throw new Error(
      `Profile record is missing and could not be created (${insErr.message}). Please verify database migrations.`
    );
  }
  return fetchProfileByAuthUid(authUser.id);
}

function mapUserObject(authUser, profile) {
  return {
    id: profile.id,
    auth_uid: authUser.id,
    full_name: profile.full_name || authUser.email,
    email: authUser.email,
    role: profile.role,
    phone: profile.phone || '',
    student_id: profile.student_id || '',
    department: profile.department || '',
    course: profile.course || '',
    year_semester: profile.year_semester || '',
    avatar_url: profile.avatar_url || '',
    interests: profile.interests || '',
    notification_prefs: profile.notification_prefs || { email: true, in_app: true, reminders: true },
    is_active: profile.is_active !== false,
    deactivation_requested: Boolean(profile.deactivation_requested),
  };
}

export async function restoreSession() {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session || !session.user) {
    clearCachedUser();
    return null;
  }

  const confirmed = Boolean(session.user.email_confirmed_at || session.user.confirmed_at);
  if (!confirmed) {
    clearCachedUser();
    return { pendingConfirmation: true, email: session.user.email };
  }

  let profile;
  try {
    profile = await ensureProfileForSessionUser(session.user);
  } catch (err) {
    clearCachedUser();
    return { profileError: err.message };
  }

  if (profile.is_active === false) {
    await supabase.auth.signOut();
    clearCachedUser();
    return { profileError: 'Your account has been suspended or deactivated by an administrator.' };
  }

  const user = mapUserObject(session.user, profile);
  clearPendingSignupEmail();
  setCachedUser(user);
  return user;
}

export async function verifyAuthorizedUser(allowedRoles = null) {
  const result = await restoreSession();
  if (!result || result.pendingConfirmation || result.profileError) {
    return {
      ok: false,
      reason:
        result?.profileError ||
        (result?.pendingConfirmation ? 'Email confirmation pending.' : 'Not authenticated.'),
      result,
    };
  }
  if (allowedRoles && !allowedRoles.includes(result.role)) {
    return {
      ok: false,
      reason: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      result,
    };
  }
  return { ok: true, user: result };
}

export async function login(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data?.user || !data?.session) throw new Error('Login did not return an authenticated user session.');

  const confirmed = Boolean(data.user.email_confirmed_at || data.user.confirmed_at);
  if (!confirmed) {
    await supabase.auth.signOut();
    clearCachedUser();
    return { pendingConfirmation: true, email: data.user.email };
  }

  const profile = await ensureProfileForSessionUser(data.user);
  if (profile.is_active === false) {
    await supabase.auth.signOut();
    clearCachedUser();
    throw new Error('Your account has been suspended or deactivated. Please contact support.');
  }

  const user = mapUserObject(data.user, profile);
  clearPendingSignupEmail();
  setCachedUser(user);
  return user;
}

export async function register({
  name,
  email,
  password,
  phone = '',
  studentId = '',
  department = '',
  course = '',
  yearSemester = '',
  avatarUrl = '',
  interests = '',
}) {
  const userMeta = {
    full_name: name,
    phone: phone || null,
    student_id: studentId || null,
    department: department || null,
    course: course || null,
    year_semester: yearSemester || null,
    avatar_url: avatarUrl || null,
    interests: interests || null,
  };

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: userMeta,
      // Keep the callback on the EventFlow origin and outside the hash router.
      // Supabase may use the URL fragment for its confirmation tokens.
      emailRedirectTo: getSignupRedirectUrl(window.location.origin, { development: import.meta.env.DEV }),
    },
  });
  if (error) throw error;

  const signupStatus = classifySignupResponse(data);
  if (signupStatus === 'missing-user') {
    throw new Error('Supabase returned no account after accepting the signup request.');
  }
  if (signupStatus === 'existing-account') {
    return { existingAccount: true, email };
  }
  if (signupStatus === 'confirmation-pending') {
    clearCachedUser();
    return {
      pendingConfirmation: true,
      email,
    };
  }

  const profile = await ensureProfileForSessionUser(data.user, userMeta);
  const user = mapUserObject(data.user, profile);
  setCachedUser(user);
  return user;
}

export async function resendSignupConfirmation(email) {
  const normalizedEmail = String(email || '').trim();
  if (!normalizedEmail) throw new Error('Enter the email address used to create your account.');

  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: normalizedEmail,
    options: {
      emailRedirectTo: getSignupRedirectUrl(window.location.origin, { development: import.meta.env.DEV }),
    },
  });
  if (error) throw error;
  return { accepted: true, email: normalizedEmail };
}

export async function sendPasswordReset(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/#reset-password`,
  });
  if (error) throw error;
}

export async function updatePassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function logout() {
  const { error } = await supabase.auth.signOut();
  clearCachedUser();
  clearPendingSignupEmail();
  if (error) throw error;
}

export function initAuthListener(onAuthEvent) {
  return supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') {
      clearCachedUser();
    }
    if (onAuthEvent) onAuthEvent(event, session);
  });
}
