-- Supabase publishes the public schema through its own Data API and grants every new table to the
-- roles behind it (anon, authenticated). FAITH never uses that API: all access goes through FAITH's
-- server, with its own permission checks. These grants would let anyone holding the project's
-- publishable key read and change every table, so they are taken back here, for the tables that exist
-- and for those that later migrations create. On any other Postgres the roles do not exist and
-- nothing happens.
DO $$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', api_role);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', api_role);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', api_role);
  END LOOP;
END
$$;
