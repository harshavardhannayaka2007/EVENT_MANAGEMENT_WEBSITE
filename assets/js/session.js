// assets/js/session.js – UI cache for current authenticated user (never trusted for authorization)
const CACHE_KEY = 'eventflow_current_user';
const PENDING_SIGNUP_EMAIL_KEY = 'eventflow_pending_signup_email';

export function getCachedUser() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  } catch {
    return null;
  }
}

export function setCachedUser(user) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(user));
  } catch {
    // The cache is only a UI convenience; authenticated state lives in Supabase.
  }
}

export function clearCachedUser() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // Storage can be unavailable in restricted browser contexts.
  }
}

export function setPendingSignupEmail(email) {
  try {
    sessionStorage.setItem(PENDING_SIGNUP_EMAIL_KEY, String(email || '').trim());
  } catch {
    // Email prefill is optional; it is never used as authenticated state.
  }
}

export function consumePendingSignupEmail() {
  try {
    const email = sessionStorage.getItem(PENDING_SIGNUP_EMAIL_KEY) || '';
    sessionStorage.removeItem(PENDING_SIGNUP_EMAIL_KEY);
    return email;
  } catch {
    return '';
  }
}

export function clearPendingSignupEmail() {
  try {
    sessionStorage.removeItem(PENDING_SIGNUP_EMAIL_KEY);
  } catch {
    // Session storage can be unavailable in restricted browser contexts.
  }
}
