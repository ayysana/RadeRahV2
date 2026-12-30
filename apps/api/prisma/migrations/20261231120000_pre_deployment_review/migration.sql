-- Pre-deployment review (2026-12-31)
-- 1. enrollments.cancelledBy — WHY a row became CANCELLED ("STAFF" | "REFUND" | "LEARNER").
--    Delivery of a PAID order (deliverPending / the repair-on-read path) must never silently
--    re-activate an enrolment a staff member or a refund cancelled: only rows with a known
--    deliberate cancellation marker are exempt from automatic re-activation. NULL = cancelled
--    before this migration (reason unknown → the old repair behaviour keeps applying).
ALTER TABLE "enrollments" ADD COLUMN "cancelledBy" VARCHAR(40);

-- 2. mail_log.claimedAt — exactly-once e-mail delivery. A broadcast longer than ~2 minutes of SMTP
--    time overlapped with the periodic retryMail loop: both called sendFor for the same row and the
--    row was sent twice. A claim (set while sending, cleared when finished, stale after 5 minutes)
--    makes the second concurrent sender back off.
ALTER TABLE "mail_log" ADD COLUMN "claimedAt" TIMESTAMP(3);

-- 3. articles.readingMinutes/wordCount — computed once at write time. The public list used to
--    select every full 200 KB body just to compute the reading time; the list now reads the
--    stored numbers. Existing rows are backfilled with the same formula the API uses
--    (whitespace-separated words / 180 words per minute, minimum 1).
ALTER TABLE "articles" ADD COLUMN "readingMinutes" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "articles" ADD COLUMN "wordCount" INTEGER NOT NULL DEFAULT 0;

UPDATE "articles"
SET "wordCount" = COALESCE(cardinality(string_to_array(regexp_replace(btrim("body"), '\s+', ' ', 'g'), ' ')), 0);
UPDATE "articles" SET "readingMinutes" = GREATEST(1, CEIL("wordCount"::numeric / 180.0))::INTEGER;

-- 4. audit_logs is append-only at the database level too (like the wallet ledger): rows can be
--    added, never changed, removed or TRUNCATEd by the application. The single deliberate escape
--    hatch is the maintenance switch `SET raderah.allow_maintenance = 'on'` (session-local): the
--    integration tests reset their tables through it, and the documented archive-and-purge runbook
--    uses it (docs/security.md) — the application itself never sets it.
CREATE OR REPLACE FUNCTION "audit_logs_append_only"() RETURNS trigger AS $$
BEGIN
  IF current_setting('raderah.allow_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
    RETURN NULL; -- statement-level (TRUNCATE): the return value is ignored
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "audit_logs_append_only" ON "audit_logs";
CREATE TRIGGER "audit_logs_append_only"
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_logs_append_only"();

DROP TRIGGER IF EXISTS "audit_logs_append_only_truncate" ON "audit_logs";
CREATE TRIGGER "audit_logs_append_only_truncate"
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_append_only"();

-- 5. the wallet ledger's append-only guard predates this migration but never covered TRUNCATE
--    and had no maintenance switch: same switch, same shape.
CREATE OR REPLACE FUNCTION "wallet_transactions_append_only"() RETURNS trigger AS $$
BEGIN
  IF current_setting('raderah.allow_maintenance', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
    RETURN NULL; -- statement-level (TRUNCATE): the return value is ignored
  END IF;
  RAISE EXCEPTION 'wallet_transactions is append-only: % is not allowed (add a reversing entry)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "wallet_transactions_append_only_truncate" ON "wallet_transactions";
CREATE TRIGGER "wallet_transactions_append_only_truncate"
  BEFORE TRUNCATE ON "wallet_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION "wallet_transactions_append_only"();
