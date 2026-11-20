-- Extensions used across the schema (database.md §2).
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
-- uk_app is created with its password per environment (dev: ops/db/init, CI: workflow step).
-- This only makes sure the role exists, without a login, so the grants below never fail.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'uk_app') THEN
    CREATE ROLE uk_app NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
-- Least privilege: the app can read and write rows, but cannot create, alter or drop tables.
GRANT USAGE ON SCHEMA public TO uk_app;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
-- Every table and sequence the owner creates from now on is usable by uk_app automatically.
-- (The audit log later revokes UPDATE and DELETE again for its own table.)
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO uk_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO uk_app;
