-- The audit log is append-only (FR-AUD-003, database.md §2): two independent locks.
-- Lock 1: the app role keeps INSERT and SELECT, but loses UPDATE, DELETE and TRUNCATE.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_entries FROM uk_app;
--> statement-breakpoint
-- Lock 2: a trigger refuses changes even from roles that still hold the privilege (e.g. the owner).
-- The one exception is the purge redaction (FR-AUD-005), added with retention in a later sprint: it sets
-- the transaction-local flag uk.audit_redaction and may change only the details column.
CREATE FUNCTION audit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('uk.audit_redaction', true) = 'on'
     AND (NEW.id, NEW.at, NEW.user_id, NEW.action, NEW.entity_type, NEW.entity_id, NEW.ip, NEW.user_agent)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.at, OLD.user_id, OLD.action, OLD.entity_type, OLD.entity_id, OLD.ip, OLD.user_agent)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_entries is append-only (% blocked)', TG_OP;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_entries_immutable
  BEFORE UPDATE OR DELETE ON audit_entries
  FOR EACH ROW EXECUTE FUNCTION audit_guard();
--> statement-breakpoint
CREATE TRIGGER audit_entries_no_truncate
  BEFORE TRUNCATE ON audit_entries
  FOR EACH STATEMENT EXECUTE FUNCTION audit_guard();
