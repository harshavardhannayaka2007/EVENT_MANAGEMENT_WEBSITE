# EventFlow database operations

## Applied schema

`migrations/20261125000100_eventflow_authoritative.sql` is the authoritative schema for the current application API. It has been applied and verified in Supabase. The verified EventFlow state contains 17 RLS-enabled tables, 15 functions, 15 enabled triggers and 43 RLS policies. The two `001_` SQL files are historical drafts and must not be applied.

The schema consists of EventFlow profiles, categories, events, registrations, schedules, volunteers, volunteer tasks, announcements, attendance, certificates, notifications, audit logs, saved events, reminders, reports, platform settings and feedback. It also defines EventFlow helper and authorization functions, registration/capacity logic, timestamp and audit triggers, and RLS policies. The migration is scoped to explicitly named `eventflow_` objects. Do not modify Jataka Matrimony objects or data, shared Supabase Auth configuration, or Storage.

The read-only `eventflow_readonly_inventory.sql` script can be used for future EventFlow catalog inspection. Its queries filter to EventFlow-prefixed objects and do not change database state.

## One-time initial Super Admin designation

The initial Super Admin has not yet been designated. Have the chosen person register normally through EventFlow as a Member and confirm their email. Then, as the trusted database owner in Supabase SQL Editor, replace the placeholder below with that exact email and run it once:

```sql
SELECT public.eventflow_bootstrap_super_admin('chosen-email@example.com');
```

The function accepts only a confirmed Auth account with an active EventFlow profile, refuses if a Super Admin already exists, and is revoked from `anon`, `authenticated`, and `service_role`. Run it only from the trusted database-owner context. Never put a service-role key in browser code or share it in the application.

## Verification boundary

The migration application and object counts were verified in Supabase as reported by the project owner. Local build and tests do not verify signup, login, session restoration, bootstrap, RLS behavior, event CRUD or registration capacity. Those flows require dedicated live application tests with authorized accounts. This repository does not use Supabase Storage for images.
