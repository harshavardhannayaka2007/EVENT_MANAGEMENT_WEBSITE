import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const entry = path.join(root, 'src', 'main.js');

test('index.html loads the canonical Vite entry point', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const entries = [...html.matchAll(/<script\b[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>/gi)];

  assert.equal(entries.length, 1, 'expected exactly one module entry in index.html');
  assert.equal(entries[0][1], '/src/main.js');
  await access(entry);
});

test('all relative JavaScript imports from the entry point resolve', async () => {
  const pending = [entry];
  const visited = new Set();
  const importPattern = /\bfrom\s*["']([^"']+)["']|^\s*import\s*["']([^"']+)["']/gm;

  while (pending.length) {
    const current = pending.pop();
    if (visited.has(current)) continue;
    visited.add(current);

    const source = await readFile(current, 'utf8');
    for (const match of source.matchAll(importPattern)) {
      const specifier = match[1] || match[2];
      if (!specifier.startsWith('.')) continue;

      const dependency = path.resolve(path.dirname(current), specifier);
      await access(dependency);
      if (dependency.endsWith('.js')) pending.push(dependency);
    }
  }
});

test('the HTML stylesheet reference resolves', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const match = html.match(/<link\b[^>]*href=["']([^"']+\.css)["']/i);
  assert.ok(match, 'expected a stylesheet link in index.html');
  await access(path.resolve(root, match[1]));
});

test('role changes use privileged database RPCs, not direct profile updates', async () => {
  const api = await readFile(path.join(root, 'assets', 'js', 'api.js'), 'utf8');
  const auth = await readFile(path.join(root, 'assets', 'js', 'auth.js'), 'utf8');

  assert.match(api, /rpc\('eventflow_set_profile_role'/);
  assert.match(api, /rpc\('eventflow_set_profile_active'/);
  assert.doesNotMatch(api, /from\('eventflow_profiles'\)[\s\S]{0,100}\.update\(\{\s*role\s*:/);
  assert.match(auth, /rpc\('eventflow_get_my_profile'/);
  const migration = await readFile(path.join(root, 'database', 'migrations', '20261125000100_eventflow_authoritative.sql'), 'utf8');
  assert.match(migration, /role text NOT NULL DEFAULT 'member'/);
  assert.match(migration, /role = 'member' WHERE role = 'participant'/);
});

test('authoritative SQL stays EventFlow-scoped and guards privileged roles', async () => {
  const migrationPath = path.join(root, 'database', 'migrations', '20261125000100_eventflow_authoritative.sql');
  const sql = await readFile(migrationPath, 'utf8');
  const createdTables = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
  const policyNames = [...sql.matchAll(/CREATE POLICY\s+([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
  const functionNames = [...sql.matchAll(/CREATE OR REPLACE FUNCTION\s+(?:public\.)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
  const indexNames = [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS\s+([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
  const triggerNames = [...sql.matchAll(/CREATE TRIGGER\s+([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);
  const alteredTables = [...sql.matchAll(/ALTER TABLE\s+(?:public\.)?([a-zA-Z0-9_]+)/gi)].map((m) => m[1]);

  assert.equal(createdTables.length, 17);
  assert.ok(createdTables.every((name) => name.startsWith('eventflow_')));
  assert.ok(policyNames.every((name) => name.startsWith('eventflow_')));
  assert.ok(functionNames.every((name) => name.startsWith('eventflow_')));
  assert.ok(indexNames.every((name) => name.startsWith('eventflow_')));
  assert.ok(triggerNames.every((name) => name.startsWith('eventflow_')));
  assert.ok(alteredTables.every((name) => name.startsWith('eventflow_')));
  const sqlWithoutComments = sql.replace(/^\s*--.*$/gm, '');
  assert.doesNotMatch(sqlWithoutComments, /\bCREATE\s+EXTENSION\b|\bDROP\s+SCHEMA\b|\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /CREATE POLICY[^;]*FOR UPDATE OF/i);
  assert.match(sql, /eventflow_bootstrap_super_admin/);
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*eventflow_bootstrap_super_admin\(text\)[\s\S]*FROM PUBLIC, anon, authenticated, service_role/i);
  assert.match(sql, /p_role NOT IN \('member','organizer','volunteer','admin'\)/);
  assert.match(sql, /Only the Super Admin can authorize or revoke Admins/);
});

test('read-only inventory script contains only SELECT statements', async () => {
  const inventory = await readFile(path.join(root, 'database', 'eventflow_readonly_inventory.sql'), 'utf8');
  const statements = inventory.replace(/^\s*--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  assert.ok(statements.length > 0);
  assert.ok(statements.every((statement) => /^SELECT\b/i.test(statement)));
  assert.match(inventory, /left\(c\.relname, 10\) = 'eventflow_'/);
});

test('Stage 2 security fixes are reflected in the migration and API', async () => {
  const migration = await readFile(path.join(root, 'database', 'migrations', '20261125000100_eventflow_authoritative.sql'), 'utf8');
  const api = await readFile(path.join(root, 'assets', 'js', 'api.js'), 'utf8');

  assert.match(migration, /eventflow_single_super_admin_idx[\s\S]*?WHERE role = 'super_admin'/);
  assert.match(migration, /pg_advisory_xact_lock\(1163283526, 1\)/);
  assert.match(migration, /ev\.end_timestamp IS NOT NULL AND ev\.end_timestamp <= now\(\)/);
  assert.match(migration, /ev\.capacity IS NULL OR ev\.registered_count < ev\.capacity/);
  assert.match(migration, /OLD\.status = 'registered' AND NEW\.status = 'waitlisted'/);
  assert.match(migration, /CREATE TRIGGER eventflow_event_approval_guard/);
  assert.match(migration, /WITH CHECK \(actor_id = public\.eventflow_current_profile_id\(\) AND \([\s\S]*public\.eventflow_is_admin\(\)/);
  assert.match(migration, /CREATE POLICY eventflow_feedback_read ON public\.eventflow_event_feedback FOR SELECT TO authenticated/);
  assert.doesNotMatch(migration, /GRANT SELECT ON[^;]*eventflow_event_feedback[^;]*TO anon/i);
  assert.match(migration, /FROM PUBLIC, anon, authenticated, service_role/);

  assert.match(api, /event\.end_timestamp && new Date\(event\.end_timestamp\) <= new Date\(\)/);
  assert.match(api, /\.update\(\{ status: targetStatus \}\)[\s\S]*?\.eq\('status', 'cancelled'\)/);
  assert.doesNotMatch(api, /fetchOwnAuditLogs/);
});

test('public signup passes member details through the Auth registration contract', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const auth = await readFile(path.join(root, 'assets', 'js', 'auth.js'), 'utf8');

  assert.match(app, /register\(\{\s*name,\s*email,\s*password\s*\}\)/);
  assert.match(auth, /supabase\.auth\.signUp\(/);
  assert.doesNotMatch(app, /role\s*:\s*['"](?:admin|super_admin)['"]/);
});

test('signup confirmation returns to the EventFlow origin and routes authenticated sessions', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const auth = await readFile(path.join(root, 'assets', 'js', 'auth.js'), 'utf8');
  const flow = await readFile(path.join(root, 'assets', 'js', 'auth-flow.js'), 'utf8');
  const config = await readFile(path.join(root, 'assets', 'js', 'config.js'), 'utf8');

  assert.match(auth, /emailRedirectTo:\s*getSignupRedirectUrl\(window\.location\.origin/);
  assert.match(flow, /redirect\.hostname === '127\.0\.0\.1'[\s\S]*?redirect\.hostname = 'localhost'/);
  assert.match(config, /detectSessionInUrl:\s*true/);
  assert.match(app, /event === 'SIGNED_IN'[\s\S]*?location\.hash = '#dashboard'/);
  assert.match(app, /getConfirmationCallbackState\(url, user\)/);
  assert.match(app, /function replaceInitialHashRoute\(route\)[\s\S]*?window\.history\.replaceState/);
  assert.doesNotMatch(app, /if \(callbackState\.route\) location\.hash/);
  assert.match(flow, /hashParams\.get\('error_description'\)/);
  assert.match(app, /Email confirmed successfully/);
  assert.match(app, /cleanUrl\.searchParams\.delete\(key\)/);
  assert.match(app, /invalid or expired/i);
});

test('signup status distinguishes accepted requests from email delivery and rate-limit errors', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const flow = await readFile(path.join(root, 'assets', 'js', 'auth-flow.js'), 'utf8');

  assert.match(app, /getSignupErrorMessage\(err\)/);
  assert.match(flow, /over_email_send_rate_limit/);
  assert.match(flow, /email_address_not_authorized/);
  assert.match(flow, /confirmation email delivery error/);
  assert.match(app, /Your signup is waiting for email confirmation/);
  assert.match(app, /EventFlow cannot verify delivery to your inbox/i);
  assert.match(app, /id="resend-signup-confirmation"/);
  assert.match(app, /'#resend-confirmation': renderResendConfirmation/);
  assert.match(app, /resend-confirmation-link/);
  assert.match(app, /await resendSignupConfirmation\(email\)/);
  assert.doesNotMatch(app, /<strong>Confirmation email sent to/);
});

test('signup confirmation resend uses Supabase signup resend and EventFlow callback', async () => {
  const auth = await readFile(path.join(root, 'assets', 'js', 'auth.js'), 'utf8');
  assert.match(auth, /supabase\.auth\.resend\([\s\S]*?type: 'signup'[\s\S]*?emailRedirectTo: getSignupRedirectUrl\(/);
});

test('login separates general and admin panels while sharing Supabase authentication', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const flow = await readFile(path.join(root, 'assets', 'js', 'auth-flow.js'), 'utf8');

  assert.match(app, /id="general-login-panel"/);
  assert.match(app, /id="admin-login-panel"/);
  assert.match(app, /id="admin-login-form"/);
  assert.match(app, /const res = await login\(email, password\)/);
  assert.match(app, /adminOnly && !isAdminLoginRole\(res\.role\)/);
  assert.match(app, /await logout\(\)/);
  assert.match(app, /This account does not have an Admin or Super Admin role/);
  assert.match(app, /event === 'SIGNED_IN' && !adminLoginInProgress/);
  assert.match(flow, /role === 'admin' \|\| role === 'super_admin'/);
});

test('member account creation stays separate and explains email confirmation', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');

  assert.match(app, /Create Member Account/);
  assert.match(app, /When email confirmation is enabled, confirm your address before logging in/);
  assert.match(app, /href="#login">Already have an account\? Login/);
  assert.match(app, /register\(\{ name, email, password \}\)/);
  assert.doesNotMatch(app, /register\(\{[^}]*role\s*:/);
});

test('public event views do not use stale cached identity or demo event records', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');

  assert.doesNotMatch(app, /getCachedUser|SAMPLE_PREVIEW_EVENTS|Sample Event Previews/);
  assert.match(app, /async function renderLanding\(\)\s*\{\s*const sessionUser = await restoreSession\(\)/);
  assert.match(app, /async function renderEventsDirectory\(\)\s*\{\s*const sessionUser = await restoreSession\(\)/);
  assert.match(app, /validUser\.role !== 'member'/);
  assert.match(app, /existingReg\?\.status === 'cancelled' \? 'Register Again'/);
});

test('SPA route changes reset the scroll position before rendering', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  assert.match(app, /async function router\(\)\s*\{\s*await stopQrScanner\(\);\s*window\.scrollTo\(0, 0\);/);
});

test('role dashboards use actual role-scoped data for analytics and show empty states', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const api = await readFile(path.join(root, 'assets', 'js', 'api.js'), 'utf8');

  assert.match(app, /function mountAnalyticsChart\(/);
  assert.match(app, /Not enough activity yet/);
  assert.match(app, /fetchRegistrationsByParticipant\(user\.id\)/);
  assert.match(app, /fetchVolunteerTasks\(user\.id\)/);
  assert.match(app, /fetchVolunteerAttendanceActivity\(user\.id\)/);
  assert.match(app, /fetchOrganizerEvents\(user\.id\)/);
  assert.match(app, /fetchAttendanceForOrganizerEvents\(user\.id\)/);
  assert.match(app, /fetchAllProfilesAdmin\(\)/);
  assert.match(app, /fetchAllAttendanceAdmin\(\)/);
  assert.match(app, /admin-role-distribution/);
  assert.match(app, /org-volunteer-tasks/);
  assert.match(app, /member-status/);
  assert.match(app, /vol-task-status-chart/);
  assert.match(api, /export async function fetchAdminOverviewCounts\(\)/);
  assert.match(api, /from\('eventflow_profiles'\)\.select\('id', \{ count: 'exact', head: true \}\)/);
  assert.match(api, /from\('eventflow_events'\)\.select\('id', \{ count: 'exact', head: true \}\)/);
  assert.match(api, /from\('eventflow_event_registrations'\)\.select\('id', \{ count: 'exact', head: true \}\)/);
});

test('dashboard guidance and event attendance cues are role-aware and responsive', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const css = await readFile(path.join(root, 'assets', 'css', 'style.css'), 'utf8');

  assert.match(app, /function roleGuidance\(title\)/);
  assert.match(app, /This account can browse event details/);
  assert.match(app, /Use QR Check-In only for events assigned to you/);
  assert.match(app, /Your registration is active\. Show your QR ticket at check-in/);
  assert.match(app, /ef-seat-progress/);
  assert.match(css, /\.ef-welcome-card/);
  assert.match(css, /\.ef-chart-grid/);
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
});

test('feature-heavy libraries load only at their feature entry points', async () => {
  const app = await readFile(path.join(root, 'assets', 'js', 'app.js'), 'utf8');
  const api = await readFile(path.join(root, 'assets', 'js', 'api.js'), 'utf8');

  assert.doesNotMatch(app, /^import .* from ['"](?:chart\.js\/auto|html5-qrcode|qrcode)['"]/m);
  assert.match(app, /await import\('chart\.js\/auto'\)/);
  assert.match(app, /await import\('html5-qrcode'\)/);
  assert.match(app, /await import\('qrcode'\)/);
  assert.match(app, /matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)/);
  assert.match(app, /addEventListener\('change', updateChartsForMotionPreference\)/);
  assert.match(app, /chart\.update\(event\.matches \? 'none' : 'default'\)/);
  assert.match(api, /select\('\*, eventflow_events\(id, title\), eventflow_profiles\(full_name\), eventflow_attendance\(id\)'\)/);
});
