-- Read-only inventory for the shared Supabase project.
-- Every application-object result is filtered to the exact eventflow_ prefix.
-- This file contains SELECT statements only; it makes no database changes.

-- Tables, views, and materialized views.
SELECT n.nspname AS schema_name, c.relname AS object_name, c.relkind AS object_kind,
       c.relrowsecurity AS row_security_enabled, c.relforcerowsecurity AS row_security_forced
FROM pg_class AS c
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND left(c.relname, 10) = 'eventflow_'
  AND c.relkind IN ('r','p','v','m','f')
ORDER BY c.relname;

-- Existing columns and nullability.
SELECT table_name, ordinal_position, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND left(table_name, 10) = 'eventflow_'
ORDER BY table_name, ordinal_position;

-- Primary keys, unique constraints, foreign keys, and check constraints.
SELECT c.relname AS table_name, con.conname AS constraint_name,
       con.contype AS constraint_type, pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint AS con
JOIN pg_class AS c ON c.oid = con.conrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND left(c.relname, 10) = 'eventflow_'
ORDER BY c.relname, con.conname;

-- Index definitions.
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND left(tablename, 10) = 'eventflow_'
ORDER BY tablename, indexname;

-- RLS policies (including policies with names that are not prefixed).
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND left(tablename, 10) = 'eventflow_'
ORDER BY tablename, policyname;

-- Triggers and the functions they call.
SELECT c.relname AS table_name, t.tgname AS trigger_name,
       p.proname AS function_name, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger AS t
JOIN pg_class AS c ON c.oid = t.tgrelid
JOIN pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_proc AS p ON p.oid = t.tgfoid
WHERE n.nspname = 'public' AND left(c.relname, 10) = 'eventflow_' AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;

-- Public-schema functions with an exact EventFlow name prefix.
SELECT p.proname AS function_name, pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_function_result(p.oid) AS result_type, p.prosecdef AS security_definer,
       p.proconfig AS function_settings, pg_get_userbyid(p.proowner) AS owner
FROM pg_proc AS p
JOIN pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND left(p.proname, 10) = 'eventflow_'
ORDER BY p.proname, arguments;

-- Direct table grants for EventFlow objects.
SELECT table_name, grantee, privilege_type, is_grantable
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND left(table_name, 10) = 'eventflow_'
ORDER BY table_name, grantee, privilege_type;
