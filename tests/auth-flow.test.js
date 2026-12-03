import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySignupResponse,
  getConfirmationCallbackState,
  getConfirmationResendErrorMessage,
  getLoginErrorMessage,
  getSignupErrorMessage,
  getSignupRedirectUrl,
  isAdminLoginRole,
} from '../assets/js/auth-flow.js';

test('local signup redirects use the allowlisted localhost origin', () => {
  assert.equal(
    getSignupRedirectUrl('http://127.0.0.1:5173', { development: true }),
    'http://localhost:5173/?eventflow_confirmation=complete'
  );
  assert.equal(
    getSignupRedirectUrl('http://localhost:5173', { development: true }),
    'http://localhost:5173/?eventflow_confirmation=complete'
  );
});

test('production signup redirects preserve the deployed EventFlow origin', () => {
  assert.equal(
    getSignupRedirectUrl('https://events.example.edu', { development: false }),
    'https://events.example.edu/?eventflow_confirmation=complete'
  );
});

test('signup response classification separates accepted confirmation, session and duplicate cases', () => {
  assert.equal(classifySignupResponse({ user: { email: 'new@example.test' }, session: null }), 'confirmation-pending');
  assert.equal(classifySignupResponse({ user: { email: 'new@example.test' }, session: { access_token: 'test' } }), 'authenticated');
  assert.equal(classifySignupResponse({ user: { identities: [] }, session: null }), 'existing-account');
  assert.equal(classifySignupResponse({ user: null, session: null }), 'missing-user');
});

test('confirmation callback routes session users to dashboard and sessionless users to login', () => {
  const callbackUrl = new URL('http://localhost:5173/?eventflow_confirmation=complete#access_token=test');
  assert.deepEqual(getConfirmationCallbackState(callbackUrl, { id: 'profile-1' }), {
    isCallback: true,
    status: 'confirmed-session',
    route: '#dashboard',
  });
  assert.deepEqual(getConfirmationCallbackState(callbackUrl, null), {
    isCallback: true,
    status: 'confirmed-login',
    route: '#login',
  });
});

test('invalid confirmation errors never display the success callback state', () => {
  const callbackUrl = new URL('http://localhost:5173/?eventflow_confirmation=complete#error=access_denied&error_description=expired');
  assert.deepEqual(getConfirmationCallbackState(callbackUrl, null), {
    isCallback: true,
    status: 'error',
    route: '#login',
  });
});

test('ordinary page refreshes do not force authenticated users to the dashboard', () => {
  const pageUrl = new URL('http://localhost:5173/#events');
  assert.deepEqual(getConfirmationCallbackState(pageUrl, { id: 'profile-1' }), {
    isCallback: false,
    status: null,
    route: null,
  });
});

test('profile setup errors are distinct from successful confirmation', () => {
  const callbackUrl = new URL('http://localhost:5173/?eventflow_confirmation=complete');
  assert.deepEqual(getConfirmationCallbackState(callbackUrl, { profileError: 'RLS denied profile insert' }), {
    isCallback: true,
    status: 'profile-error',
    route: '#login',
  });
});

test('signup errors explain duplicate, delivery and rate-limit outcomes', () => {
  assert.match(getSignupErrorMessage({ code: 'user_already_exists', status: 422 }), /log in or reset your password/i);
  assert.match(getSignupErrorMessage({ code: 'over_email_send_rate_limit', status: 429 }), /rate-limited/i);
  assert.match(getSignupErrorMessage({ message: 'Error sending confirmation email' }), /delivery error/i);
});

test('confirmation resend errors explain rate limits and provider delivery failures', () => {
  assert.match(getConfirmationResendErrorMessage({ code: 'over_email_send_rate_limit', status: 429 }), /wait before trying again/i);
  assert.match(getConfirmationResendErrorMessage({ message: 'Error sending confirmation email' }), /site administrator needs to check email delivery settings/i);
  assert.match(getConfirmationResendErrorMessage({ message: 'network unavailable' }), /could not request another confirmation email/i);
});

test('login maps unconfirmed email responses to a confirmation instruction', () => {
  assert.match(getLoginErrorMessage({ code: 'email_not_confirmed' }), /confirm your email/i);
});

test('admin login accepts only the assigned Admin and Super Admin roles', () => {
  assert.equal(isAdminLoginRole('admin'), true);
  assert.equal(isAdminLoginRole('super_admin'), true);
  assert.equal(isAdminLoginRole('member'), false);
  assert.equal(isAdminLoginRole('organizer'), false);
  assert.equal(isAdminLoginRole('volunteer'), false);
  assert.equal(isAdminLoginRole(undefined), false);
});
