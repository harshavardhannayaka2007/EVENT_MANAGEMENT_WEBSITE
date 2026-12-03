export function getSignupRedirectUrl(origin, { development = false } = {}) {
  const redirect = new URL('/', origin);
  if (development && redirect.hostname === '127.0.0.1') {
    redirect.hostname = 'localhost';
  }
  redirect.searchParams.set('eventflow_confirmation', 'complete');
  return redirect.href;
}

export function classifySignupResponse(data) {
  const user = data?.user;
  if (!user) return 'missing-user';
  if (Array.isArray(user.identities) && user.identities.length === 0) return 'existing-account';
  if (data.session) return 'authenticated';
  if (user.email_confirmed_at || user.confirmed_at) return 'existing-account';
  return 'confirmation-pending';
}

export function getConfirmationCallbackState(url, user = null) {
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  const authError =
    url.searchParams.get('error_description') ||
    url.searchParams.get('error_code') ||
    url.searchParams.get('error') ||
    hashParams.get('error_description') ||
    hashParams.get('error_code') ||
    hashParams.get('error');
  const isConfirmation = url.searchParams.get('eventflow_confirmation') === 'complete';

  if (authError) {
    return { isCallback: true, status: 'error', route: user?.id ? '#dashboard' : '#login' };
  }
  if (!isConfirmation) return { isCallback: false, status: null, route: null };
  if (user?.profileError) return { isCallback: true, status: 'profile-error', route: '#login' };
  if (user?.pendingConfirmation) return { isCallback: true, status: 'unconfirmed-session', route: '#login' };
  if (user?.id) return { isCallback: true, status: 'confirmed-session', route: '#dashboard' };
  return { isCallback: true, status: 'confirmed-login', route: '#login' };
}

export function getSignupErrorMessage(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const status = Number(error?.status) || 0;
  const details = [code, status ? `HTTP ${status}` : ''].filter(Boolean).join(', ');
  const suffix = details ? ` (${details})` : '';
  const providerMessage = String(error?.message || '').trim();

  if (code === 'over_email_send_rate_limit' || status === 429 || /email rate limit/i.test(providerMessage)) {
    return `Supabase rate-limited signup or confirmation email delivery${suffix}. Wait before trying again.`;
  }
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered|already exists/i.test(providerMessage)) {
    return `Supabase could not create a new account for this address${suffix}. If you already registered, log in or reset your password.`;
  }
  if (code === 'email_address_not_authorized') {
    return `Supabase did not accept this address for signup or email delivery${suffix}.`;
  }
  if (/error sending confirmation email|smtp|email delivery/i.test(providerMessage)) {
    return `Supabase returned a confirmation email delivery error${suffix}. The account or email request may be incomplete; do not repeatedly submit the form.`;
  }
  if (code === 'weak_password' || /password.*(weak|short|characters)/i.test(providerMessage)) {
    return `Supabase rejected the password${suffix}. Choose a stronger password and try again.`;
  }

  return `Supabase did not complete the signup request${suffix}${providerMessage ? `: ${providerMessage}` : '.'}`;
}

export function getConfirmationResendErrorMessage(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const status = Number(error?.status) || 0;
  if (code === 'over_email_send_rate_limit' || status === 429 || /email rate limit/i.test(String(error?.message || ''))) {
    return 'Too many confirmation emails have been requested. Wait before trying again.';
  }
  if (/error sending confirmation email|smtp|email delivery/i.test(String(error?.message || ''))) {
    return 'Supabase could not queue the confirmation email. The site administrator needs to check email delivery settings.';
  }
  return 'We could not request another confirmation email. Check the address and try again later. If it continues, contact the site administrator.';
}

export function getLoginErrorMessage(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const message = String(error?.message || '').trim();
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'Please confirm your email address before logging in.';
  }
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'Email or password is incorrect. Check the details and try again.';
  }
  if (Number(error?.status) === 429) return 'Too many login attempts. Wait a moment and try again.';
  return message || 'The login request could not be completed.';
}

export function isAdminLoginRole(role) {
  return role === 'admin' || role === 'super_admin';
}
